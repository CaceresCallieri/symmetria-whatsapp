// Browser lifecycle events are the readiness boundary. Do not inspect WhatsApp
// markup: a committed document can run its own login and connection UI.
const LOAD_TIMEOUT_MILLISECONDS = 30000
const RETRY_DELAYS_MILLISECONDS = [2000, 5000, 15000]

class AccountLoading {
  constructor(webContents, url, onState, {
    loadTimeout = LOAD_TIMEOUT_MILLISECONDS,
    retryDelays = RETRY_DELAYS_MILLISECONDS,
    acceptsNavigation = () => true,
  } = {}) {
    this.webContents = webContents
    this.url = url
    this.onState = onState
    this.loadTimeout = loadTimeout
    this.retryDelays = retryDelays
    this.state = { status: 'loading', message: 'Connecting to WhatsApp…' }
    this.automaticRetries = 0
    this.generation = 0
    this.disposed = false
    this.listeners = {
      'did-finish-load': () => this.ready(),
      'did-start-navigation': (_event, navigationUrl, isInPlace, isMainFrame) => {
        // Electron emits this before will-navigate, even when the origin guard
        // cancels the request. That canceled request never finishes or fails.
        // Use the same policy as the guard so external links keep the inbox visible.
        if (isMainFrame && !isInPlace && acceptsNavigation(navigationUrl) && this.state.status !== 'loading') this.begin()
      },
      'did-fail-load': (_event, code, description, _url, isMainFrame) => {
        // ERR_ABORTED is also emitted when stop() cancels a timed-out load.
        if (isMainFrame && code !== -3) this.fail(`Cannot connect to WhatsApp (${description}).`)
      },
      'render-process-gone': (_event, details) => this.fail(`WhatsApp closed (${details.reason}).`),
      destroyed: () => this.dispose(),
    }
    for (const [event, listener] of Object.entries(this.listeners)) webContents.on(event, listener)
  }

  publish(status, message) {
    this.state = { status, message }
    this.onState(this.state)
  }

  clearTimers() {
    clearTimeout(this.loadTimer)
    clearTimeout(this.retryTimer)
  }

  begin() {
    this.clearTimers()
    this.generation += 1
    this.publish('loading', 'Connecting to WhatsApp…')
    this.loadTimer = setTimeout(() => {
      this.fail('WhatsApp did not respond in time.')
      this.webContents.stop()
    }, this.loadTimeout)
    this.loadTimer.unref?.()
    return this.generation
  }

  load() {
    if (this.disposed) return
    const generation = this.begin()
    // Never await navigation in the account creation loop. A laptop can start
    // this load before networking is ready and leave loadURL pending for hours.
    // The watchdog stops it, while other accounts keep their own lifecycles.
    try {
      Promise.resolve(this.webContents.loadURL(this.url)).then(
        () => {
          if (generation === this.generation) this.ready()
        },
        (error) => {
          if (generation === this.generation && error.code !== 'ERR_ABORTED') {
            this.fail(`Cannot connect to WhatsApp (${error.code || error.message}).`)
          }
        }
      )
    } catch (error) {
      this.fail(`Cannot connect to WhatsApp (${error.message}).`)
    }
  }

  ready() {
    if (this.disposed || this.state.status !== 'loading') return
    this.clearTimers()
    this.publish('ready', '')
  }

  fail(message) {
    if (this.disposed || this.state.status === 'error') return
    this.clearTimers()
    // Reject late completion from a load we already timed out or superseded.
    this.generation += 1
    const delay = this.retryDelays[this.automaticRetries]
    const retryMessage = delay === undefined ? ' Select Retry to reconnect.' : ` Retrying in ${delay / 1000}s…`
    this.publish('error', message + retryMessage)
    if (delay !== undefined) {
      this.automaticRetries += 1
      this.retryTimer = setTimeout(() => this.load(), delay)
      this.retryTimer.unref?.()
    }
  }

  retry() {
    if (this.disposed) return
    this.automaticRetries = 0
    this.load()
  }

  dispose() {
    this.disposed = true
    this.generation += 1
    this.clearTimers()
    for (const [event, listener] of Object.entries(this.listeners)) {
      this.webContents.removeListener(event, listener)
    }
  }
}

module.exports = { AccountLoading, LOAD_TIMEOUT_MILLISECONDS, RETRY_DELAYS_MILLISECONDS }

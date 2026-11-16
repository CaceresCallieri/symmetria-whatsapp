// Owns one WebContentsView per account and decides which is on screen.
//
// Every account view is created up front and kept alive, because WhatsApp Web
// has to stay connected to deliver notifications for an account you are not
// looking at. Switching accounts therefore only re-stacks views; it never
// loads or reloads anything, which is what keeps a switch instant.

const path = require('node:path')
const { WebContentsView } = require('electron')

const { createAccountSession, WHATSAPP_ORIGIN } = require('./accountSession')
const { attachExtensions, loadSurfingkeys } = require('./extensions')
const { openExternalSafely } = require('./externalLinks')
const { accountViewBounds } = require('./layout')
const { AccountLoading } = require('./accountLoading')

const ACCOUNT_PRELOAD = path.resolve(__dirname, '../preload/account.js')

class AccountViews {
  /**
   * @param {Electron.BrowserWindow} window
   * @param {(event: object) => void} onDownload
   * @param {(accountId: string, state: object) => void} [onState]
   */
  constructor(window, onDownload, onState = () => {}) {
    this.window = window
    this.onDownload = onDownload
    this.onState = onState
    this.viewsByAccountId = new Map()
    this.activeAccountId = null
  }

  async create(account) {
    const accountSession = createAccountSession(account.id, { onDownload: this.onDownload })
    const extensions = attachExtensions(accountSession, {
      onCreateTab: (url) => openExternalSafely(url),
    })

    const view = new WebContentsView({
      webPreferences: {
        session: accountSession,
        preload: ACCOUNT_PRELOAD,
        // electron-chrome-extensions requires a sandboxed renderer for the
        // extension preload it prepends. src/preload/account.js is written to
        // work under the sandbox.
        sandbox: true,
        contextIsolation: true,
        // Passes the account id to the preload, which has no other way to learn
        // which account it belongs to.
        additionalArguments: [`--symmetria-account-id=${account.id}`],
      },
    })

    // Surfingkeys' chrome.tabs calls need a registered tab to act on, and the
    // extension has to be loaded into this account's own session -- extension
    // support is per-session, so loading it once globally would not reach here.
    extensions.addTab(view.webContents, this.window)
    await loadSurfingkeys(accountSession)
    if (this.window.isDestroyed()) {
      view.webContents.close()
      throw new Error('the window closed during account setup')
    }

    // WhatsApp opens shared links with target=_blank. A chat client should hand
    // those to the real browser rather than navigate away from the inbox, and
    // openExternalSafely refuses any scheme that is not http(s).
    view.webContents.setWindowOpenHandler(({ url }) => {
      openExternalSafely(url)
      return { action: 'deny' }
    })

    // Nothing else constrains where this view can go, and it holds a live
    // WhatsApp login, relaxed CSP, granted microphone and camera, and the
    // Notification shim. A top-level navigation to any other origin would
    // inherit all of it, so off-origin navigation leaves for the browser.
    view.webContents.on('will-navigate', (event, url) => {
      let origin
      try {
        ;({ origin } = new URL(url))
      } catch {
        event.preventDefault()
        return
      }
      if (origin === WHATSAPP_ORIGIN) return
      event.preventDefault()
      openExternalSafely(url)
    })

    view.setVisible(false)
    this.window.contentView.addChildView(view)
    const loading = new AccountLoading(view.webContents, WHATSAPP_ORIGIN, (state) => {
      console.info(`[views] ${account.id}: ${state.status}${state.message ? ` — ${state.message}` : ''}`)
      this.updateVisibility()
      this.onState(account.id, state)
    })
    this.viewsByAccountId.set(account.id, { view, extensions, loading })
    loading.load()

    this.layout()
    return view
  }

  stateFor(accountId) {
    return this.viewsByAccountId.get(accountId)?.loading.state || null
  }

  retry(accountId) {
    this.viewsByAccountId.get(accountId)?.loading.retry()
  }

  show(accountId) {
    if (!this.viewsByAccountId.has(accountId)) return false
    this.activeAccountId = accountId
    this.updateVisibility()
    this.layout()
    return true
  }

  updateVisibility() {
    for (const [id, { view, loading }] of this.viewsByAccountId) {
      const isActive = id === this.activeAccountId && loading.state.status === 'ready'
      const wasVisible = view.getVisible()
      view.setVisible(isActive)
      if (isActive && !wasVisible) {
        this.window.contentView.addChildView(view) // re-stack on top
        view.webContents.focus()
      }
    }
  }

  destroy() {
    for (const { view, loading } of this.viewsByAccountId.values()) {
      loading.dispose()
      if (!view.webContents.isDestroyed()) view.webContents.close()
    }
    this.viewsByAccountId.clear()
  }

  /** The account a given webContents belongs to, or null if it is not a view. */
  accountIdFor(webContents) {
    for (const [id, { view }] of this.viewsByAccountId) {
      if (view.webContents === webContents) return id
    }
    return null
  }

  /** Resizes every account view to the current window content area. */
  layout() {
    const bounds = accountViewBounds(this.window.getContentBounds())
    for (const { view } of this.viewsByAccountId.values()) {
      view.setBounds(bounds)
    }
  }
}

module.exports = { AccountViews }

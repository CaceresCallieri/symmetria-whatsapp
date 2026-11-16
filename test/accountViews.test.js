const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

// Exercise the actual view manager with Electron replaced at its boundary.
// loadURL deliberately never settles, reproducing the laptop startup failure.
function fixture(t) {
  class WebContentsView {
    constructor() {
      this.visible = true
      this.webContents = new EventEmitter()
      Object.assign(this.webContents, {
        loadURL: t.mock.fn(() => new Promise(() => {})),
        stop: t.mock.fn(), focus: t.mock.fn(), setWindowOpenHandler: t.mock.fn(),
        isDestroyed: () => false, close: () => this.webContents.emit('destroyed'),
      })
    }
    getVisible() { return this.visible }
    setVisible(visible) { this.visible = visible }
    setBounds(bounds) { this.bounds = bounds }
  }
  const module = { exports: {} }
  const directory = path.resolve(__dirname, '../src/main')
  const dependencies = {
    electron: { WebContentsView },
    './accountSession': {
      createAccountSession: () => ({}),
      isWhatsAppOrigin: url => new URL(url).origin === 'https://web.whatsapp.com',
      WHATSAPP_ORIGIN: 'https://web.whatsapp.com',
    },
    './extensions': { attachExtensions: () => ({ addTab() {} }), loadSurfingkeys: async () => {} },
    './externalLinks': { openExternalSafely() {} },
  }
  vm.runInNewContext(fs.readFileSync(path.join(directory, 'accountViews.js'), 'utf8'), {
    module, __dirname: directory, console: { info() {} },
    require: name => dependencies[name] || require(name.startsWith('.') ? path.resolve(directory, name) : name),
  })
  const window = {
    isDestroyed: () => false,
    getContentBounds: () => ({ width: 1400, height: 900 }),
    contentView: { addChildView: t.mock.fn() },
  }
  const manager = new module.exports.AccountViews(window, () => {})
  t.after(() => manager.destroy())
  return manager
}

test('a stalled first account does not block the second account or its selection', { timeout: 1000 }, async t => {
  const manager = fixture(t)
  const personal = await manager.create({ id: 'personal' })
  const work = await manager.create({ id: 'work' })
  assert.equal(manager.viewsByAccountId.size, 2)
  assert.equal(personal.webContents.loadURL.mock.callCount(), 1)
  assert.equal(work.webContents.loadURL.mock.callCount(), 1)
  assert.equal(manager.show('personal'), true)
  assert.equal(personal.getVisible(), false, 'the loading placeholder must cover an uncommitted page')
  work.webContents.emit('did-finish-load')
  manager.show('work')
  assert.equal(work.getVisible(), true)
  assert.equal(personal.getVisible(), false)
  assert.equal(manager.show('missing'), false)
  assert.equal(manager.activeAccountId, 'work')
  personal.webContents.emit('did-finish-load')
  assert.equal(work.getVisible(), true, 'late readiness must preserve the selected account')
  assert.equal(personal.getVisible(), false)
})

test('a failed account exposes recovery without replacing another account', async t => {
  const manager = fixture(t)
  const personal = await manager.create({ id: 'personal' })
  const work = await manager.create({ id: 'work' })
  personal.webContents.emit('did-finish-load')
  work.webContents.emit('did-finish-load')
  manager.show('personal')
  work.webContents.emit('render-process-gone', {}, { reason: 'crashed' })
  assert.equal(personal.getVisible(), true)
  manager.show('work')
  assert.equal(work.getVisible(), false)
  assert.equal(manager.stateFor('work').status, 'error')
  manager.retry('work')
  assert.equal(work.webContents.loadURL.mock.callCount(), 2)
  work.webContents.emit('did-finish-load')
  assert.equal(work.getVisible(), true)
})

test('a canceled external navigation preserves the loaded account and its visibility', async t => {
  const manager = fixture(t)
  const personal = await manager.create({ id: 'personal' })
  personal.webContents.emit('did-finish-load')
  manager.show('personal')
  const event = { preventDefault: t.mock.fn() }
  // Electron starts navigation before the existing origin guard cancels it.
  personal.webContents.emit('did-start-navigation', {}, 'https://example.com', false, true)
  personal.webContents.emit('will-navigate', event, 'https://example.com')
  assert.equal(event.preventDefault.mock.callCount(), 1)
  assert.equal(manager.stateFor('personal').status, 'ready')
  assert.equal(personal.getVisible(), true)
  personal.webContents.emit('did-start-navigation', {}, 'https://web.whatsapp.com/', false, true)
  assert.equal(manager.stateFor('personal').status, 'loading')
  assert.equal(personal.getVisible(), false)
})

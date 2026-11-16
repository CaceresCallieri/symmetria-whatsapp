const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { AccountLoading } = require('../src/main/accountLoading')

function fixture(t, { retryDelays = [10, 20], loadURL } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const contents = new EventEmitter()
  contents.loadURL = t.mock.fn(loadURL || (() => new Promise(() => {})))
  contents.stop = t.mock.fn()
  const states = []
  const loading = new AccountLoading(contents, 'https://web.whatsapp.com', state => states.push(state), {
    loadTimeout: 100,
    retryDelays,
  })
  t.after(() => loading.dispose())
  return { contents, states, loading }
}

test('a navigation that never settles times out and retries within a finite budget', t => {
  const { loading, contents } = fixture(t)
  loading.load()
  t.mock.timers.tick(100)
  assert.equal(loading.state.status, 'error')
  assert.match(loading.state.message, /did not respond/)
  assert.equal(contents.stop.mock.callCount(), 1)
  t.mock.timers.tick(10)
  assert.equal(loading.state.status, 'loading')
  assert.equal(contents.loadURL.mock.callCount(), 2)
  t.mock.timers.tick(100)
  t.mock.timers.tick(20)
  t.mock.timers.tick(100)
  assert.equal(contents.loadURL.mock.callCount(), 3)
  assert.match(loading.state.message, /Select Retry/)
  t.mock.timers.tick(10000)
  assert.equal(contents.loadURL.mock.callCount(), 3)
})

test('a successful load cancels the timeout and leaves the session running', t => {
  const { loading, contents } = fixture(t)
  loading.load()
  contents.emit('did-finish-load')
  t.mock.timers.tick(10000)
  assert.equal(loading.state.status, 'ready')
  assert.equal(contents.loadURL.mock.callCount(), 1)
  assert.equal(contents.stop.mock.callCount(), 0)
})

test('late completion of a timed-out navigation cannot hide the error', async t => {
  let resolve
  const { loading } = fixture(t, { loadURL: () => new Promise(done => { resolve = done }) })
  loading.load()
  t.mock.timers.tick(100)
  resolve()
  await Promise.resolve()
  assert.equal(loading.state.status, 'error')
})

test('manual Retry cancels the pending automatic retry', t => {
  const { loading, contents } = fixture(t)
  loading.load()
  t.mock.timers.tick(100)
  loading.retry()
  contents.emit('did-finish-load')
  t.mock.timers.tick(10000)
  assert.equal(loading.state.status, 'ready')
  assert.equal(contents.loadURL.mock.callCount(), 2)
})

test('main-frame failures retry, while aborted loads and subframe failures do not', t => {
  const { loading, contents } = fixture(t)
  loading.load()
  contents.emit('did-fail-load', {}, -3, 'ERR_ABORTED', '', true)
  contents.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', '', false)
  assert.equal(loading.state.status, 'loading')
  contents.emit('did-fail-load', {}, -106, 'ERR_INTERNET_DISCONNECTED', '', true)
  assert.equal(loading.state.status, 'error')
  assert.match(loading.state.message, /ERR_INTERNET_DISCONNECTED/)
  t.mock.timers.tick(10)
  assert.equal(contents.loadURL.mock.callCount(), 2)
})

test('a rejected load is handled even without a did-fail-load event', async t => {
  const { loading } = fixture(t, { loadURL: () => Promise.reject(new Error('network unavailable')) })
  loading.load()
  await Promise.resolve()
  assert.equal(loading.state.status, 'error')
  assert.match(loading.state.message, /network unavailable/)
})

test('renderer crashes after successful loads still share a bounded retry budget', t => {
  const { loading, contents } = fixture(t, { retryDelays: [10] })
  loading.load()
  contents.emit('did-finish-load')
  contents.emit('render-process-gone', {}, { reason: 'crashed' })
  t.mock.timers.tick(10)
  contents.emit('did-finish-load')
  contents.emit('render-process-gone', {}, { reason: 'crashed' })
  t.mock.timers.tick(10000)
  assert.equal(contents.loadURL.mock.callCount(), 2)
  assert.equal(loading.state.status, 'error')
})

test('a page-initiated main-frame reload gets a fresh timeout', t => {
  const { loading, contents } = fixture(t)
  loading.load()
  contents.emit('did-finish-load')
  contents.emit('did-start-navigation', {}, 'https://web.whatsapp.com', false, true)
  t.mock.timers.tick(100)
  assert.equal(loading.state.status, 'error')
})

test('destroying the view cancels all recovery work and removes listeners', t => {
  const { loading, contents, states } = fixture(t)
  loading.load()
  t.mock.timers.tick(100)
  const count = states.length
  contents.emit('destroyed')
  t.mock.timers.tick(10000)
  loading.retry()
  assert.equal(contents.loadURL.mock.callCount(), 1)
  assert.equal(states.length, count)
  assert.equal(contents.listenerCount('did-finish-load'), 0)
})

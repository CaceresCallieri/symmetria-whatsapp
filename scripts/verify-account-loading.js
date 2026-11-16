#!/usr/bin/env node
// Use a disposable profile. Fetch interception stalls document navigation so
// this checks the real watchdog, shell IPC, view visibility and recovery UI.
const assert = require('node:assert/strict')
const { connect, listTargets, whatsAppPages, evaluateJson, wait } = require('./lib/cdp')

const port = Number(process.argv.find(arg => arg.startsWith('--port='))?.split('=')[1] || 9222)
const clients = []
const intercepted = []

async function open(target) {
  const client = connect(target.webSocketDebuggerUrl)
  clients.push(client)
  await client.ready
  return client
}

async function until(probe, predicate, milliseconds = 10000) {
  const deadline = Date.now() + milliseconds
  let value
  do {
    value = await probe()
    if (predicate(value)) return value
    await wait(100)
  } while (Date.now() < deadline)
  throw new Error(`condition did not hold: ${JSON.stringify(value)}`)
}

async function main() {
  try {
    const targets = await listTargets(port)
    const shellTarget = targets.find(target => target.type === 'page' && target.url.startsWith('file:'))
    assert.ok(shellTarget, 'the shell target is missing')
    const shell = await open(shellTarget)
    const snapshot = () => evaluateJson(shell, `window.symmetria.getShellState().then(JSON.stringify)`)
    const state = await until(snapshot, value =>
      value.accounts.length >= 2 && value.accounts.every(account => value.accountStates[account.id]?.status === 'ready'))
    const pages = whatsAppPages(await listTargets(port))
    assert.equal(pages.length, state.accounts.length, 'every account must have its own page')
    for (const target of pages) {
      const page = await open(target)
      const loggedIn = await evaluateJson(page, `JSON.stringify(Boolean(localStorage.getItem('last-wid-md')))`)
      assert.equal(loggedIn, false, 'REFUSED: use a disposable profile with no logged-in accounts')
    }
    // Pause document requests only. The second account keeps its existing page
    // while the first account starts a navigation that cannot finish.
    for (const page of clients.slice(1)) {
      await page.send('Fetch.enable', { patterns: [{ resourceType: 'Document', requestStage: 'Request' }] })
      intercepted.push(page)
    }
    const [first, second] = state.accounts
    const select = id => evaluateJson(shell, `JSON.stringify(window.symmetria.selectAccount(${JSON.stringify(id)}) ?? null)`)
    await select(first.id)
    await evaluateJson(shell, `JSON.stringify(window.symmetria.retryAccount(${JSON.stringify(first.id)}) ?? null)`)
    await until(snapshot, value => value.accountStates[first.id]?.status === 'loading')
    await select(second.id)
    await until(snapshot, value => value.activeAccountId === second.id && value.accountStates[second.id]?.status === 'ready')
    const hidden = await evaluateJson(shell, `JSON.stringify(document.getElementById('placeholder').hidden)`)
    assert.equal(hidden, true, 'a stalled account must not cover the healthy account')
    console.log('PASS  a healthy account stays available during another account’s stalled navigation')

    await select(first.id)
    await until(snapshot, value => value.accountStates[first.id]?.status === 'error', 35000)
    const failure = await evaluateJson(shell, `JSON.stringify({
      hidden: document.getElementById('placeholder').hidden,
      retryHidden: document.getElementById('retry-account').hidden,
      message: document.getElementById('placeholder-message').textContent,
    })`)
    assert.equal(failure.hidden, false)
    assert.equal(failure.retryHidden, false)
    assert.match(failure.message, /did not respond in time/)
    console.log('PASS  a stalled navigation shows a timeout and a Retry button')

    for (const page of intercepted) await page.send('Fetch.disable')
    intercepted.length = 0
    await evaluateJson(shell, `JSON.stringify(document.getElementById('retry-account').click() ?? null)`)
    await until(snapshot, value => value.accountStates[first.id]?.status === 'ready', 20000)
    await until(() => evaluateJson(shell, `JSON.stringify(document.getElementById('placeholder').hidden)`), Boolean)
    console.log('PASS  Retry loads the account and removes the error screen')
  } finally {
    for (const page of intercepted) await page.send('Fetch.disable').catch(() => {})
    for (const client of clients) client.close()
  }
}

const deadline = setTimeout(() => {
  for (const client of clients) client.close()
  console.error('verification failed: gave up after 90s')
  process.exit(2)
}, 90000)

main().then(() => clearTimeout(deadline), error => {
  clearTimeout(deadline)
  console.error(`verification failed: ${error.message}`)
  process.exitCode = 1
})

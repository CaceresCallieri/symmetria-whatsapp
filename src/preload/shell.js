// Preload for the app's own chrome (the account sidebar).
//
// The renderer is local, trusted markup, but it still runs context-isolated
// with no Node access, so this is the only surface it has to the main process.
// Keeping the surface this narrow means a hypothetical injection into the
// sidebar cannot reach the filesystem.

const { contextBridge, ipcRenderer } = require('electron')

// Inlined, not required: this preload runs sandboxed, and a sandboxed
// preload's `require` cannot resolve a local file. See the longer note in
// src/preload/account.js. test/channels.test.js keeps these in step with
// src/shared/channels.js.
const channels = {
  SHELL_STATE: 'symmetria:shell-state',
  SELECT_ACCOUNT: 'symmetria:select-account',
  ACTIVE_ACCOUNT: 'symmetria:active-account',
  ACCOUNT_STATE_CHANGED: 'symmetria:account-state-changed',
  RETRY_ACCOUNT: 'symmetria:retry-account',
  UNREAD_CHANGED: 'symmetria:unread-changed',
  ACCOUNT_AVATAR_CHANGED: 'symmetria:account-avatar-changed',
  DOWNLOAD: 'symmetria:download',
}

contextBridge.exposeInMainWorld('symmetria', {
  getShellState: () => ipcRenderer.invoke(channels.SHELL_STATE),

  selectAccount: (accountId) => ipcRenderer.send(channels.SELECT_ACCOUNT, accountId),
  retryAccount: (accountId) => ipcRenderer.send(channels.RETRY_ACCOUNT, accountId),

  onAccountState: (callback) =>
    ipcRenderer.on(channels.ACCOUNT_STATE_CHANGED, (_event, accountId, state) => callback(accountId, state)),

  onActiveAccount: (callback) =>
    ipcRenderer.on(channels.ACTIVE_ACCOUNT, (_event, accountId) => callback(accountId)),

  onUnread: (callback) =>
    ipcRenderer.on(channels.UNREAD_CHANGED, (_event, accountId, unreadCount) =>
      callback(accountId, unreadCount)
    ),

  onDownload: (callback) =>
    ipcRenderer.on(channels.DOWNLOAD, (_event, download) => callback(download)),

  onAccountAvatar: (callback) =>
    ipcRenderer.on(channels.ACCOUNT_AVATAR_CHANGED, (_event, accountId, avatarDataUrl) =>
      callback(accountId, avatarDataUrl)
    ),
})

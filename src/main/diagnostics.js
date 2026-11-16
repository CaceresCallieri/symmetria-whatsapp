const fs = require('node:fs')
const path = require('node:path')
const { format } = require('node:util')

const MAX_LOG_BYTES = 1024 * 1024

// Desktop launchers can discard stdout and stderr. Keep bounded application
// diagnostics independently, so the next startup failure leaves evidence.
function installDiagnostics(directory, output = console) {
  const logPath = path.join(directory, 'application.log')
  for (const level of ['log', 'info', 'warn', 'error']) {
    const original = output[level].bind(output)
    output[level] = (...args) => {
      original(...args)
      try {
        fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
        if (fs.existsSync(logPath) && fs.statSync(logPath).size >= MAX_LOG_BYTES) {
          fs.renameSync(logPath, `${logPath}.previous`)
        }
        const message = format(...args).slice(0, 16384)
        fs.appendFileSync(logPath, `${new Date().toISOString()} [${level}] ${message}\n`, { mode: 0o600 })
      } catch {
        // A full or unwritable filesystem must not prevent the app from opening.
      }
    }
  }
  return logPath
}

module.exports = { installDiagnostics, MAX_LOG_BYTES }

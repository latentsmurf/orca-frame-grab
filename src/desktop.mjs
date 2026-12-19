// Private Windows capture session. Only pinned while a Windows shortcut is active.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const script = fileURLToPath(new URL('../native/desktop.ps1', import.meta.url))

export function createDesktop() {
  let child, pending, idle, pinned = false
  let queue = Promise.resolve()

  function close(reason = Error('Windows capture helper closed.')) {
    clearTimeout(idle)
    child?.stdin.end()
    child = null
    pending?.reject(reason)
  }

  function start() {
    if (process.platform !== 'win32') throw Error('Frame Grab requires Windows 11.')
    const root = process.env.SystemRoot || process.env.SYSTEMROOT
    const ps = join(root, 'System32/WindowsPowerShell/v1.0/powershell.exe')
    const session = spawn(ps, ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-File', script],
      { windowsHide: true, cwd: root, stdio: ['pipe', 'pipe', 'pipe'] })
    let details = ''
    session.stderr.on('data', b => { details = (details + b).slice(-800) })
    function fail(error) {
      if (session !== child) return
      close(error)
    }
    session.once('error', fail)
    session.stdin.on('error', fail)
    session.once('close', () => fail(Error(details.trim() || 'Windows capture helper closed.')))
    createInterface({ input: session.stdout }).on('line', line => {
      if (session !== child || !pending) return
      try {
        const result = JSON.parse(line)
        if (result.error) pending.reject(Error(result.error))
        else pending.resolve(result)
      } catch (error) { fail(error) }
    })
    return session
  }

  async function run(data, signal) {
    signal?.throwIfAborted()
    clearTimeout(idle)
    child ??= start()
    function cancel() {
      child?.kill()
      close(Error('Windows operation cancelled or timed out.'))
    }
    const timer = setTimeout(cancel, data.action === 'region' ? 90000 : 20000)
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      return await new Promise((resolve, reject) => {
        pending = { resolve, reject }
        child.stdin.write(JSON.stringify(data) + '\n')
      })
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
      pending = null
      if (!pinned) idle = setTimeout(close, 300000).unref()
    }
  }

  return {
    keepWarm(enabled) {
      pinned = enabled
      clearTimeout(idle)
      if (pinned && !child) this.call({ action: 'info' }).catch(() => {})
      // Release the warm capture process too. Let an in-flight PNG finish first.
      if (!pinned) queue = queue.then(() => { if (!pinned) close() })
    },
    call(data, signal) {
      const result = queue.then(() => run(data, signal))
      queue = result.catch(() => {})
      return result
    },
    close
  }
}

// Windows registration and probe transport. No key names or user text on the command line.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const script = fileURLToPath(new URL('../native/hotkey.ps1', import.meta.url))
export const choices = ['Alt+Shift+G', 'Alt+Shift+M', 'Ctrl+Alt+G', 'Ctrl+Alt+M',
  'Alt+Shift+S', 'F9', 'F10', 'Alt+G', 'Alt+J', 'Alt+K', 'Alt+Y', 'Ctrl+Shift+F8',
  'Ctrl+Shift+F9', 'Ctrl+Shift+F10', 'Ctrl+Shift+F11']

const modifiers = { alt: 1, ctrl: 2, control: 2, mod: 2, shift: 4, cmd: 8, meta: 8 }
const virtual = {
  Space: 32, Tab: 9, Enter: 13, Escape: 27, Backspace: 8, Delete: 46, Insert: 45,
  Home: 36, End: 35, PageUp: 33, PageDown: 34, ArrowLeft: 37, ArrowUp: 38,
  ArrowRight: 39, ArrowDown: 40, Comma: 188, Period: 190, Minus: 189, Equal: 187,
  Slash: 191, Backslash: 220, BracketLeft: 219, BracketRight: 221, Backquote: 192,
  Semicolon: 186, Quote: 222, NumpadAdd: 107, NumpadSubtract: 109
}

// Accept Orca key aliases for probing. The settings UI offers a smaller set to reserve.
export function chord(key) {
  const parts = key.split('+').map(part => part.trim())
  const token = parts.pop()
  let flags = 0
  for (const part of parts) {
    const bit = modifiers[part.toLowerCase()]
    if (!Number.isInteger(bit) || (flags & bit)) return null
    flags |= bit
  }
  const vk = /^[a-z0-9]$/i.test(token) ? token.toUpperCase().charCodeAt(0)
    : /^F([1-9]|1\d|2[0-4])$/i.test(token) ? 111 + Number(token.slice(1)) : virtual[token]
  return Number.isInteger(vk) ? [flags, vk] : null
}

export function openHotkeys(entries, onPress, onExit) {
  const spec = entries.map(({ action, code }) => (action ? 'listen:' : 'probe:') + code.join(':')).join(',')
  const root = process.env.SystemRoot || process.env.SYSTEMROOT
  const ps = join(root, 'System32/WindowsPowerShell/v1.0/powershell.exe')
  const child = spawn(ps, ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', script, spec],
    { windowsHide: true, cwd: root, stdio: ['pipe', 'pipe', 'pipe'] })
  const closed = new Promise(resolve => child.once('close', resolve))
  let ready = false, stopping = false, detail = ''
  const codes = []
  child.stderr.on('data', data => { detail = (detail + data).slice(-400) })
  async function stop() {
    if (stopping) return closed
    stopping = true
    child.stdin.end()
    const timer = setTimeout(() => child.kill(), 750)
    await closed
    clearTimeout(timer)
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => fail('Windows shortcut check timed out.'), 15000)
    function fail(message) {
      if (stopping) return
      clearTimeout(timer)
      void stop()
      if (ready) onExit(message)
      else reject(Error(message))
    }
    child.once('error', error => fail(error.message))
    child.stdin.on('error', error => fail(error.message))
    closed.then(() => fail(detail.trim() || 'Windows shortcut helper stopped.'))
    createInterface({ input: child.stdout }).on('line', line => {
      if (stopping) return
      const [kind, index, code] = line.split(' ')
      if (kind === 'KEY' && !ready && Number(index) === codes.length && /^-?\d+$/.test(code)) {
        codes.push(Number(code))
      } else if (line === 'READY' && !ready && codes.length === entries.length) {
        clearTimeout(timer)
        ready = true
        if (entries.some((entry, i) => entry.action && !codes[i])) resolve({ codes, stop })
        else stop().then(() => resolve({ codes }))
      } else if (kind === 'GRAB' && ready && entries[index]?.action && codes[index] === 0) {
        onPress(entries[index].action)
      } else fail('Unexpected response from Windows shortcut helper.')
    })
  })
}

// Orca owns shortcut editing. Only these two commands are kept in memory.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { lstat, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'

export function bindings(manifest, doc, platform, publisherKey) {
  const key = /^[a-z0-9_-]+\.frame-grab$/i.test(publisherKey) ? publisherKey : 'local.frame-grab'
  const saved = { ...(doc.keybindings ?? doc), ...doc.platforms?.[platform] }
  const result = {}
  for (const { command, key: defaultKey } of manifest.contributes.keybindings) {
    const id = 'plugin:' + key + '/' + command
    const value = Object.hasOwn(saved, id) ? saved[id] : defaultKey
    const list = value === null || value === false ? [] : [value].flat()
    if (!list.every(k => typeof k === 'string')) throw Error('Unsupported shortcut format')
    result[command] = list.map(k => k.replace(/\bMod\b/g, platform === 'darwin' ? 'Cmd' : 'Ctrl')).join(' / ') || 'Unbound'
  }
  return result
}

// Installed plugins live in a folder named after the repository owner and plugin id.
export function keyFromModule(url) {
  const root = new URL('../', url).pathname.split('/').at(-2)
  return /^[a-z0-9_-]+\.frame-grab$/i.test(root) ? root : 'local.frame-grab'
}
const pluginKey = keyFromModule(import.meta.url)

// Only a deliberate status click or palette command opens the rail panel. Never run on startup.
export async function openShortcutPanel(run = promisify(execFile)) {
  const resources = process.resourcesPath || path.join(process.env.LOCALAPPDATA, 'Programs/orca/resources')
  const executable = path.join(resources, 'bin/orca.exe')
  await run(executable, ['plugin', 'open', pluginKey, '--panel', 'frame-grab', '--environment', 'local', '--json'],
    { windowsHide: true, timeout: 8000 })
}

let manifest, cache
export async function readBindings(key = pluginKey) {
  manifest ??= JSON.parse(await readFile(new URL('../orca-plugin.json', import.meta.url), 'utf8'))
  const home = homedir()
  const dir = path.join(home, '.orca')
  const file = path.join(dir, 'keybindings.json')
  try {
    if (/^\\\\/.test(home)) throw Error('Unavailable home drive')
    let signature
    for (const part of [home, dir, file]) {
      const st = await lstat(part)
      if (st.isSymbolicLink() || (part === file && (!st.isFile() || st.size > 1024 * 1024)))
        throw Error('Unsupported settings path')
      if (part === file) signature = [key, st.ino, st.size, st.mtimeMs, st.ctimeMs].join(':')
    }
    if (signature === cache?.signature) return cache.result
    const doc = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''))
    const result = { keys: bindings(manifest, doc, process.platform, key), source: 'Saved bindings and defaults' }
    cache = { signature, result }
    return result
  } catch (error) {
    cache = undefined
    return { keys: bindings(manifest, {}, process.platform, key),
      source: error.code === 'ENOENT' ? 'Default shortcuts' : 'Defaults only · check Orca for overrides',
      warning: error.code === 'ENOENT' ? '' : 'Could not verify saved Orca shortcuts.' }
  }
}

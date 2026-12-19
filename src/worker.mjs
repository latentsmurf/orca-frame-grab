// Frame Grab's trusted worker. All file and clipboard mutations go through one lock.
import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { createDesktop } from './desktop.mjs'
import { openShortcutPanel, readBindings } from './shortcuts.mjs'
import { hotkeyController } from './windows-keys.mjs'
import { checked, localPath, toolsOnPath, recentVideos, seconds, duration, frame } from './media.mjs'

const defaults = { output: '', roots: [], mode: 'image' }
const historyKey = 'recent.v1'
const prefsKey = 'preferences.v1'
const maxRecent = 12

export function preferences(input, drives) {
  if (!['image', 'path'].includes(input.mode) || !Array.isArray(input.roots) ||
      input.roots.length > 8 || typeof input.output !== 'string') {
    throw Error('Choose image or path and up to eight video folders.')
  }
  const folder = value => {
    const dir = localPath(value, drives)
    if (dir.length < 4 || dir.length > 200) throw Error('Choose a folder inside the drive with a shorter path.')
    return dir
  }
  return {
    mode: input.mode,
    output: input.output.trim() ? folder(input.output) : '',
    roots: [...new Set(input.roots.map(folder))]
  }
}

function stamp(date) {
  const n = i => String(i).padStart(2, '0')
  return date.getFullYear() + '-' + n(date.getMonth()+1) + '-' + n(date.getDate()) + '_' +
    n(date.getHours()) + '-' + n(date.getMinutes()) + '-' + n(date.getSeconds()) + '-' +
    String(date.getMilliseconds()).padStart(3,'0')
}

export function nameFor(source, id, date) {
  const safe = Array.from(source.replace(/[^\p{L}\p{N}_.-]+/gu, '-')).slice(0, 44).join('')
  return stamp(date) + '_' + safe + '_' + id.slice(0, 8) + '.png'
}

async function identity(file) {
  const stat = await fs.lstat(file, { bigint: true })
  if (!stat.isFile() || stat.nlink !== 1n) throw Error('This file is no longer a regular grab.')
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.birthtimeNs].join('/')
}

async function existing(item, drives) {
  if (path.basename(item.file) !== nameFor(item.label, item.id, new Date(item.time))) {
    // Reconstructing local time across a time-zone change would reject a valid grab.
    if (!/^\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d-\d{3}_.+_[a-f0-9]{8}\.png$/.test(path.basename(item.file)) ||
        !item.file.endsWith('_' + item.id.slice(0, 8) + '.png')) return false
  }
  try {
    return await identity(await checked(item.file, drives)) === item.signature
  } catch { return false }
}

// Injecting the desktop adapter keeps automated tests away from the real clipboard and screen.
export function register(orca, desktop, findTools = toolsOnPath, keys = {}) {
  let mediaTools, busy = false
  const thumbs = new Map()
  const allowedVideos = new Set()
  const info = signal => desktop.call({ action: 'info' }, signal)
  // New installations never enumerate a video library until the user has chosen one.
  const saved = async () => await orca.storage.get(prefsKey) ?? defaults
  const records = async () => await orca.storage.get(historyKey) ?? []
  const pictures = env => path.join(env.pictures, 'Frame Grabs')
  const tools = async env => mediaTools ??= await findTools(env.drives)

  async function history(env, signal) {
    const valid = []
    for (const item of await records()) {
      if (await existing(item, env.drives)) valid.push(item)
    }
    const items = valid.filter(it => !thumbs.has(it.id)).map(({id, file}) => ({id, file}))
    if (items.length) {
      const images = await desktop.call({ action: 'thumbs', items }, signal)
      for (const item of items) thumbs.set(item.id, images[item.id])
    }
    return valid.map(({ signature, ...item }) => ({ ...item, thumb: thumbs.get(item.id) ?? '' }))
  }

  async function choose(file, env) {
    if (!allowedVideos.has(file)) throw Error('Refresh videos and pick a listed file.')
    return checked(file, env.drives)
  }

  async function exclusive(fn) {
    if (busy) throw Error('Finish the current grab first.')
    busy = true
    try { return await fn() } finally { busy = false }
  }

  async function capture(input, signal) {
    const { action, display = '', delay = false } = input
    if (!['region', 'monitor', 'video'].includes(action)) throw Error('Unknown capture type.')
    const env = await info(signal)
    if (display && !env.screens.some(s => s.id === display)) throw Error('Choose an available display.')
    const prefs = await saved()
    const dir = await checked(prefs.output || pictures(env), env.drives, true)
    let label = action === 'region' ? 'Region' : 'Monitor ' + (display.replace(/\D/g, '') || 'at pointer')
    let png
    if (action === 'video') {
      const video = await choose(input.file, env)
      const at = seconds(input.time)
      label = at + 's ' + path.parse(video).name
      png = await frame(await tools(env), video, at, false, signal)
    } else if (delay) await wait(3000, undefined, { signal })
    const date = new Date()
    const id = randomUUID()
    const file = path.join(dir, nameFor(label, id, date))
    const mode = prefs.mode
    let reply
    if (png) {
      await fs.writeFile(file, png, { flag: 'wx', mode: 0o600 })
      try { reply = await desktop.call({ action: 'copy', file, mode }, signal) }
      catch {
        reply = { copied: false, width: png.readUInt32BE(16), height: png.readUInt32BE(20) }
      }
    } else {
      reply = await desktop.call({ action, display, file, mode }, signal)
      if (reply.cancelled) return { message: 'Cancelled. Clipboard unchanged.' }
    }
    const item = { id, time: date.getTime(), label, file, width: reply.width,
      height: reply.height, signature: await identity(file) }
    const list = [item, ...await records()].slice(0, maxRecent)
    if (reply.thumb) thumbs.set(id, reply.thumb)
    for (const key of thumbs.keys()) if (!list.some(it => it.id === key)) thumbs.delete(key)
    try { await orca.storage.set(historyKey, list) }
    catch { throw Error('Saved ' + file + ' but could not update Recents.') }
    return receipt(item, mode, reply.copied)
  }

  function receipt(item, mode, copied) {
    const message = copied ? (mode === 'image' ? 'Image' : 'Path') + ' copied · Ctrl+V to paste'
      : 'Saved, but copy failed. Copy the path below or click the grab to retry.'
    return { message, id: item.id, file: item.file, copied }
  }

  async function useRecent({ id, remove, mode: requested }, signal) {
    const list = await records()
    const item = list.find(it => it.id === id)
    if (!item || !await existing(item, (await info(signal)).drives))
      throw Error('This grab moved or changed. Refresh Recents.')
    if (remove === true) {
      await fs.unlink(item.file)
      thumbs.delete(id)
      await orca.storage.set(historyKey, list.filter(it => it.id !== id))
      return { message: 'PNG deleted. Clipboard unchanged.' }
    }
    const mode = requested ?? (await saved()).mode
    if (mode !== 'image' && mode !== 'path') throw Error('Choose image or path.')
    const reply = await desktop.call({ action: 'copy', file: item.file, mode }, signal)
    return receipt(item, mode, reply.copied)
  }

  const handle = (name, fn) => orca.panels.handle(name, (input, { signal }) => fn(input, signal))
  handle('init', async (_, signal) => {
    const env = await info(signal)
    const media = await tools(env)
    return { prefs: await saved(), pictures: pictures(env), screens: env.screens,
      ffmpeg: !!media.ffmpeg, ffprobe: !!media.ffprobe }
  })
  handle('configure', (input, signal) => exclusive(async () => {
    const old = await saved()
    const prefs = preferences(input, (await info(signal)).drives)
    await orca.storage.set(prefsKey, prefs)
    if (JSON.stringify(old.roots) !== JSON.stringify(prefs.roots)) allowedVideos.clear()
    return prefs
  }))
  handle('recent', async (_, signal) => history(await info(signal), signal))
  handle('videos', async (_, signal) => {
    const env = await info(signal)
    const prefs = await saved()
    const result = await recentVideos(prefs.roots, env.drives, signal)
    if (JSON.stringify(prefs.roots) !== JSON.stringify((await saved()).roots)) throw Error('Folders changed. Refresh videos.')
    allowedVideos.clear()
    for (const video of result.videos) allowedVideos.add(video.file)
    return result
  })
  handle('duration', async ({ file }, signal) => {
    const env = await info(signal)
    return duration(await tools(env), await choose(file, env), signal)
  })
  handle('preview', async ({ file, time }, signal) => {
    const env = await info(signal)
    return (await frame(await tools(env), await choose(file, env), time, true, signal)).toString('base64')
  })
  async function mutate(fn) {
    const result = await exclusive(fn)
    orca.panels.post('changed', result)
    return result
  }
  handle('grab', (input, signal) => mutate(() => capture(input, signal)))
  handle('use', (input, signal) => mutate(() => useRecent(input, signal)))
  // The keyboard route need not have an open sidebar. Signal when paste is safe.
  let reset, warning = '', showKeysUntil = 0
  function bar(text, tone, tooltip) {
    clearTimeout(reset)
    const item = text ? { text, tone, tooltip, icon: 'layers' } : warning
      ? { text: warning, tone: 'warning', icon: 'warning', tooltip: warning + ' Click to change Frame Grab shortcuts.' }
      : { text: 'Frame Grab', tone: 'neutral', icon: 'layers', tooltip: 'Open Frame Grab in the right sidebar' }
    orca.host.call('statusBar.update', { id: 'grab', ...item }).catch(err => orca.log?.(err.message))
    if (text) reset = setTimeout(() => bar(), 3500).unref()
  }
  async function trigger(action, signal) {
      try {
        const result = await mutate(() => capture({ action }, signal))
        if (result.copied) bar('Copied', 'success', result.message)
        else if (result.copied === false) bar('Saved only', 'warning', result.message)
        return result.message
      } catch (error) {
        bar('Grab failed', 'danger', error.message)
        throw error
      }
  }
  for (const action of ['region', 'monitor']) {
    orca.commands.register('grab-' + action, (_, { signal }) => trigger(action, signal))
  }
  const hotkey = hotkeyController(orca, action => {
    if (!busy) trigger(action).catch(error => orca.panels.post('changed', { message: error.message, copied: false }))
  }, {
    ...keys, warm: enabled => desktop.keepWarm?.(enabled),
    status: state => {
      warning = state.taken.length ? 'Another program uses ' + state.taken.join(', ') : state.error
      if (warning.length > 80) warning = warning.slice(0, 79) + '…'
      bar()
    }
  })
  const ready = hotkey.restore()
  // Saved overrides may be atomically replaced, created or removed while the panel is closed.
  const poll = keys.windows ? setInterval(() => hotkey.refresh(), 3000).unref() : undefined
  orca.commands.register('grab-status', async () => {
    showKeysUntil = warning ? Date.now() + 15000 : 0
    if (warning) orca.panels.post('openShortcuts', {})
    try { await (keys.openPanel ?? openShortcutPanel)() }
    catch { return 'Open the right sidebar → More → Frame Grab.' }
    return warning ? 'Frame Grab → Shortcuts' : 'Frame Grab'
  })
  handle('hotkey', async () => {
    await ready
    return { ...hotkey.state(), showKeys: Date.now() < showKeysUntil }
  })
  handle('shortcuts', async key => {
    if (!keys.windows) return readBindings(key)
    return hotkey.refresh()
  })
  handle('retryShortcuts', () => hotkey.refresh(true))
  handle('setHotkey', input => hotkey.set(input))
  return async () => { clearInterval(poll); clearTimeout(reset); await hotkey.dispose() }
}

let desktop, dispose
export default function activate(orca, keys = { windows: process.platform === 'win32', defaultOn: false }) {
  if (process.platform !== 'win32') throw Error('Frame Grab requires Windows 11.')
  desktop = createDesktop()
  dispose = register(orca, desktop, toolsOnPath, keys)
}
export async function deactivate() { desktop?.close(); await dispose?.() }

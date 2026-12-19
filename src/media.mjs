// Local filesystem boundary, recent-video discovery and precise extraction via ffmpeg.
import * as fs from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execute = promisify(execFile)
const video = /\.(mp4|mov|webm)$/i
const skip = /^(?:\.git|node_modules|\$Recycle\.Bin|System Volume Information)$/i

// Allow only local fixed drives reported by Windows.
export function localPath(value, drives) {
  const raw = String(value).trim().replaceAll('/', '\\')
  if (!/^[a-z]:\\/i.test(raw) || !drives.includes(raw[0].toUpperCase()) ||
      /[:*?"<>|\x00-\x1f]/.test(raw.slice(2)) ||
      raw.slice(3).split('\\').some(part => /[. ]$/.test(part) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part))) {
    throw Error('Choose an absolute folder on a local fixed drive, without links or parent references.')
  }
  return path.win32.normalize(raw)
}

// Check each existing component before descending, including output folder parents.
export async function checked(value, drives, create = false) {
  const full = localPath(value, drives)
  let cursor = full.slice(0, 3)
  for (const segment of full.slice(3).split('\\').filter(Boolean)) {
    cursor = path.join(cursor, segment)
    if (create) await fs.mkdir(cursor, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error })
    const st = await fs.lstat(cursor)
    if (st.isSymbolicLink() || (await fs.realpath(cursor)).toLowerCase() !== cursor.toLowerCase())
      throw Error('Choose a folder without links or junctions.')
  }
  return full
}

export async function toolsOnPath(drives, search = process.env.PATH ?? '') {
  const tools = {}
  for (const part of search.split(';')) {
    if (tools.ffmpeg && tools.ffprobe) break
    const base = part.replace(/^"|"$/g, '')
    if (!/^[a-z]:[\\/]/i.test(base)) continue
    for (const tool of ['ffmpeg', 'ffprobe']) {
      if (tools[tool]) continue
      try {
        const file = await checked(path.join(base, tool + '.exe'), drives)
        if ((await fs.stat(file)).isFile()) tools[tool] = file
      } catch { /* not on this PATH entry */ }
    }
  }
  return tools
}

export async function recentVideos(roots, drives, signal, limit = 80) {
  const files = []
  const seen = new Set()
  const warnings = []
  const folders = []
  for (const root of roots) {
    try { folders.push(await checked(root, drives)) }
    catch { warnings.push('Cannot open ' + root) }
  }
  const deadline = Date.now() + 30000
  let missed = 0
  async function visit(dir) {
    signal?.throwIfAborted()
    const id = dir.toLowerCase()
    if (seen.has(id)) return
    seen.add(id)
    let children
    try { children = await fs.readdir(dir, { withFileTypes: true }) }
    catch { missed++; return }
    for (const item of children) {
      signal?.throwIfAborted()
      if (item.isSymbolicLink()) continue
      const file = path.join(dir, item.name)
      if (item.isDirectory() && !skip.test(item.name)) folders.push(file)
      if (item.isFile() && video.test(item.name)) {
        try { files.push({ file, time: (await fs.stat(file)).mtimeMs }) }
        catch { missed++ }
      }
    }
  }
  // Bounded batches avoid serial I/O in large render trees or a flood of open handles.
  let offset = 0
  while (offset < folders.length) {
    if (Date.now() > deadline || offset >= 100000) {
      warnings.push('Partial scan. Choose narrower folders for complete results.')
      break
    }
    const batch = folders.slice(offset, offset + 12)
    offset += batch.length
    await Promise.all(batch.map(visit))
  }
  if (missed) warnings.push('Skipped ' + missed + ' unreadable items.')
  return { videos: files.sort((a,b) => b.time - a.time).slice(0, limit), warnings }
}

export function seconds(input) {
  const parts = String(input).trim().split(':')
  if (parts.length > 3 || !parts.every((n,i) =>
    (i === parts.length - 1 ? /^\d+(?:\.\d{1,6})?$/ : /^\d+$/).test(n) && (!i || Number(n) < 60)))
    throw Error('Enter seconds or HH:MM:SS.sss.')
  const value = parts.reduce((sum, n) => sum * 60 + Number(n), 0)
  if (value > 864000) throw Error('Time out of range.')
  return value
}

function inputArgs(file) {
  if (!video.test(file)) throw Error('Choose an MP4, WebM or MOV.')
  return ['-protocol_whitelist', 'file', '-f', /\.webm$/i.test(file) ? 'matroska' : 'mov']
}

async function run(tool, args, signal) {
  const env = process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : { LANG: 'C' }
  const { stdout } = await execute(tool, ['-v', 'error', ...args], {
    windowsHide: true, cwd: process.platform === 'win32' ? process.env.SystemRoot : '/', env, signal,
    timeout: 45000, maxBuffer: 128 * 1024 * 1024, encoding: 'buffer'
  }).catch(error => { throw Error(String(error.stderr || '').slice(0, 300) || 'Decoder stopped or timed out.') })
  return stdout
}

export async function duration(tools, file, signal) {
  if (!tools.ffprobe) return null
  const bytes = await run(tools.ffprobe, [...inputArgs(file), '-show_entries', 'format=duration',
    '-of', 'default=nw=1:nk=1', file], signal)
  const value = Number(bytes.toString())
  return Number.isFinite(value) && value > 0 ? value : null
}

export async function frame(tools, file, time, small, signal, retryEnd = true) {
  if (!tools.ffmpeg) throw Error('ffmpeg is missing. Screen capture is still available.')
  const args = ['-nostdin', ...inputArgs(file), '-ss', seconds(time).toFixed(6), '-i', file,
    '-map', '0:V:0', '-frames:v', '1', '-fps_mode', 'passthrough']
  if (small) args.push('-vf', 'scale=480:270:force_original_aspect_ratio=decrease:out_range=full',
    '-c:v', 'mjpeg', '-pix_fmt', 'yuvj444p')
  else args.push('-c:v', 'png', '-pix_fmt', 'rgb24')
  const bytes = await run(tools.ffmpeg, [...args, '-f', 'image2pipe', 'pipe:1'], signal)
  // Accurate input seeking can skip the final frame when the playhead is inside
  // its display interval. Read the last GOP only, then seek to its last real PTS.
  const end = !bytes.length && retryEnd && tools.ffprobe ? await duration(tools, file, signal) : null
  if (end !== null && seconds(time) < end) {
    // Some Windows builds return no frames for an open-ended read interval.
    // Relative duration starts at the previous keyframe, so allow the full clip length.
    const interval = seconds(time).toFixed(6) + '%+' + (Math.ceil(end) + 1)
    const probe = await run(tools.ffprobe, [...inputArgs(file), '-select_streams', 'V:0',
      '-read_intervals', interval, '-show_entries',
      'frame=best_effort_timestamp_time:format=start_time', '-of', 'json', file], signal)
    const result = JSON.parse(probe)
    const last = Number(result.frames?.at(-1)?.best_effort_timestamp_time) - Number(result.format?.start_time ?? 0)
    if (last >= 0 && last < seconds(time))
      return frame(tools, file, Math.max(0, last - 0.00001).toFixed(6), small, signal, false)
  }
  if (!bytes.length) throw Error('No frame here. Choose an earlier time.')
  return bytes
}

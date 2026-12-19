// The sidebar renders only text and JPEG data. All OS operations belong to the worker.
const $ = id => document.getElementById(id)
const request = (name, input = null, signal) => window.orca.plugin.request(name, input, { timeoutMs: 110000, signal })
const basename = file => file.split(/[\\/]/).pop()
const clock = ms => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
const stamp = seconds => {
  const ms = Math.round(seconds * 1000)
  return Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0') +
    '.' + String(ms % 1000).padStart(3, '0')
}
let settings, current, recentSequence = 0, scanSequence = 0, probe, preview, debounce

function status(message, error = false) {
  $('status').textContent = message
  $('status').classList.toggle('error', error)
}
function problem(error) { status(error.message || String(error), true) }

async function transaction(message, fn) {
  $('main').disabled = $('mode').disabled = true
  status(message)
  try { await fn() }
  catch (error) { problem(error) }
  finally { $('main').disabled = $('mode').disabled = false }
}

function showReceipt(result) {
  if (result.copied) current = result.id
  $('manualPath').hidden = !(result.copied === false && result.file)
  $('manualPath').value = result.file || ''
  status(result.message, result.copied === false)
}

function make(tag, text = '') {
  const node = document.createElement(tag)
  node.textContent = text
  return node
}

async function refresh() {
  const sequence = ++recentSequence
  const list = await request('recent')
  if (sequence !== recentSequence) return
  const area = $('recent')
  area.replaceChildren()
  if (!list.length) area.append(make('p', 'Your last 12 grabs will appear here.'))
  for (const item of list) {
    const row = make('div')
    row.className = 'item'
    const button = make('button')
    button.className = 'reuse' + (current === item.id ? ' current' : '')
    button.title = 'Copy image · ' + item.file
    button.setAttribute('aria-label', 'Copy image · ' + item.label + ' · ' + clock(item.time))
    const copy = mode => transaction('Copying…', async () =>
      showReceipt(await request('use', { id: item.id, mode })))
    button.onclick = () => copy('image')
    if (item.thumb) {
      const img = make('img')
      img.draggable = false
      img.alt = ''
      img.src = 'data:image/jpeg;base64,' + item.thumb
      button.append(img)
    }
    const caption = make('span')
    caption.append(make('b', item.label), make('small', clock(item.time) + ' · ' + item.width + ' × ' + item.height))
    button.append(caption)
    const pathButton = make('button', 'Copy path')
    pathButton.className = 'path'
    pathButton.title = item.file
    pathButton.onclick = () => copy('path')
    const remove = make('button', 'Delete')
    remove.className = 'delete'
    remove.title = 'Permanently delete ' + basename(item.file)
    remove.setAttribute('aria-label', remove.title)
    remove.onclick = () => transaction('Deleting…', async () =>
      showReceipt(await request('use', { id: item.id, remove: true })))
    row.append(button, pathButton, remove)
    area.append(row)
  }
}

function screen(action) {
  const delay = $('delay').checked
  const prompt = action === 'region' ? 'Drag a region · Esc cancels' : 'Capturing display…'
  return transaction(delay ? 'Switch apps now · 3 seconds' : prompt, async () => {
    const display = action === 'monitor' ? $('display').value : ''
    showReceipt(await request('grab', { action, display, delay }))
  })
}

function resetPreview() {
  clearTimeout(debounce)
  preview?.abort()
  $('preview').hidden = true
  $('progress').hidden = false
  $('progress').textContent = 'Loading preview…'
}

function schedulePreview() {
  resetPreview()
  const file = $('files').value
  const time = $('time').value
  if (!file) return
  const { signal } = preview = new AbortController()
  debounce = setTimeout(async () => {
    try {
      const jpeg = await request('preview', { file, time }, signal)
      if (signal.aborted) return
      $('preview').src = 'data:image/jpeg;base64,' + jpeg
      $('preview').hidden = false
      $('progress').hidden = true
    } catch (error) {
      if (!signal.aborted) $('progress').textContent = error.message
    }
  }, 180)
}

async function selected() {
  probe?.abort()
  const { signal } = probe = new AbortController()
  const file = $('files').value
  $('time').value = $('scrub').value = '0'
  $('duration').textContent = ''
  $('scrub').disabled = true
  $('extract').disabled = !file
  $('viewer').hidden = !file
  $('location').textContent = $('location').title = file
  schedulePreview()
  if (!file) return
  try {
    const end = await request('duration', { file }, signal)
    if (signal.aborted || !end) return
    $('duration').textContent = '/ ' + stamp(end)
    $('scrub').max = String(Math.max(0, end - 0.001))
    $('scrub').disabled = false
  } catch (error) {
    if (!signal.aborted) $('warning').textContent = 'Duration unavailable. Enter a time below.'
  }
}

async function scan() {
  const seq = ++scanSequence
  const files = $('files')
  if (!settings.prefs.roots.length) {
    $('warning').textContent = 'Add a video folder below to see recent clips.'
    files.replaceChildren(new Option('No folders selected', ''))
    $('folders').open = true
    $('scan').disabled = false
    await selected()
    return
  }
  files.replaceChildren(new Option('Looking for videos…', ''))
  $('scan').disabled = true
  await selected()
  try {
    const { videos, warnings } = await request('videos')
    if (seq !== scanSequence) return
    if (!settings.ffprobe) warnings.push('ffprobe missing. Enter the time manually.')
    if (!videos.length) warnings.push('Check your video folders below.')
    $('warning').textContent = warnings.join(' ')
    files.replaceChildren(new Option(videos.length ? 'Choose a recent video…' : 'No videos found', ''))
    for (const { file, time } of videos) {
      const option = new Option(basename(file) + ' · ' + new Date(time).toLocaleDateString(), file)
      option.title = file
      files.append(option)
    }
  } catch (error) {
    if (seq === scanSequence) {
      files.replaceChildren(new Option('Scan failed', ''))
      problem(error)
    }
  } finally { if (seq === scanSequence) $('scan').disabled = false }
}

function extract() {
  return transaction('Extracting original size…', async () => {
    showReceipt(await request('grab', { action: 'video', file: $('files').value, time: $('time').value }))
  })
}

async function start() {
  settings = await request('init')
  const { prefs, screens, pictures, ffmpeg } = settings
  $('mode').value = prefs.mode
  $('output').value = prefs.output
  $('output').placeholder = pictures
  $('defaultPath').textContent = 'Leave blank for ' + pictures
  $('roots').value = prefs.roots.join('\n')
  $('roots').placeholder = 'Full path to a local video folder'
  for (const [i, screen] of screens.entries()) {
    const dimensions = screen.width && screen.height ? ' · ' + screen.width + ' × ' + screen.height : ''
    const label = 'Display ' + (screen.id.replace(/\D/g, '') || i + 1) + dimensions + (screen.primary ? ' · Main' : '')
    $('display').append(new Option(label, screen.id, screen.primary, screen.primary))
  }
  if (!ffmpeg) {
    $('picker').hidden = true
    $('warning').textContent = 'ffmpeg missing from PATH. Screen capture is available.'
  }
  $('main').disabled = $('mode').disabled = false
  $('display').hidden = !screens.length
  $('monitorTarget').textContent = 'Monitor under pointer'
  status('Grab, then paste with Ctrl+V.')
  if ($('video').open && ffmpeg) scan()
  await refresh()
}

let requested = false
function showKeys() {
  $('hotkeyControls').scrollIntoView?.({ block: 'center' })
  $('globalKey').focus?.({ preventScroll: true })
}
$('editKeys').onclick = showKeys
window.orca.plugin.on('openShortcuts', showKeys)
function renderHotkey(state) {
  const { windows, enabled, registered, choices, error } = state
  $('hotkeyControls').hidden = $('hotkeyBadge').hidden = !windows
  if (!windows) return
  requested = state.requested
  $('hotkeyBadge').textContent = !requested ? 'Windows · Off' :
    !enabled ? 'Windows · Unavailable' : registered.region && registered.monitor ? 'Windows · On' : 'Windows · Partial'
  $('hotkeyBadge').classList.toggle('active', enabled)
  for (const [id, action] of [['globalKey', 'region'], ['globalMonitor', 'monitor']]) {
    const local = state.keys?.['grab-' + action]?.split(' / ')[0] || 'Orca'
    $(id).replaceChildren(new Option(local + ' · auto', ''), ...choices.map(k => new Option(k,k)))
    $(id).value = state[action]
    $(id).title = state[action] || 'Follow Orca · ' + local
  }
  $('activeKeys').textContent = requested
    ? 'Region · ' + (registered.region || 'Inactive') + '\nMonitor · ' + (registered.monitor || 'Inactive')
    : 'Focus Orca to use its shortcuts.'
  if (registered.region && registered.monitor && requested) {
    $('activeKeys').textContent = 'Works in other apps. Auto follows Orca.'
  }
  $('retryKeys').hidden = !error
  $('globalToggle').textContent = requested ? 'Turn off' : 'Turn on'
  $('keyWarning').hidden = !error
  $('hotkeyError').textContent = error
  if (state.keys) renderBindings(state)
  if (state.showKeys) showKeys()
}
async function changeKeys(enabled, retry = false) {
  const controls = ['globalToggle', 'globalKey', 'globalMonitor', 'retryKeys']
  for (const id of controls) $(id).disabled = true
  try {
    renderHotkey(await request(retry ? 'retryShortcuts' : 'setHotkey', {
      enabled, region: $('globalKey').value, monitor: $('globalMonitor').value
    }))
  } catch (error) { problem(error) }
  finally { for (const id of controls) $(id).disabled = false }
}
$('globalToggle').onclick = () => changeKeys(!requested)
$('globalKey').onchange = $('globalMonitor').onchange = () => changeKeys(requested)
$('retryKeys').onclick = () => changeKeys(requested, true)
window.orca.plugin.on('hotkeyState', renderHotkey)
request('hotkey').then(renderHotkey).catch(error => {
  $('hotkeyBadge').textContent = 'Windows · unavailable'
  $('keyWarning').hidden = false
  $('hotkeyError').textContent = error.message
})

function renderBindings({ keys, source }) {
  $('regionKeys').textContent = keys['grab-region']
  $('monitorKeys').textContent = keys['grab-monitor']
  $('keySource').textContent = source
}
async function shortcuts() {
  try {
    renderBindings(await request('shortcuts', window.location?.hostname ?? 'local.frame-grab'))
  } catch (error) { $('keySource').textContent = error.message }
}
$('shortcuts').ontoggle = () => { if ($('shortcuts').open) return shortcuts() }
$('readKeys').onclick = shortcuts
$('region').onclick = () => screen('region')
$('monitor').onclick = () => screen('monitor')
$('refresh').onclick = () => refresh().catch(problem)
$('scan').onclick = scan
$('video').ontoggle = () => {
  if ($('video').open && settings?.ffmpeg && !$('files').options.length) scan()
}
$('files').onchange = selected
$('scrub').oninput = () => { $('time').value = stamp(Number($('scrub').value)); schedulePreview() }
$('time').oninput = () => {
  const seconds = $('time').value.split(':').reduce((total, part) => total * 60 + Number(part), 0)
  if (Number.isFinite(seconds)) $('scrub').value = String(seconds)
  schedulePreview()
}
$('time').onkeydown = event => { if (event.key === 'Enter' && !$('extract').disabled) extract() }
$('extract').onclick = extract
$('mode').onchange = () => transaction('Saving…', async () => {
  try {
    settings.prefs = await request('configure', { ...settings.prefs, mode: $('mode').value })
    status('The next grab will copy its ' + settings.prefs.mode + '.')
  } finally { $('mode').value = settings.prefs.mode }
})
$('settings').onsubmit = event => {
  event.preventDefault()
  transaction('Saving…', async () => {
    const roots = $('roots').value.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
    settings.prefs = await request('configure', { roots, mode: $('mode').value, output: $('output').value })
    status('Folders saved.')
    $('folders').open = false
    $('files').replaceChildren()
    ++scanSequence
    if (settings.ffmpeg && $('video').open) scan()
  })
}
window.orca.plugin.on('changed', result => { showReceipt(result); refresh().catch(problem) })
start().catch(problem)

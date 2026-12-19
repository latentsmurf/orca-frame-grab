// Orca check skips HTML panels. Exercise the shipped script and actual HTML ids without a window.
import { test } from 'orca/testing'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

class Element {
  children = []
  classList = { toggle() {} }
  value = ''
  textContent = ''
  hidden = false
  constructor(text = '', value = '') { this.textContent = text; this.value = value }
  append(...nodes) { this.children.push(...nodes) }
  replaceChildren(...nodes) { this.children = nodes }
  get options() { return this.children }
  setAttribute(key, value) { this[key] = value }
  focus() { this.focused = true }
}

async function sidebar(ffmpeg = true, roots = ['Videos']) {
  const html = readFileSync('src/panel.html','utf8')
  const script = readFileSync('src/panel.js','utf8')
  const elements = {}
  for (const match of html.matchAll(/\sid="([^"]+)"/g)) {
    assert(!elements[match[1]], 'Duplicate id ' + match[1])
    elements[match[1]] = new Element()
  }
  const calls = []
  let listener, timer, hotkeyState
  const plugin = {
    on(name, fn) {
      if (name === 'changed') listener = fn
      if (name === 'hotkeyState') hotkeyState = fn
    },
    async request(name, input) {
      calls.push({ name, input })
      switch (name) {
        case 'hotkey': case 'setHotkey': case 'retryShortcuts':
          return { windows: true, enabled: !!input?.enabled, requested: !!input?.enabled,
            region: input?.region || '', monitor: input?.monitor || '',
            keys: { 'grab-region': 'Alt+Shift+G', 'grab-monitor': 'Alt+Shift+M' },
            registered: { region: input?.region || 'Alt+Shift+G', monitor: input?.monitor || 'Alt+Shift+M' },
            choices: ['Alt+Shift+G','Alt+Shift+M','Alt+J'], error: '' }
        case 'shortcuts': return { keys: { 'grab-region': 'Alt+R', 'grab-monitor': 'Unbound' }, source: 'Saved' }
        case 'init': return { prefs: { mode: 'image', output: '', roots },
          screens: [{ id: 'DISPLAY1', width: 1920, height: 1080, primary: true }],
          pictures: 'Frames', ffmpeg, ffprobe: true }
        case 'recent': return [{ id:'aaaa', file:'Frames\\a.png', width:321, height:123,
          label:'<region>', time: 1234, thumb:'jpeg' }]
        case 'videos': return { videos: [{ file:'Videos\\b.mov', time: 2222 }], warnings: [] }
        case 'duration': return 13
        case 'preview': return 'jpeg'
        case 'configure': return input
        case 'grab': case 'use': return { id: 'aaaa', copied: true, message:'Copied' }
        default: throw Error('Unexpected request ' + name)
      }
    }
  }
  runInNewContext(script, {
    document: { getElementById: id => elements[id], createElement: () => new Element() },
    window: { orca: { plugin } }, Option: Element, AbortController,
    clearTimeout() { timer = undefined },
    setTimeout(fn) { timer = fn }
  })
  await new Promise(resolve => setImmediate(resolve))
  return { elements, calls, listener, hotkeyState, firePreview: () => timer() }
}

test('Windows badge and both keys reflect registration, live changes and disable', async () => {
  const { elements: el } = await sidebar()
  assert.equal(el.monitorTarget.textContent, 'Monitor under pointer')
  assert.match(el.hotkeyBadge.textContent, /Off/)
  await el.globalToggle.onclick()
  assert.match(el.hotkeyBadge.textContent, /On/)
  assert.match(el.activeKeys.textContent, /other apps/)
  assert.equal(el.globalKey.options[1].value, 'Alt+Shift+G')
  assert.equal(el.globalMonitor.options[2].value, 'Alt+Shift+M')
  el.globalKey.value = 'Alt+J'
  await el.globalKey.onchange()
  assert.equal(el.globalKey.value, 'Alt+J')
  el.globalMonitor.value = 'Alt+Shift+M'
  await el.globalMonitor.onchange()
  assert.equal(el.globalKey.value, 'Alt+J')
  assert.equal(el.globalMonitor.value, 'Alt+Shift+M')
  await el.globalToggle.onclick()
  assert.match(el.hotkeyBadge.textContent, /Off/)
  assert(!el.globalKey.disabled)
})

test('rail entry has a distinct icon, working status route and direct controls before the gallery', () => {
  const manifest = JSON.parse(readFileSync('orca-plugin.json','utf8')).contributes
  const panel = manifest.panels.find(item => item.id === 'frame-grab')
  assert.equal(panel.title, 'Frame Grab')
  assert(panel.icon.path)
  assert.equal(manifest.statusBarItems[0].command, 'grab-status')
  const html = readFileSync(panel.entry, 'utf8')
  for (const label of ['Grab region', 'Grab monitor', 'id="globalKey"', 'id="globalMonitor"', 'id="globalToggle"']) {
    assert(html.indexOf(label) > 0 && html.indexOf(label) < html.indexOf('id="recent"'))
  }
  assert.match(html, /Save folder &amp; video folders/)
})

test('a conflict is visible and the button focuses the in-place key controls', async () => {
  const { elements: el, hotkeyState } = await sidebar()
  assert(el.keyWarning.hidden)
  hotkeyState({ windows: true, enabled: true, requested: true, choices: [],
    registered: { monitor: 'Alt+Shift+M' }, error: 'Another program uses Alt+Shift+G.' })
  assert.equal(el.keyWarning.hidden, false)
  assert.match(el.hotkeyError.textContent, /Another program uses Alt\+Shift\+G/)
  assert.match(el.hotkeyBadge.textContent, /Partial/)
  el.editKeys.onclick()
  assert(el.globalKey.focused)
  await el.retryKeys.onclick()
  assert(el.keyWarning.hidden)
})

test('shortcut section reads on demand and can refresh saved overrides', async () => {
  const { elements: el, calls } = await sidebar()
  assert(!calls.some(call => call.name === 'shortcuts'))
  el.shortcuts.open = true
  await el.shortcuts.ontoggle()
  assert.equal(el.regionKeys.textContent, 'Alt+R')
  assert.equal(el.monitorKeys.textContent, 'Unbound')
  await el.readKeys.onclick()
  assert.equal(calls.at(-1).name, 'shortcuts')
})

test('sidebar binds copy, monitor, region, recopy and delete to the right actions', async () => {
  const { elements: el, calls, listener } = await sidebar()
  assert.equal(el.main.disabled, false)
  assert.equal(el.display.options.length, 1)
  el.mode.value = 'path'
  await el.mode.onchange()
  assert.equal(calls.at(-1).input.mode, 'path')
  el.display.value = 'DISPLAY1'
  el.delay.checked = true
  await el.monitor.onclick()
  assert.equal(calls.at(-1).input.display, 'DISPLAY1')
  assert.equal(calls.at(-1).input.delay, true)
  await el.region.onclick()
  assert.equal(calls.at(-1).input.action, 'region')
  const [copy, pathButton, remove] = el.recent.children[0].children
  assert.equal(copy.children[1].children[0].textContent, '<region>')
  await copy.onclick()
  assert.equal(calls.at(-1).input.id, 'aaaa')
  assert.equal(calls.at(-1).input.mode, 'image')
  await pathButton.onclick()
  assert.equal(calls.at(-1).input.mode, 'path')
  await remove.onclick()
  assert.equal(calls.at(-1).input.remove, true)
  listener({ message:'New grab' })
  assert.equal(el.status.textContent, 'New grab')
  assert.equal(calls.at(-1).name, 'recent')
})

test('new installations ask for a folder without scanning the user drive', async () => {
  const { elements: el, calls } = await sidebar(true, [])
  await el.scan.onclick()
  assert(el.folders.open)
  assert.equal(calls.some(call => call.name === 'videos'), false)
  assert.match(el.warning.textContent, /Add a video folder/)
})

test('video choice, scrub preview and typed extraction use the selected file', async () => {
  const { elements: el, calls, firePreview } = await sidebar()
  await el.scan.onclick()
  el.files.value = el.files.options[1].value
  await el.files.onchange()
  assert.equal(el.scrub.disabled, false)
  el.scrub.value = '8.75'
  el.scrub.oninput()
  await firePreview()
  assert.equal(calls.at(-1).input.time, '0:08.750')
  assert.match(el.preview.src, /^data:image\/jpeg/)
  el.time.value = '0:11.25'
  el.time.oninput()
  await el.extract.onclick()
  assert.equal(calls.at(-1).input.action, 'video')
  assert.equal(calls.at(-1).input.time, '0:11.25')
  assert.equal(calls.at(-1).input.file, 'Videos\\b.mov')
})

test('missing ffmpeg leaves both screen actions available and shows the reason', async () => {
  const { elements: el } = await sidebar(false)
  assert.equal(el.picker.hidden, true)
  assert.match(el.warning.textContent, /ffmpeg/)
  assert.equal(el.main.disabled, false)
})

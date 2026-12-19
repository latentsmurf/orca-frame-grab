// Fake registrations only. The separate opt-in smoke test checks real Windows ownership.
import { test } from 'orca/testing'
import assert from 'node:assert/strict'
import { chord } from '../src/hotkey.mjs'
import { hotkeyController } from '../src/windows-keys.mjs'
import { keyFromModule, openShortcutPanel } from '../src/shortcuts.mjs'
import { register } from '../src/worker.mjs'

const pair = { region: 'Alt+Shift+G', monitor: 'Alt+Shift+M' }
const both = { enabled: true, region: '', monitor: '' }
const off = { ...both, enabled: false }
function rig() {
  const calls = [], grabs = [], logs = [], updates = [], posts = [], held = new Set()
  const keys = { 'grab-region': pair.region, 'grab-monitor': pair.monitor }
  const refusals = new Map()
  const commands = new Map(), handlers = new Map(), storage = new Map()
  const orca = {
    storage,
    log: line => logs.push(line),
    commands: { register: (name, fn) => commands.set(name, fn) },
    host: { call: async (_, item) => updates.push(item) },
    panels: { post: (name, state) => posts.push({ name, state }),
      handle: (name, fn) => handlers.set(name, input => fn(input, {})) }
  }
  const config = {
    windows: true, defaultOn: true,
    read: async () => ({ keys: { ...keys }, source: 'Test' }),
    open: async (entries, press, exit) => {
      const codes = entries.map(e => refusals.get(e.key) ?? 0)
      const session = { entries, press, exit }
      calls.push(session)
      if (!entries.some((e,i) => e.action && !codes[i])) return { codes }
      assert.equal(held.size, 0)
      held.add(session)
      return { codes, stop: async () => held.delete(session) }
    }
  }
  const make = () => hotkeyController(orca, action => grabs.push(action), config)
  return { make, orca, config, storage, keys, held, calls, grabs, logs, refusals, updates, commands, handlers, posts }
}

test('key aliases use one virtual key, invalid combinations are never sent', () => {
  assert.deepEqual(chord(pair.region), [5,71])
  assert.deepEqual(chord('Shift+Alt+m'), [5,77])
  assert.deepEqual(chord('Mod+Alt+G'), [3,71])
  assert.deepEqual(chord('F9'), [0,120])
  assert.deepEqual(chord('Ctrl+Shift+F8'), [6,119])
  assert.equal(chord('Ctrl+Ctrl+G'), null)
  assert.equal(chord('Ctrl+unknown'), null)
})

test('enabled startup holds both keys, routes actions, ignores stale input and restores Off', async () => {
  const r = rig(), first = r.make()
  const active = await first.restore()
  assert.deepEqual(active.registered, pair)
  assert.match(r.logs[0], /registered region Alt\+Shift\+G, monitor Alt\+Shift\+M/)
  const original = r.calls[0]
  original.press('region')
  original.press('monitor')
  assert.equal(r.held.size, 1)
  await first.set(off)
  assert.equal(r.held.size, 0)
  assert(r.calls[1].entries.every(e => !e.action))
  original.press('region')
  original.exit('late error')
  assert.deepEqual(r.grabs, ['region','monitor'])
  assert.equal(first.state().error, '')
  await first.dispose()
  const second = r.make()
  assert.equal((await second.restore()).requested, false)
  assert.equal(r.held.size, 0)
  await second.dispose()
})

test('old disabled setting stays off and old custom key survives upgrade', async () => {
  const r = rig()
  r.storage.set('hotkey.v1', { enabled: false, key: 'Alt+G' })
  const first = r.make()
  assert.equal((await first.restore()).enabled, false)
  await first.dispose()
  r.storage.set('hotkey.v1', { enabled: true, key: 'Alt+K' })
  const second = r.make()
  assert.equal((await second.restore()).registered.region, 'Alt+K')
  await second.dispose()
  assert.equal(r.held.size, 0)
})

test('partial refusal keeps the free key active, retry clears the alert and a lost helper reports failure', async () => {
  const r = rig(), controller = r.make()
  r.refusals.set(pair.region, 1409)
  const result = await controller.restore()
  assert.deepEqual(result.registered, { monitor: pair.monitor })
  assert.match(result.error, /Another program uses Alt\+Shift\+G/)
  r.calls[0].press('region')
  r.calls[0].press('monitor')
  assert.deepEqual(r.grabs, ['monitor'])
  r.refusals.clear()
  const okay = await controller.refresh(true)
  assert.equal(okay.error, '')
  assert.deepEqual(okay.registered, pair)
  r.calls.at(-1).exit('Helper disconnected')
  assert.equal(controller.state().enabled, false)
  assert.match(r.posts.at(-1).state.error, /disconnected/)
  await controller.dispose()
})

test('Orca-only startup still probes all keys, detects saved edits and never holds a shortcut', async () => {
  const r = rig()
  r.config.defaultOn = false
  const controller = r.make()
  await controller.restore()
  await controller.refresh()
  assert.equal(r.calls.length, 1)
  r.keys['grab-region'] = 'Alt+G / Alt+J'
  r.refusals.set('Alt+G', 1409)
  const state = await controller.refresh()
  assert.match(state.error, /Another program uses Alt\+G/)
  assert.equal(r.calls[1].entries.length, 3)
  assert(r.calls[1].entries.every(e => !e.action))
  assert.equal(r.held.size, 0)
  await controller.dispose()
})

test('a binding change replaces the old registration and unbound keys stay unbound', async () => {
  const r = rig(), controller = r.make()
  await controller.restore()
  r.keys['grab-region'] = 'Shift+Alt+Y'
  r.keys['grab-monitor'] = 'Unbound'
  assert.deepEqual((await controller.refresh()).registered, { region: 'Shift+Alt+Y' })
  assert.equal(r.held.size, 1)
  r.keys['grab-region'] = 'Ctrl+C'
  assert.match((await controller.refresh()).error, /Orca-only/)
  assert.equal(r.held.size, 0)
  await assert.rejects(controller.set({ ...both, region: 'Alt+F4' }))
  await controller.dispose()
})

test('same key for two actions is never silently rerouted, unexpected Windows errors are distinct', async () => {
  const r = rig(), controller = r.make()
  const conflict = await controller.set({ ...both, region: 'Alt+J', monitor: 'Alt+J' })
  assert.match(conflict.error, /both captures/)
  assert.equal(r.held.size, 0)
  r.refusals.set(pair.region, 5)
  const result = await controller.set(both)
  assert.match(result.error, /Windows refused Alt\+Shift\+G \(5\)/)
  assert.deepEqual(result.taken, [])
  await controller.dispose()
})

test('worker teardown during registration releases the arriving handle', async () => {
  const r = rig()
  let resolve, stopped = false
  r.config.open = () => new Promise(done => resolve = done)
  const controller = r.make()
  const pending = controller.restore()
  await new Promise(done => setImmediate(done))
  await controller.dispose()
  resolve({ codes: [0,0], stop: async () => { stopped = true } })
  await pending
  assert(stopped)
  assert.equal(controller.state().enabled, false)
})

test('status and sidebar name conflicts and route to shortcuts in one click without a capture', async () => {
  const r = rig()
  let opened = 0
  r.refusals.set(pair.monitor, 1409)
  const dispose = register(r.orca, { call: () => assert.fail('Unexpected capture') }, undefined,
    { ...r.config, openPanel: async () => opened++ })
  try {
    await r.handlers.get('hotkey')()
    assert.match(r.updates.at(-1).text, /Another program uses Alt\+Shift\+M/)
    assert.match(r.posts.at(-1).state.error, /Another program uses Alt\+Shift\+M/)
    await r.commands.get('grab-status')(null, {})
    assert.equal(opened, 1)
    assert.equal(r.posts.at(-1).name, 'openShortcuts')
    assert.equal((await r.handlers.get('hotkey')()).showKeys, true)
    r.refusals.clear()
    await r.handlers.get('retryShortcuts')()
    assert.equal(r.updates.at(-1).text, 'Frame Grab')
    assert.equal(await r.commands.get('grab-status')(), 'Frame Grab')
    assert.equal(opened, 2)
    assert.equal((await r.handlers.get('hotkey')()).showKeys, false)
  } finally { await dispose() }
  if (process.platform === 'win32') await openShortcutPanel(async (_, args, opts) => {
    assert.deepEqual(args.slice(0,5), ['plugin','open',keyFromModule(import.meta.url),'--panel','frame-grab'])
    assert(opts.windowsHide)
  })
})

test('a new installation leaves both Windows-wide shortcuts off', async () => {
  const r = rig()
  delete r.config.defaultOn
  const controller = r.make()
  const state = await controller.restore()
  assert.equal(state.requested, false)
  assert.equal(state.enabled, false)
  assert.equal(r.held.size, 0)
  await controller.dispose()
})

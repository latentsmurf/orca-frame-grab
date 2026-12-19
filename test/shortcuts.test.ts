// Exercise only synthetic Orca settings.
import { test } from 'orca/testing'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { bindings, keyFromModule } from '../src/shortcuts.mjs'
const manifest = { contributes: { keybindings: [
  { command: 'grab-region', key: 'Mod+G' }, { command: 'grab-monitor', key: 'Alt+M' }
] } }
test('manifest offers the two Windows-tested shortcuts', () => {
  const actual = JSON.parse(readFileSync('orca-plugin.json','utf8'))
  assert.deepEqual(bindings(actual, {}, 'win32', 'local.frame-grab'),
    { 'grab-region': 'Alt+Shift+G', 'grab-monitor': 'Alt+Shift+M' })
})
test('installed copies read bindings for their publisher, independent of ancestor names', () => {
  const module = 'https://invalid/outer.frame-grab/plugins/example-org.frame-grab/src/shortcuts.mjs'
  const key = keyFromModule(module)
  assert.equal(key, 'example-org.frame-grab')
  const overrides = { ['plugin:' + key + '/grab-region']: 'Alt+Shift+J' }
  assert.equal(bindings(manifest, overrides, 'win32', key)['grab-region'], 'Alt+Shift+J')
  assert.equal(keyFromModule('https://invalid/outer.frame-grab/dev/src/shortcuts.mjs'), 'local.frame-grab')
})
test('per-platform overrides beat shared keys, including explicit unbinding', () => {
  const id = 'plugin:local.frame-grab/grab-region'
  const doc = { keybindings: { [id]: ['Alt+H','Alt+F8'] }, platforms: { win32: { [id]: null } } }
  assert.equal(bindings(manifest, doc, 'win32', 'local.frame-grab')['grab-region'], 'Unbound')
  assert.equal(bindings(manifest, doc, 'linux', 'local.frame-grab')['grab-region'], 'Alt+H / Alt+F8')
  assert.equal(bindings(manifest, doc, 'darwin', 'other.frame-grab')['grab-region'], 'Cmd+G')
  assert.equal(bindings(manifest, { [id]: 'Ctrl+G' }, 'linux', 'local.frame-grab')['grab-region'], 'Ctrl+G')
})

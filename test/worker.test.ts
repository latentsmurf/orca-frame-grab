// Orca's real dispatch and storage facades, backed by a fake desktop. No clipboard writes.
import { mockHost, mountWorker, test } from 'orca/testing'
import assert from 'node:assert/strict'
import * as fs from 'node:fs/promises'
import path from 'node:path'
import * as main from '../src/worker.mjs'
import { localPath, recentVideos, seconds } from '../src/media.mjs'

test('worker main can register and unload without starting a desktop session', async () => {
  const worker = await mountWorker({ default: orca => main.default(orca, { windows: false }), deactivate: main.deactivate })
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('time parser handles fractional timestamps and rejects malformed or out-of-range input', () => {
  assert.equal(seconds('01:03:02.125'), 3782.125)
  assert.equal(seconds('1:02.7'), 62.7)
  assert.equal(seconds('92.625'), 92.625)
  for (const time of ['-1', '0:60', '1:60:01', '1::1', 'NaN', '', '5 -i x', '1e6']) {
    assert.throws(() => seconds(time))
  }
})

test('network, device, stream, unlisted drive and traversal paths are refused before any I/O', () => {
  const drives = ['C']
  const prefix = drives[0] + ':'
  for (const input of ['\\\\server\\share', '\\\\?\\' + prefix + '\\data', 'Z' + ':\\media',
    prefix + '\\test:stream', prefix + '\\data\\..\\escape', prefix + 'foo', 'https://invalid', prefix + '\\CON']) {
    assert.throws(() => localPath(input, drives))
  }
  assert.equal(localPath(prefix + '/My Photos', drives), prefix + '\\My Photos')
  for (const drive of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ')
    assert.equal(localPath(drive + ':/Media', [drive]), drive + ':\\Media')
  assert.throws(() => main.preferences({ mode: 'send', roots: [], output: '' }, drives))
  assert.equal(main.nameFor('1s Movie ? *', '12345678', new Date(2026, 2, 9, 1, 2, 3, 4)),
    '2026-03-09_01-02-03-004_1s-Movie-_12345678.png')
})

test('screen commands, cancel, copy modes, repeat, delete and identity checks', async () => {
  await fs.mkdir('.orca', { recursive: true })
  const root = await fs.mkdtemp(path.resolve('.orca/grab-test-'))
  const host = mockHost()
  const drives = process.platform === 'win32' ? [root[0].toUpperCase()] : null
  const calls = []
  const desktop = {
    async call(data) {
      calls.push(data)
      if (data.action === 'info') return { drives, pictures: root, screens: [{ id: 'main' }] }
      if (data.action === 'region') return { cancelled: true }
      if (data.action === 'monitor') await fs.writeFile(data.file, 'movietest', { flag: 'wx' })
      return { copied: true, width: 320, height: 180, thumb: 'jpeg' }
    }
  }
  const worker = await mountWorker({ default(orca) { main.register(orca, desktop, async () => ({})) } }, { host })
  try {
    const init = await worker.request('init')
    assert.equal(init.ffmpeg, false)
    assert.equal(init.prefs.mode, 'image')
    assert.deepEqual(init.prefs.roots, [])
    assert.deepEqual(await worker.request('videos'), { videos:[], warnings:[] })
    assert.match(await worker.command('grab-region'), /Cancelled/)
    assert.deepEqual(await worker.request('recent'), [])
    assert.match(await worker.command('grab-monitor'), /Image copied/)
    const [first] = await worker.request('recent')
    assert.equal(first.thumb, 'jpeg')
    assert.equal(first.width, 320)
    assert.equal(path.dirname(first.file), path.join(root, 'Frame Grabs'))
    await worker.request('configure', { mode: 'path', roots: [root], output: root })
    const copied = await worker.request('use', { id: first.id })
    assert.equal(copied.file, first.file)
    assert.equal(calls.at(-1).mode, 'path')
    await worker.request('use', { id: first.id, mode: 'image' })
    assert.equal(calls.at(-1).mode, 'image')
    assert.equal((await worker.request('init')).prefs.mode, 'path')
    await assert.rejects(worker.request('use', { id: first.id, mode: 'send' }))
    await assert.rejects(worker.request('use', { id: 'fake', remove: true }))
    await assert.rejects(worker.request('grab', { action: 'monitor', display: 'not connected' }))
    await assert.rejects(worker.request('grab', { action: 'video', file: path.join(root, 'unknown.mp4'), time: '1' }))
    const second = await worker.request('grab', { action: 'monitor', display: 'main' })
    assert.equal(path.dirname(second.file), root)
    await worker.request('use', { id: second.id, remove: true })
    await assert.rejects(fs.stat(second.file))
    await fs.writeFile(first.file, 'replacement must survive')
    await assert.rejects(worker.request('use', { id: first.id, remove: true }))
    assert.equal(await fs.readFile(first.file, 'utf8'), 'replacement must survive')
    assert.deepEqual(await worker.request('recent'), [])
    assert.equal(worker.posts.filter(post => post.event === 'changed').length, 6)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
    await fs.rm(root, { force: true, recursive: true })
  }
})

test('newest supported files first, nested and overlapping roots, unreadable folder warning', async () => {
  await fs.mkdir('.orca', { recursive: true })
  const root = await fs.mkdtemp(path.resolve('.orca/grab-test-'))
  try {
    const sub = path.join(root, 'takes')
    await fs.mkdir(sub)
    for (const [i, name] of ['a.mp4', 'b.WEBM', 'c.MOV', 'd.avi'].entries()) {
      const file = path.join(sub, name)
      await fs.writeFile(file, 'test')
      await fs.utimes(file, 1000 + i, 1000 + i)
    }
    const drives = process.platform === 'win32' ? [root[0].toUpperCase()] : null
    const results = await recentVideos([root, sub, path.join(root,'missing')], drives)
    assert.deepEqual(results.videos.map(row => path.basename(row.file)), ['c.MOV','b.WEBM','a.mp4'])
    assert.equal(results.warnings.length, 1)
  } finally { await fs.rm(root, { force: true, recursive: true }) }
})

// Desktop integration test. Real decoder and JPEG helper, synthetic sources, no OS clipboard.
import assert from 'node:assert/strict'
import * as fs from 'node:fs/promises'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createDesktop } from '../src/desktop.mjs'
import { toolsOnPath, frame } from '../src/media.mjs'
import { register } from '../src/worker.mjs'

const desktop = createDesktop()
const testRoot = path.resolve('.orca')
await fs.mkdir(testRoot, { recursive: true })
const root = await fs.mkdtemp(path.join(testRoot, 'frame-smoke-'))
try {
  // Only the synthetic video folder and tools on PATH are used. No display or drive enumeration.
  const drives = [root, ...process.env.PATH.split(';')].filter(p => /^[a-z]:[\\/]/i.test(p)).map(p => p[0].toUpperCase())
  const info = { drives, pictures: root, screens: [] }
  const tools = await toolsOnPath(info.drives)
  assert(tools.ffmpeg && tools.ffprobe, 'For this smoke test, ffmpeg and ffprobe must be on PATH.')
  const handlers = new Map()
  const data = new Map()
  const host = {
    panels: { handle: (name, fn) => handlers.set(name, fn), post: () => {} },
    commands: { register() {} },
    storage: data
  }
  const calls = []
  register(host, {
    async call(input, signal) {
      if (input.action === 'copy') {
        calls.push(input)
        const jpeg = await desktop.call({action: 'thumbs', items: [{ id: 'sample', file: input.file }]}, signal)
        assert.equal(Buffer.from(jpeg.sample,'base64').readUInt16BE(0), 0xffd8)
        return { copied: false, width: 1280, height: 720, thumb: jpeg.sample }
      }
      if (input.action === 'info') return info
      assert.equal(input.action, 'thumbs')
      return desktop.call(input, signal)
    }
  }, async () => tools)
  const ask = (name, input) => handlers.get(name)(input, { signal: new AbortController().signal })
  await ask('configure', { output: root, roots: [root], mode: 'image' })
  const call = args => execFileSync(tools.ffmpeg, ['-v', 'error', '-nostdin', ...args], { windowsHide: true })
  for (const ext of ['mp4','mov','webm']) {
    const file = path.join(root, 'Cut & café 第2版.' + ext)
    const codec = ext === 'webm' ? ['-c:v','libvpx-vp9','-deadline','realtime','-cpu-used','8'] : ['-c:v','mpeg4']
    call(['-f','lavfi','-i','color=red:s=1280x720:r=4:d=1','-f','lavfi','-i','color=blue:s=1280x720:r=4:d=1',
      '-filter_complex','[0:v][1:v]concat=n=2:v=1:a=0', ...codec, file])
    const { videos } = await ask('videos')
    assert(videos.some(row => row.file === file))
    assert.equal(await ask('duration', { file }), 2)
    const preview = Buffer.from(await ask('preview', { file, time: '00:01.250' }), 'base64')
    assert.equal(preview.readUInt16BE(0), 0xffd8)
    const result = await ask('grab', { action: 'video', file, time: '1.25' })
    assert.equal(calls.at(-1).file, result.file)
    assert.equal(result.copied, false)
    assert.match(result.message, /retry/)
    const png = await fs.readFile(result.file)
    assert.equal(png.toString('ascii',1,4),'PNG')
    assert.equal(png.readUInt32BE(16),1280)
    assert.equal(png.readUInt32BE(20),720)
    const [red,,blue] = call(['-i',result.file,'-vf','scale=1:1','-pix_fmt','rgb24','-f','rawvideo','pipe:1'])
    assert(blue > 240 && red < 10, 'Expected blue in the second second of the clip.')
    const last = await frame(tools, file, '1.999', false)
    assert.equal(last.readUInt32BE(16), 1280)
    assert.deepEqual(last, png, 'The last frame must still show the second color.')
    const lastPreview = await frame(tools, file, '1.999', true)
    assert.deepEqual(lastPreview, preview, 'The preview must match the last frame.')
    await assert.rejects(frame(tools, file, '10', false), /No frame/)
    assert.equal((await ask('recent'))[0].id, result.id)
    await ask('use', { id: result.id, remove: true })
    await assert.rejects(fs.stat(result.file))
    console.log(ext + ' passed: scan, probe, preview, timed 1280x720 PNG, last frame and preview, thumbnail, clipboard failure, history, delete.')
  }
} finally {
  desktop.close()
  assert.equal(path.dirname(root), testRoot)
  await fs.rm(root, { force: true, recursive: true })
}

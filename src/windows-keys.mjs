import { choices, chord, openHotkeys } from './hotkey.mjs'
import { readBindings } from './shortcuts.mjs'

const storage = 'hotkey.v1'
const actions = ['region', 'monitor']
const offered = new Set(choices.map(key => chord(key).join(':')))

function plan(keys, prefs) {
  const entries = new Map(), issues = []
  const local = {}
  function add(key) {
    const code = chord(key)
    if (!code) {
      issues.push('Cannot check ' + key + ' on Windows.')
      return
    }
    const id = code.join(':')
    if (!entries.has(id)) entries.set(id, { key, code })
    return entries.get(id)
  }
  for (const action of actions) {
    const label = keys['grab-' + action]
    local[action] = label === 'Unbound' ? [] : label.split(' / ')
    for (const key of local[action]) {
      const entry = add(key)
      if (entry) {
        if (entry.local && entry.local !== action) {
          issues.push(key + ' is assigned to both captures in Orca.')
          entry.conflict = true
        }
        entry.local = action
      }
    }
  }
  for (const action of actions) {
    const key = prefs[action] || local[action][0]
    if (!key) continue
    const entry = add(key)
    if (!entry || entry.conflict || !prefs.enabled) continue
    // Never silently turn a plain typing key, system chord or arbitrary edit into a global hotkey.
    const [flags, vk] = entry.code
    const modifiedLetter = [3, 5, 6].includes(flags) && vk >= 65 && vk <= 90
    if (!offered.has(entry.code.join(':')) && !modifiedLetter) {
      issues.push(key + ' is Orca-only. Choose a Windows ' + action + ' key.')
    } else if ((entry.local && entry.local !== action) || entry.action) {
      issues.push(key + ' is assigned to both captures. Choose different keys.')
      delete entry.action
    } else entry.action = action
  }
  return { entries: [...entries.values()], issues: [...new Set(issues)] }
}

export function hotkeyController(orca, capture, {
  windows = false, defaultOn = false, open = openHotkeys, read = readBindings,
  warm = () => {}, status = () => {}
} = {}) {
  let session, disposed = false, snapshot, queue = Promise.resolve()
  let prefs = { enabled: defaultOn, region: '', monitor: '' }
  let registered = {}, error = '', taken = []
  const state = () => ({ windows, enabled: !!session?.stop, requested: prefs.enabled,
    region: prefs.region, monitor: prefs.monitor, registered, error, taken, choices, ...snapshot })
  function announce() {
    if (disposed) return
    const current = state()
    warm(current.enabled)
    const held = Object.entries(registered).map(([name, key]) => name + ' ' + key).join(', ')
    orca.log?.('Windows shortcuts · ' + (held ? 'registered ' + held : 'none registered') +
      (error ? ' · ' + error : ''))
    status(current)
    orca.panels.post('hotkeyState', current)
  }
  async function release() {
    const previous = session
    session = undefined
    registered = {}
    await previous?.stop?.()
  }
  async function apply(next) {
    await release()
    if (disposed) return
    snapshot = next
    taken = []
    error = ''
    const { entries, issues } = plan(snapshot.keys, snapshot.warning ? { enabled: false } : prefs)
    if (snapshot.warning) issues.push(snapshot.warning)
    if (entries.length) {
      const handle = {}
      session = handle
      const { codes, stop } = await open(entries, action => {
        if (!disposed && session === handle && handle.stop && registered[action]) capture(action)
      }, message => {
        if (disposed || session !== handle) return
        session = undefined
        registered = {}
        error = [error, message].filter(Boolean).join(' ')
        announce()
      })
      if (disposed || session !== handle) return stop?.()
      handle.stop = stop
      entries.forEach(({ key, action }, i) => {
        if (codes[i] === 1409) taken.push(key)
        else if (codes[i]) issues.push('Windows refused ' + key + ' (' + codes[i] + ').')
        else if (action) registered[action] = key
      })
    }
    if (taken.length) issues.unshift('Another program uses ' + taken.join(', ') + '.')
    error = issues.join(' ')
    announce()
  }
  function enqueue(fn) {
    const result = queue.then(async () => {
      if (disposed || !windows) return state()
      try { await fn() }
      catch (failure) {
        await release()
        error = failure.message
        announce()
      }
      return state()
    })
    queue = result.catch(() => {})
    return result
  }
  function refresh(force = false) {
    return enqueue(async () => {
      const next = await read()
      if (force || JSON.stringify(next) !== JSON.stringify(snapshot)) await apply(next)
    })
  }
  return {
    state, refresh,
    restore: () => enqueue(async () => {
      const saved = await orca.storage.get(storage)
      if (saved != null) {
        // Preserve an explicit Off and any custom region key on upgrade.
        const region = saved.region ?? (saved.key === 'Alt+G' && !saved.enabled ? '' : saved.key)
        prefs = { enabled: saved.enabled === true, region: choices.includes(region) ? region : '',
          monitor: choices.includes(saved.monitor) ? saved.monitor : '' }
      }
      await apply(await read())
    }),
    async set(input) {
      if (disposed || !windows || typeof input?.enabled !== 'boolean' ||
          !actions.every(action => input[action] === '' || choices.includes(input[action]))) {
        throw Error('Choose supported Windows shortcuts and on or off.')
      }
      return enqueue(async () => {
        const next = { enabled: input.enabled, region: input.region, monitor: input.monitor }
        await orca.storage.set(storage, next)
        prefs = next
        await apply(await read())
      })
    },
    async dispose() {
      disposed = true
      await release()
    }
  }
}

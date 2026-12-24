import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'

import type { LiveRecord } from '../types'

const RUN = '/w/.atedgi-flow/runs/demo'
const NOW = Date.parse('2026-12-03T03:00:00Z')

const STATE = {
  change: 'demo',
  step: 'qa-run',
  status: 'running',
  pr: 1234,
  qa: { mode: 'until-clean', cap: 5, runner_model: 'sonnet' },
  afk: { on: false, goal: null },
  waiting_on_human: [{ id: 'H1', what: 'Approve AWS login', one_tap: true }],
}

const PLANNER = { review: { round: 2, open: { critical: 0, high: 0, medium: 1 }, clean_at: '2026-12-03T01:30:00Z' } }
const IMPLEMENTER = { busy: true, head_sha: 'abcdef1234', deployed_sha: '1234abcdef' }
const TESTER = { qa: { round: 2, rounds: [{ n: 2, pass: 38, fail: 1, blocked: 1 }], open_bugs: ['003'] } }

const ROLE_PROMPT = `You are the tester in an atedgi-flow run.\nRun directory: ${RUN}\nRead references/tester.md.`

type World = {
  files: Record<string, string>
  /** Modification times the test sets; a file without one reads as written long ago. */
  mtimes: Record<string, number>
  prompts: string[]
  notified: string[]
  toasts: string[]
  sent: { to: string; text: string }[]
  filled: string[]
  opened: number
  aborted: string[]
  store: Map<string, { value: unknown; version: number }>
  get: (key: string) => unknown
}

type Options = {
  id?: string
  turns?: number
  state?: Record<string, unknown>
  store?: Record<string, unknown>
  transcript?: string
  isFillRefused?: boolean
  /** More run folders beside `demo` under /w/.atedgi-flow/runs. */
  otherRuns?: string[]
}

/** A machine holding one run, and the engine calls the mod makes, answered from memory. */
const world = (on: On, options: Options = {}): World => {
  const store = new Map<string, { value: unknown; version: number }>()
  for (const [key, value] of Object.entries(options.store ?? {})) store.set(key, { value, version: 1 })
  const w: World = {
    files: {},
    mtimes: {},
    prompts: [],
    notified: [],
    toasts: [],
    sent: [],
    filled: [],
    opened: 0,
    aborted: [],
    store,
    get: key => store.get(key)?.value,
  }
  w.files[`${RUN}/STATE.json`] = JSON.stringify(options.state ?? STATE)
  w.files[`${RUN}/sessions/planner.json`] = JSON.stringify(PLANNER)
  w.files[`${RUN}/sessions/implementer.json`] = JSON.stringify(IMPLEMENTER)
  w.files[`${RUN}/sessions/tester.json`] = JSON.stringify(TESTER)
  if (options.transcript !== undefined) w.files['/t/transcript.jsonl'] = options.transcript
  const dirs: Record<string, string[]> = {
    [`${RUN}/sessions`]: ['planner.json', 'implementer.json', 'tester.json'],
    '/w/.atedgi-flow/runs': ['demo', ...(options.otherRuns ?? [])],
  }
  for (const name of options.otherRuns ?? []) w.files[`/w/.atedgi-flow/runs/${name}/STATE.json`] = JSON.stringify(STATE)
  w.files['plugin.json'] = JSON.stringify({ name: 'atedgi-flow', version: '0.3.0' })

  // The plugin's store, with versions, kept where the test can read it.
  on('store.get', (_, e) => {
    const held = store.get(e.key)

    return e.isVersioned ? ({ value: held?.value, version: held?.version ?? 0 } as never) : { value: held?.value }
  })
  on('store.set', (_, e) => {
    const held = store.get(e.key)
    if (e.ifVersion !== undefined && (held?.version ?? 0) !== e.ifVersion) {
      return { value: { isSet: false, version: held?.version ?? 0 } }
    }
    const version = (held?.version ?? 0) + 1
    store.set(e.key, { value: JSON.parse(JSON.stringify(e.value)) as unknown, version })

    return { value: e.ifVersion === undefined ? undefined : { isSet: true, version } }
  })
  on('store.delete', (_, e) => {
    store.delete(e.key)

    return { value: undefined }
  })
  on('store.keys', () => ({ value: [...store.keys()] }))
  on('session.id', () => ({ value: options.id ?? 'sess-me' }))
  on('session.cwd', () => ({ value: '/w' }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('session.turns', () => ({ value: options.turns ?? 1 }))
  on('session.info', () => ({ value: { transcriptPath: '/t/transcript.jsonl', scratchpadDir: '/scratch' } as never }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200_000, percent: 42 }, rateLimits: [], cost: { usd: 1.5 } } as never }))
  on('command.register', () => ({ value: { command: 'atedgi-flow' } }))
  on('ui.open', () => {
    w.opened += 1

    return { value: { isPlaced: true } }
  })
  on('ui.notify', (_, e) => {
    w.notified.push(e.text)

    return { value: { isSent: true, channel: 'client' } as const }
  })
  on('ui.toast', (_, e) => {
    w.toasts.push(String((e as { text?: string }).text ?? ''))

    return { value: undefined } as never
  })
  on('prompt.submit', (_, e) => {
    w.prompts.push(e.text)

    return { text: '' } as never
  })
  on('prompt.fill', (_, e) => {
    w.filled.push(e.text)

    return { isFilled: !options.isFillRefused, text: e.text, cursor: 0, ...(options.isFillRefused ? { refusal: 'dialog' } : {}) } as never
  })
  on('session.send', (_, e) => {
    w.sent.push({ to: JSON.stringify(e.to), text: e.text })

    return { isDelivered: true } as never
  })
  on('turn.abort', (_, e) => {
    w.aborted.push(String((e as { turnId?: string }).turnId))

    return { value: undefined } as never
  })
  on('fs.exists', (_, e) => ({ value: e.path in dirs || e.path in w.files }))
  on('fs.list', (_, e) => ({
    value: (dirs[e.path ?? ''] ?? []).map(name => ({ name, kind: name.includes('.') ? ('file' as const) : ('dir' as const), size: 0, mtimeMs: 0, isLink: false })),
  }))
  on('fs.stat', (_, e) =>
    e.path in w.files
      ? ({ value: { kind: 'file', size: 1, mtimeMs: w.mtimes[e.path] ?? (e.path.startsWith(RUN) ? 2 : 1), isLink: false, version: 1 } } as never)
      : { deny: 'ENOENT' },
  )
  // The mod reads its own manifest under its plugin root; the test keeps one copy of it.
  const pathOf = (path: string): string => (path.endsWith('/.claude-plugin/plugin.json') ? 'plugin.json' : path)
  on('fs.read', (_, e) => (pathOf(e.path) in w.files ? { value: w.files[pathOf(e.path)] ?? '' } : { deny: 'ENOENT' }))
  on('fs.write', (_, e) => {
    w.files[e.path] = e.text

    return { value: undefined }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }) as never)
  on('turn.complete', () => ({ text: '' }) as never)
  on('skill.prompt', (_, e) => ({ text: e.text }))
  on('session.state', (_, e) => ({ status: e.status }) as never)
  on('tool.check', () => ({ decision: 'allow' }))
  on('classic.PermissionRequest', () => ({}) as never)

  return w
}

const BAND = {
  plugin: 'atedgi-flow',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 3, bodyColumns: 140, scroll: { offset: 0, bodyRows: 3 }, view: {} },
} as const
const PANE = {
  plugin: 'atedgi-flow',
  component: 'Pane',
  requestId: 'atedgi-flow',
  props: { title: 'atedgi-flow', isFocused: true, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const start = async ($: Engine): Promise<void> => {
  await $.session.start({ cwd: '/w', surface: 'desktop', isInteractive: true })
}

const liveOf = (w: World, id = 'sess-me'): LiveRecord | undefined => w.get(`live:${id}`) as LiveRecord | undefined

const otherLive = (role: LiveRecord['role'], over: Partial<LiveRecord> = {}): LiveRecord => ({
  sessionId: `sess-${role}`,
  run: RUN,
  role,
  model: 'claude-sonnet-5-5',
  status: 'busy',
  waitingFor: null,
  tool: 'Bash',
  preview: 'make test',
  turnOpenAt: NOW - 60_000,
  turnEndAt: null,
  lastEventAt: NOW - 10_000,
  waitingSince: null,
  turns: 4,
  usd: 2.25,
  contextPct: 30,
  lastSent: null,
  lastReceived: null,
  recentTools: ['Bash'],
  samples: [],
  isEnded: false,
  updatedAt: NOW - 5_000,
  ...over,
})

test('a worker joins on its first prompt, writes its live state and draws the band', async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on)
  await start($)
  await $.turn.start({ text: ROLE_PROMPT, turnId: 't1' })

  const mine = liveOf(w)
  expect(mine?.role).toBe('tester')
  expect(mine?.run).toBe(RUN)
  expect(mine?.turnOpenAt).toBe(NOW)
  expect(w.opened).toBe(1)

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /atedgi-flow demo/ }))?.text).toContain('atedgi-flow demo')
  expect(await ui.find({ type: 'Text', text: /QA 2\/5/ })).toBeDefined()
  expect(await ui.find({ type: 'Button', text: /1 waiting on you/ })).toBeDefined()
  await ui.unmount()
})

test('a later message quoting the role sentence does not join', async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on, { turns: 3 })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>engine</Text>
  })
  await start($)
  await $.turn.start({ text: ROLE_PROMPT, turnId: 't3' })

  expect([...w.store.keys()]).toEqual([])
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Text' }))?.text).toBe('engine')
  await ui.unmount()
})

test('a session outside any run writes, guards and draws nothing', async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on)
  await start($)
  await $.turn.start({ text: 'Fix the login bug', turnId: 't1' })
  const verdict = await $.tool.check({ tool: 'Edit', input: { file_path: '/w/src/app.ts' } } as never)

  expect(verdict.decision).toBe('allow')
  expect([...w.store.keys()]).toEqual([])
  expect(w.opened).toBe(0)
  expect(w.files[`${RUN}/live.json`]).toBe(undefined)
})

test('a resumed worker rejoins from its own transcript', async ($, on) => {
  mock.clock(on, { now: NOW })
  const transcript = [
    JSON.stringify({ type: 'user', message: { role: 'user', content: ROLE_PROMPT } }),
    JSON.stringify({ type: 'user', message: { role: 'user', content: 'You are the planner in an atedgi-flow run' } }),
    '{"type":"assistant", "cut',
  ].join('\n')
  const w = world(on, { id: 'sess-new', transcript })
  await start($)

  expect((liveOf(w, 'sess-new'))?.role).toBe('tester')
})

test('the orchestrator joins on the skill, binds to the STATE.json it writes, and is guarded', async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on)
  on('tool.call', () => ({ result: {} }) as never)
  await start($)
  await $.skill.prompt({ skill: 'atedgi-flow:run', text: 'skill body' } as never)
  expect(((w.get('member:sess-me')) as { role: string }).role).toBe('orchestrator')

  await $.tool.call({ tool: 'Write', file_path: `${RUN}/STATE.json`, content: '{}' } as never)
  expect(((w.get('member:sess-me')) as { run: string }).run).toBe(RUN)
  expect(w.get(`orchestrator:${RUN}`)).toBe('sess-me')

  const edit = await $.tool.check({ tool: 'Edit', input: { file_path: '/w/src/app.ts' } } as never)
  expect(edit.decision).toBe('ask')
  expect(edit.reason).toContain('implementer')
  expect((await $.tool.check({ tool: 'Write', input: { file_path: `${RUN}/handoff/x.md` } } as never)).decision).toBe('allow')
  expect((await $.tool.check({ tool: 'Write', input: { file_path: '/scratch/notes.md' } } as never)).decision).toBe('allow')
  expect((await $.tool.check({ tool: 'Bash', input: { command: 'cd /w && FOO=1 git -C /w commit -m x' } } as never)).decision).toBe('ask')
  expect((await $.tool.check({ tool: 'Bash', input: { command: 'git fetch origin && git log -1' } } as never)).decision).toBe('allow')
  expect((await $.tool.check({ tool: 'Bash', input: { command: 'git worktree add -b feat-x ../x' } } as never)).decision).toBe('allow')
})

test('the guard denies instead of asking while the engineer is away', async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on, { state: { ...STATE, afk: { on: true, goal: 'qa' } } })
  await start($)
  await $.command.run({ command: 'atedgi-flow', args: `use ${RUN}` } as never)

  const push = await $.tool.check({ tool: 'Bash', input: { command: 'git push --force' } } as never)
  expect(push.decision).toBe('deny')
})

test('a second orchestrator of a live run only views it', async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on, { store: { [`orchestrator:${RUN}`]: 'sess-orchestrator', 'live:sess-orchestrator': otherLive('orchestrator') } })
  await start($)
  const out = await $.command.run({ command: 'atedgi-flow', args: `use ${RUN}` } as never)

  expect(out.text).toContain('as a viewer')
  expect(liveOf(w)).toBe(undefined)
  expect((await $.tool.check({ tool: 'Edit', input: { file_path: '/w/src/app.ts' } } as never)).decision).toBe('allow')
})

test('during AFK a permission prompt is denied, queued, and handed to the orchestrator', async ($, on) => {
  mock.clock(on, { now: NOW })
  const afk = { ...STATE, afk: { on: true, goal: 'qa' } }
  const w = world(on, { state: afk })
  await start($)
  await $.turn.start({ text: ROLE_PROMPT, turnId: 't1' })

  const answer = await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: { command: 'kubectl delete pod x' } })
  expect(answer.decision?.behavior).toBe('deny')
  expect((answer.decision as { message?: string } | undefined)?.message).toContain('queued as Q1')
  const item = (w.get(`queue:${RUN}:Q1`)) as { command: string; handedAt: number | null }
  expect(item.command).toBe('kubectl delete pod x')
  expect(item.handedAt).toBe(null)
  expect(w.prompts).toEqual([])
})

test('outside AFK a permission prompt is left to the engineer', async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on)
  await start($)
  await $.turn.start({ text: ROLE_PROMPT, turnId: 't1' })
  const answer = await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: { command: 'kubectl delete pod x' } })

  expect(answer.decision).toBe(undefined)
  expect(w.get(`queue:${RUN}:Q1`)).toBe(undefined)
})

test('the orchestrator hands queued items, mirrors live.json and wakes on a gone member', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const queued = { id: 'Q1', run: RUN, role: 'tester', sessionId: 'sess-tester', tool: 'Bash', command: 'kubectl delete pod x', at: NOW, handedAt: null }
  const w = world(on, {
    state: { ...STATE, afk: { on: true, goal: 'qa' } },
    store: {
      [`queue:${RUN}:Q1`]: queued,
      'live:sess-implementer': otherLive('implementer', { updatedAt: NOW - 4 * 60_000 }),
      'live:sess-tester': otherLive('tester'),
    },
  })
  await start($)
  await $.command.run({ command: 'atedgi-flow', args: `use ${RUN}` } as never)
  await clock.advance(10_000)

  expect(w.prompts.some(p => p.startsWith('[atedgi-flow mod] queue:') && p.includes('Q1 (tester)'))).toBe(true)
  expect(((w.get(`queue:${RUN}:Q1`)) as { handedAt: number }).handedAt).toBe(NOW + 10_000)
  const mirrored = JSON.parse(w.files[`${RUN}/live.json`] ?? '{}') as { sessions: { role: string; state: string }[] }
  expect(mirrored.sessions.find(s => s.role === 'implementer')?.state).toBe('gone')
  expect(mirrored.sessions.find(s => s.role === 'tester')?.state).toBe('working')
  const wakes = w.prompts.filter(p => p.startsWith('[atedgi-flow mod] watchdog: the implementer is gone'))
  expect(wakes.length).toBe(1)

  await clock.advance(10_000)
  expect(w.prompts.filter(p => p.startsWith('[atedgi-flow mod] watchdog: the implementer')).length).toBe(1)
})

test('live state follows the harness: thinking, working, waiting on you, idle', async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on)
  on('tool.call', async () => {
    const mine = liveOf(w)
    expect(mine?.tool ?? null).toBe(null)

    return { result: {} } as never
  })
  await start($)
  await $.turn.start({ text: ROLE_PROMPT, turnId: 't1' })
  expect((liveOf(w))?.turnOpenAt).toBe(NOW)

  await $.session.state({ status: 'waiting', waitingFor: 'permission prompt' })
  const waiting = liveOf(w)
  expect(waiting?.status).toBe('waiting')
  expect(waiting?.waitingSince).toBe(NOW)

  await $.session.state({ status: 'busy' })
  await $.turn.complete({ answer: '', durationMs: 0, isAborted: false, turnId: 't1', reason: 'answer' } as never)
  const done = liveOf(w)
  expect(done?.turnOpenAt).toBe(null)
  expect(done?.waitingSince).toBe(null)
  expect(done?.usd).toBe(1.5)
  expect(done?.contextPct).toBe(42)
})

test('the pane shows a card per session, switches tabs and steers another session', async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on, { store: { 'live:sess-implementer': otherLive('implementer') } })
  await start($)
  await $.turn.start({ text: ROLE_PROMPT, turnId: 't1' })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: 'Implementer' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /env behind/ })).toBeDefined()
  await ui.press({ key: 'implementer-status' })
  expect(w.sent[0]?.to).toContain('sess-implementer')
  expect(w.sent[0]?.text).toContain('[atedgi-flow mod] control: status')

  await ui.press({ key: 'tab-timeline' })
  expect(await ui.find({ type: 'Text', text: /turn started/ })).toBeDefined()
  await ui.unmount()

  const terminal = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await terminal.find({ type: 'Button', key: 'tab-overview' })).toBeDefined()
  await terminal.unmount()
})

test("answer buttons fill the orchestrator's prompt box and fall back to copyable text", async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on, { isFillRefused: true })
  await start($)
  await $.command.run({ command: 'atedgi-flow', args: `use ${RUN}` } as never)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'ans-H1' })
  expect(w.filled).toEqual(['H1: '])
  expect(await ui.find({ type: 'Text', text: /Copy this into it/ })).toBeDefined()
  await ui.unmount()
})

test('/atedgi-flow explains itself outside a run and opens the dashboard inside one', async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on)
  await start($)
  await $.command.run({ command: 'atedgi-flow', args: 'off' } as never)
  delete w.files[`${RUN}/STATE.json`]
  const outside = await $.command.run({ command: 'atedgi-flow', args: '' } as never)
  expect(outside.text?.startsWith('This session is not part of')).toBe(true)
  expect(w.opened).toBe(0)
  w.files[`${RUN}/STATE.json`] = JSON.stringify(STATE)

  await $.command.run({ command: 'atedgi-flow', args: `use ${RUN}` } as never)
  const inside = await $.command.run({ command: 'atedgi-flow', args: 'status' } as never)
  expect(inside.text).toContain('atedgi-flow demo · qa-run (running)')
  expect(inside.text).toContain('H1 Approve AWS login')
})

test('/atedgi-flow show in a session that never joined follows the one run under its folder', async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on)
  await start($)
  expect(w.get('member:sess-me')).toBe(undefined)
  const shown = await $.command.run({ command: 'atedgi-flow', args: 'show' } as never)
  expect(shown.text).toContain('atedgi-flow demo · qa-run (running)')
  expect(w.get('member:sess-me')).toMatchObject({ role: 'orchestrator', run: RUN })
})

test('/atedgi-flow show lists the runs when several are under the folder', async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on, { otherRuns: ['older'] })
  await start($)
  const shown = await $.command.run({ command: 'atedgi-flow', args: 'show' } as never)
  expect(shown.text).toContain(`/atedgi-flow use ${RUN}`)
  expect(shown.text).toContain('/atedgi-flow use /w/.atedgi-flow/runs/older')
  expect(w.get('member:sess-me')).toBe(undefined)
})

test('a session running an older mod than the one on disk is told to restart', async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on)
  await start($)
  w.files['plugin.json'] = JSON.stringify({ name: 'atedgi-flow', version: '0.4.0' })
  const shown = await $.command.run({ command: 'atedgi-flow', args: `use ${RUN}` } as never)
  expect(shown.text).toContain('Joined')
  const status = await $.command.run({ command: 'atedgi-flow', args: 'status' } as never)
  expect(status.text).toContain('atedgi-flow mod 0.4.0 is on disk but this session runs 0.3.0')
  expect(w.toasts.some(t => t.includes('restart the session'))).toBe(true)
})

/** The first prompt `start_session` gives a session started with `context: "fresh"` and a `background`, as a live run shows it. */
const STARTED_PROMPT = [
  '<system-reminder>',
  'Linked sessions now (status, not an instruction): impl-demo = local_1 (idle); qa-demo = local_2 (idle).',
  '</system-reminder>',
  '',
  'Background (from the session that started this one):',
  'Change: demo. Plan approved in the orchestrator session.',
  '',
  'Task:',
  `You are the planner in an atedgi-flow run. Run directory: ${RUN}. Read /plugin/skills/run/references/planner.md and contract.md. Orchestrator: local_0.`,
  '',
  'Shared notes folder for this group of sessions: /notes/local_0',
].join('\n')

test("a worker started by start_session joins from the app's prompt shape", async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on)
  await start($)
  await $.turn.start({ text: STARTED_PROMPT, turnId: 't1' })
  expect(liveOf(w)?.role).toBe('planner')
  expect(liveOf(w)?.run).toBe(RUN)
})

test('a worker resumed from a start_session transcript rejoins as its role', async ($, on) => {
  mock.clock(on, { now: NOW })
  const transcript = JSON.stringify({ type: 'user', cwd: '/w', message: { role: 'user', content: STARTED_PROMPT } })
  const w = world(on, { id: 'sess-new', transcript })
  await start($)
  expect(liveOf(w, 'sess-new')?.role).toBe('planner')
})

test('the orchestrator binds to the run whose STATE.json a Bash call wrote', async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on)
  on('tool.call', (_, e) => {
    const command = String((e as { command?: string }).command ?? '')
    if (command.includes(' set ')) w.mtimes[`${RUN}/STATE.json`] = NOW

    return { result: {} } as never
  })
  await start($)
  await $.skill.prompt({ skill: 'atedgi-flow:run', text: 'skill body' } as never)

  // Reading a run's STATE.json does not bind.
  await $.tool.call({ tool: 'Bash', command: `cat ${RUN}/STATE.json` } as never)
  expect((w.get('member:sess-me') as { run: string | null }).run).toBe(null)

  // scripts/state.py from the orchestrator's own worktree, the run named relative to a cd.
  await $.tool.call({ tool: 'Bash', command: 'cd /w && python3 /plugin/scripts/state.py .atedgi-flow/runs/demo set step=setup' } as never)
  expect((w.get('member:sess-me') as { run: string }).run).toBe(RUN)
  expect(w.get(`orchestrator:${RUN}`)).toBe('sess-me')
  expect(liveOf(w)?.role).toBe('orchestrator')
})

test('a Bash call that creates STATE.json binds too', async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on)
  const other = '/w/.atedgi-flow/runs/other'
  on('tool.call', () => {
    w.files[`${other}/STATE.json`] = '{}'

    return { result: {} } as never
  })
  await start($)
  await $.skill.prompt({ skill: 'atedgi-flow:run', text: 'skill body' } as never)
  await $.tool.call({ tool: 'Bash', command: `mkdir -p ${other} && echo '{}' > ${other}/STATE.json.tmp && mv ${other}/STATE.json.tmp ${other}/STATE.json` } as never)
  expect((w.get('member:sess-me') as { run: string }).run).toBe(other)
})

test('a resumed orchestrator rejoins the run it wrote from Bash', async ($, on) => {
  mock.clock(on, { now: NOW })
  const transcript = [
    JSON.stringify({ type: 'user', cwd: '/elsewhere', message: { content: '<command-name>/atedgi-flow:run</command-name>' } }),
    JSON.stringify({
      type: 'assistant',
      cwd: '/elsewhere',
      message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: `python3 scripts/state.py ${RUN} set mod=true` } }] },
    }),
  ].join('\n')
  const w = world(on, { id: 'sess-new', transcript })
  await start($)
  expect(w.get('member:sess-new')).toMatchObject({ role: 'orchestrator', run: RUN })
})

test('/atedgi-flow use <dir> <role> joins a worker as its role, also beside a live orchestrator', async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on, { store: { [`orchestrator:${RUN}`]: 'sess-orchestrator', 'live:sess-orchestrator': otherLive('orchestrator') } })
  await start($)
  const out = await $.command.run({ command: 'atedgi-flow', args: `use ${RUN} implementer` } as never)
  expect(out.text).toBe(`Joined ${RUN} as its implementer.`)
  expect(liveOf(w)?.role).toBe('implementer')
  expect((await $.tool.check({ tool: 'Edit', input: { file_path: '/w/src/app.ts' } } as never)).decision).toBe('allow')
})

test('a worker that missed its first-prompt join rejoins as its role with /atedgi-flow use or /atedgi-flow', async ($, on) => {
  mock.clock(on, { now: NOW })
  const transcript = JSON.stringify({ type: 'user', cwd: '/w', message: { content: STARTED_PROMPT } })
  const w = world(on, { transcript })
  const state = w.files[`${RUN}/STATE.json`] ?? ''
  delete w.files[`${RUN}/STATE.json`]
  await start($)
  // STATE.json did not exist yet when its first prompt arrived.
  await $.turn.start({ text: STARTED_PROMPT, turnId: 't1' })
  expect(w.get('member:sess-me')).toBe(undefined)

  w.files[`${RUN}/STATE.json`] = state
  const shown = await $.command.run({ command: 'atedgi-flow', args: '' } as never)
  expect(shown.text).toContain('atedgi-flow demo')
  expect(liveOf(w)?.role).toBe('planner')

  await $.command.run({ command: 'atedgi-flow', args: 'off' } as never)
  const used = await $.command.run({ command: 'atedgi-flow', args: `use ${RUN}` } as never)
  expect(used.text).toBe(`Joined ${RUN} as its planner.`)
})

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { Board, HistoryRow, LiveRecord, Member, QueueItem, Role, Snapshot, Tab } from '../types'
import { ROUTE_FIRST_REMINDER, guardVerdict } from './guards'
import {
  STATE_LOOK,
  asObject,
  asString,
  byRole,
  deriveState,
  isRole,
  membershipFromTranscript,
  money,
  parseRolePrompt,
  parseState,
  previewOf,
  runOfStatePath,
  runsNamedIn,
} from './model'
import { drawBand, drawPane } from './ui'
import type { Actions } from './ui'

// atedgi-flow: the live dashboard of an atedgi-flow run (docs/dashboard.md).
//
// Only members draw, write, guard or notify anything; every hook of a session
// that is not a member passes straight through, also when it throws. A session
// becomes a member when its first prompt is the skill's worker sentence, when
// it invokes the skill (the orchestrator, bound to the run whose STATE.json it
// writes by any tool), or on `/atedgi-flow use <run dir> [role]`.
// Members keep their live state in the shared store (`live:<sessionId>`), read
// each other's every few seconds, and so draw the same band and pane. The
// orchestrator's mod also mirrors it to `<run>/live.json` for the agents.

type $ = EngineInterface

const PANE = 'atedgi-flow'
const FLUSH_MS = 5_000
const HEARTBEAT_MS = 15_000
const POLL_MS = 10_000
const AFK_FALLBACK_MS = 2 * 60_000
const WATCH_WAITING_MS = 10 * 60_000
const ORCHESTRATOR_GONE_MS = 10 * 60_000
const PRUNE_MS = 30 * 24 * 60 * 60_000
const LIVE_MAX_AGE_MS = 7 * 24 * 60 * 60_000
const TRANSCRIPT_HEAD = 1024 * 1024
const TAG = '[atedgi-flow mod]'

const member = atom({ plugin: 'atedgi-flow', key: 'member' } as const, null, { shape: 'member-1' })
const board = atom({ plugin: 'atedgi-flow', key: 'board' } as const, null, { shape: 'board-1' })
const tab = atom({ plugin: 'atedgi-flow', key: 'tab' } as const, 'overview', { shape: 'tab-1' })
const fillFallback = atom({ plugin: 'atedgi-flow', key: 'fillFallback' } as const, null, { shape: 'fill-1' })
const woken = atom({ plugin: 'atedgi-flow', key: 'woken' } as const, {}, { shape: 'woken-2' })

const HELP = [
  '/atedgi-flow [status]   show the run status and open the dashboard',
  '/atedgi-flow use <dir> [role]  join the run in <dir>: as <role> (planner, implementer, tester, orchestrator),',
  '                        else as the role this session was started with, else as its orchestrator',
  '/atedgi-flow history    compare finished runs',
  '/atedgi-flow off        leave the run in this session',
].join('\n')

const NO_RUN =
  'This session is not part of an atedgi-flow run, and no run was found under this folder\'s .atedgi-flow/runs/. ' +
  'Sessions the skill starts join on their own; an orchestrator joins when it runs the skill, or with /atedgi-flow use <run dir> [role].'

// ---------- this session's own state (module memory, rebuilt on reload) ----------

let self = ''
let me: Member | null = null
/** Whether this session's membership was already decided from its first prompt. */
let isDecided = false
/** A member's identity carried across `/clear` into the next conversation of this process. */
let carried: Member | null = null
let writable: string[] = []
/** The manifest version this module was loaded with, read once when the session starts. */
let loadedVersion: string | null = null

const live = {
  model: '',
  status: 'idle' as LiveRecord['status'],
  waitingFor: null as string | null,
  waitingSince: null as number | null,
  tool: null as string | null,
  preview: null as string | null,
  mainTurnId: null as string | null,
  turnOpenAt: null as number | null,
  turnEndAt: null as number | null,
  lastEventAt: 0,
  turns: 0,
  usd: 0,
  contextPct: 0,
  lastSent: null as string | null,
  lastReceived: null as string | null,
  recentTools: [] as string[],
  samples: [] as LiveRecord['samples'],
  isEnded: false,
  isDirty: false,
  lastFlushAt: 0,
  fallbackFor: null as number | null,
}

let flushTimer: Timer | undefined
let pollTimer: Timer | undefined

const isWriter = (): boolean => me !== null && !me.isViewer
const isOrchestrator = (): boolean => me?.role === 'orchestrator' && !me.isViewer
const memberKey = (id: string): string => `member:${id}`
const liveKey = (id: string): string => `live:${id}`
const queuePrefix = (run: string): string => `queue:${run}:`

/** Store writes reject while another session holds the lock: drop it, the next one lands. */
const quietly = async <T,>(work: () => Promise<T>): Promise<T | undefined> => {
  try {
    return await work()
  } catch {
    return undefined
  }
}

const afkIsOn = async ($: $): Promise<boolean> => (await read($, board))?.snapshot?.afk.isOn === true

// ---------- joining and leaving ----------

const isLiveGone = async ($: $, id: string, now: number): Promise<boolean> => {
  const one = (await quietly(() => $.store.get(liveKey(id)))) as LiveRecord | undefined
  if (!one) return true

  return deriveState(one, now) === 'gone'
}

/** Takes the run's single orchestrator claim; false when a live session already holds it. */
const claimOrchestrator = async ($: $, run: string): Promise<boolean> => {
  const key = `orchestrator:${run}`
  const held = await quietly(() => $.store.get(key, { isVersioned: true }))
  if (!held) return true
  if (held.value === self) return true
  if (held.version !== 0 && typeof held.value === 'string' && !(await isLiveGone($, held.value, await $.clock.now()))) {
    return false
  }
  const claim = await quietly(() => $.store.set(key, self, { ifVersion: held.version }))

  return claim?.isSet !== false
}

const diskVersion = async ($: $): Promise<string | null> => {
  const text = await quietly(() => $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`))
  if (typeof text !== 'string') return null
  try {
    return asString(asObject(JSON.parse(text)).version)
  } catch {
    return null
  }
}

/**
 * A session keeps the mod it started with. When the folder it loads from
 * has a newer one, say so once: the run's state is drawn by old code until
 * the session restarts.
 */
const checkVersion = async ($: $): Promise<string | null> => {
  const onDisk = await diskVersion($)
  if (loadedVersion === null || onDisk === null || onDisk === loadedVersion) return null
  const text = `atedgi-flow mod ${onDisk} is on disk but this session runs ${loadedVersion}: restart the session to load it`
  $.ui.toast(text, { key: 'atedgi-flow-stale', place: 'bar' })

  return text
}

/** Run folders under this session's folder, newest first: `<cwd>/.atedgi-flow/runs/<name>/STATE.json`. */
const runsUnderCwd = async ($: $): Promise<string[]> => {
  const root = `${await $.session.cwd()}/.atedgi-flow/runs`
  const entries = (await quietly(() => $.fs.list(root))) ?? []
  const found: { dir: string; at: number }[] = []
  for (const entry of entries) {
    if (entry.kind !== 'dir') continue
    const dir = `${root}/${entry.name}`
    const stat = await quietly(() => $.fs.stat(`${dir}/STATE.json`))
    if (stat?.kind === 'file') found.push({ dir, at: stat.mtimeMs })
  }

  return found.sort((a, b) => b.at - a.at).map(f => f.dir)
}

const openPane = async ($: $): Promise<void> => {
  if ((await quietly(() => $.store.get(`closed:${self}`))) === true) return
  const opened = await quietly(() => $.ui.open({ id: PANE, title: 'atedgi-flow' }))
  // Unasked, a narrow terminal keeps the pane undrawn: say how to open it. A
  // session with no surface yet is seated when one attaches; nothing to say.
  if (opened && !opened.isPlaced && /column/i.test(opened.reason)) {
    $.ui.toast('atedgi-flow dashboard ready: /atedgi-flow to open it', { key: 'atedgi-flow-open', place: 'bar' })
  }
}

const startTimers = ($: $): void => {
  flushTimer?.cancel()
  pollTimer?.cancel()
  flushTimer = $.clock.every(FLUSH_MS, () => void onFlushTick($))
  pollTimer = $.clock.every(POLL_MS, () => void poll($, true))
}

const stopTimers = (): void => {
  flushTimer?.cancel()
  pollTimer?.cancel()
  flushTimer = undefined
  pollTimer = undefined
}

const join = async ($: $, next: { role: Role; run: string | null; joinedAt?: number }): Promise<void> => {
  const isViewer = next.role === 'orchestrator' && next.run !== null ? !(await claimOrchestrator($, next.run)) : false
  const value: Member = { run: next.run, role: next.role, isViewer, joinedAt: next.joinedAt ?? (await $.clock.now()) }
  me = value
  isDecided = true
  await update($, member, () => value)
  await quietly(() => $.store.set(memberKey(self), value))
  const info = await quietly(() => $.session.info())
  writable = [info?.scratchpadDir].filter((d): d is string => typeof d === 'string')
  live.model = (await quietly(() => $.session.model())) ?? ''
  live.isEnded = false
  live.isDirty = true
  startTimers($)
  await flush($)
  await poll($)
  await openPane($)
  if (isOrchestrator()) void prune($)
}

const leave = async ($: $): Promise<void> => {
  stopTimers()
  if (me && !me.isViewer) await quietly(() => $.store.delete(liveKey(self)))
  await quietly(() => $.store.delete(memberKey(self)))
  me = null
  await update($, member, () => null)
  await update($, board, () => null)
}

const isRunDir = async ($: $, dir: string | null): Promise<boolean> =>
  dir !== null && (await quietly(() => $.fs.exists(`${dir}/STATE.json`))) === true

/** Rejoins from this session's stored membership or, under a new id, from its own transcript. */
const recall = async ($: $): Promise<void> => {
  const stored = asObject(await quietly(() => $.store.get(memberKey(self))))
  const role = asString(stored.role) as Role | null
  if (role) {
    const run = asString(stored.run)
    if (run === null || (await isRunDir($, run))) {
      await join($, { role, run, joinedAt: typeof stored.joinedAt === 'number' ? stored.joinedAt : undefined })
    }

    return
  }
  if (carried) {
    const from = carried
    carried = null
    await join($, { role: from.role, run: from.run, joinedAt: from.joinedAt })

    return
  }
  const found = await fromTranscript($)
  if (!found) return
  const hasRun = await isRunDir($, found.run)
  if (found.role !== 'orchestrator' && !hasRun) return
  await join($, { role: found.role, run: hasRun ? found.run : null })
}

/** What this session's own transcript says it is (model.ts#membershipFromTranscript). */
const fromTranscript = async ($: $): Promise<{ role: Role; run: string | null } | null> => {
  const info = await quietly(() => $.session.info())
  const path = info?.transcriptPath
  if (!path || !(await quietly(() => $.fs.exists(path)))) return null
  const head = await quietly(() => $.fs.read(path, { offset: 0, length: TRANSCRIPT_HEAD }))

  return typeof head === 'string' ? membershipFromTranscript(head) : null
}

/**
 * The role to join `run` as when the person names none: the worker role this
 * session was started with for that run, else its orchestrator. A worker that
 * missed its first-prompt join (an older mod, a run directory written later)
 * so rejoins as itself, not as a viewer.
 */
const roleFor = async ($: $, run: string): Promise<Role> => {
  const found = await fromTranscript($)

  return found && found.role !== 'orchestrator' && found.run === run ? found.role : 'orchestrator'
}

/** STATE.json's identity on disk, to tell whether a tool call wrote it. */
const stateStamp = async ($: $, run: string): Promise<string | null> => {
  const stat = await quietly(() => $.fs.stat(`${run}/STATE.json`))

  return stat?.kind === 'file' ? `${stat.mtimeMs}:${stat.size}` : null
}

/**
 * An orchestrator that just wrote a run's STATE.json binds to that run, by
 * whichever tool: Write or Edit, or a shell command (`scripts/state.py`, a
 * redirect) that names the run and changed its STATE.json. The desktop app's
 * worktree guard refuses Write and Edit into another worktree, so Step 0
 * often writes it from Bash.
 */
const bindRun = async ($: $, run: string): Promise<void> => {
  if (!me || me.role !== 'orchestrator' || me.run === run) return
  await join($, { role: 'orchestrator', run, joinedAt: me.joinedAt })
}

// ---------- live state ----------

const record = (now: number): LiveRecord | null => {
  if (!me?.run || me.isViewer) return null

  return {
    sessionId: self,
    run: me.run,
    role: me.role,
    model: live.model,
    status: live.status,
    waitingFor: live.waitingFor,
    tool: live.tool,
    preview: live.preview,
    turnOpenAt: live.turnOpenAt,
    turnEndAt: live.turnEndAt,
    lastEventAt: live.lastEventAt,
    waitingSince: live.waitingSince,
    turns: live.turns,
    usd: live.usd,
    contextPct: live.contextPct,
    lastSent: live.lastSent,
    lastReceived: live.lastReceived,
    recentTools: [...live.recentTools],
    samples: [...live.samples],
    isEnded: live.isEnded,
    updatedAt: now,
  }
}

const sampleUsage = async ($: $, now: number): Promise<void> => {
  const usage = await quietly(() => $.session.usage())
  if (!usage) return
  live.usd = usage.cost?.usd ?? live.usd
  live.contextPct = usage.context.percent ?? live.contextPct
  const last = live.samples[live.samples.length - 1]
  if (!last || now - last.at >= 60_000) {
    live.samples = [...live.samples, { at: now, usd: live.usd, contextPct: live.contextPct }].slice(-30)
  }
}

const flush = async ($: $): Promise<void> => {
  const now = await $.clock.now()
  await sampleUsage($, now)
  const one = record(now)
  if (!one) return
  const written = await quietly(() => $.store.set(liveKey(self), one))
  if (written !== undefined) {
    live.isDirty = false
    live.lastFlushAt = now
  }
}

const touch = async ($: $): Promise<number> => {
  const now = await $.clock.now()
  live.lastEventAt = now
  live.isDirty = true

  return now
}

const onFlushTick = async ($: $): Promise<void> => {
  if (!isWriter()) return
  const now = await $.clock.now()
  if (live.turnOpenAt !== null && now - live.lastFlushAt >= HEARTBEAT_MS) live.isDirty = true
  if (live.isDirty) await flush($)
  await afkFallback($, now)
}

// ---------- AFK: no silent hangs ----------

/** Allocates the run's next queue id (`Q<n>`), unique across every session of the run. */
const nextQueueId = async ($: $, run: string): Promise<string> => {
  const key = `queue-seq:${run}`
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const held = await quietly(() => $.store.get(key, { isVersioned: true }))
    if (!held) continue
    const n = (typeof held.value === 'number' ? held.value : 0) + 1
    const set = await quietly(() => $.store.set(key, n, { ifVersion: held.version }))
    if (set?.isSet) return `Q${n}`
  }

  return `Q${(await $.clock.now()).toString(36)}`
}

const enqueue = async ($: $, tool: string, command: string): Promise<QueueItem | null> => {
  const run = me?.run
  if (!me || !run || me.isViewer) return null
  const item: QueueItem = {
    id: await nextQueueId($, run),
    run,
    role: me.role,
    sessionId: self,
    tool,
    command,
    at: await $.clock.now(),
    handedAt: null,
  }
  await quietly(() => $.store.set(`${queuePrefix(run)}${item.id}`, item))

  return item
}

const queuedMessage = (item: QueueItem): string =>
  `${TAG} queued as ${item.id}: ${item.tool} ${item.command}. The engineer is away, so nobody can answer this permission prompt now. ` +
  'Do not retry it; continue with work that does not depend on it. The orchestrator tracks it in NEEDS_HUMAN.md.'

/**
 * Fallback for a permission prompt the PermissionRequest hook did not answer:
 * after two minutes on it during AFK, queue it, end the stuck turn and say so.
 */
const afkFallback = async ($: $, now: number): Promise<void> => {
  if (live.status !== 'waiting' || live.waitingFor !== 'permission prompt' || live.waitingSince === null) return
  if (live.fallbackFor === live.waitingSince || now - live.waitingSince < AFK_FALLBACK_MS || !(await afkIsOn($))) return
  live.fallbackFor = live.waitingSince
  const item = await enqueue($, live.tool ?? 'tool', live.preview ?? '(command not known)')
  if (!item) return
  const turnId = live.mainTurnId
  if (turnId) await quietly(() => $.turn.abort({ turnId }))
  void $.prompt.submit({ text: queuedMessage(item) })
}

// ---------- the poll: read the run, everyone's live state, the queue ----------

const readRoles = async ($: $, dir: string): Promise<Record<string, string>> => {
  const sessions = `${dir}/sessions`
  if (!(await quietly(() => $.fs.exists(sessions)))) return {}
  const roles: Record<string, string> = {}
  for (const entry of (await quietly(() => $.fs.list(sessions))) ?? []) {
    if (entry.kind !== 'file' || !entry.name.endsWith('.json')) continue
    roles[entry.name.replace(/\.json$/, '')] = (await quietly(() => $.fs.read(`${sessions}/${entry.name}`))) ?? ''
  }

  return roles
}

const readStore = async ($: $, run: string, now: number): Promise<{ live: LiveRecord[]; queue: QueueItem[] }> => {
  const keys = (await quietly(() => $.store.keys())) ?? []
  const lives: LiveRecord[] = []
  const queue: QueueItem[] = []
  for (const key of keys) {
    if (key.startsWith('live:')) {
      const one = (await quietly(() => $.store.get(key))) as LiveRecord | undefined
      if (one && one.run === run && now - one.updatedAt < LIVE_MAX_AGE_MS) lives.push(one)
    } else if (key.startsWith(queuePrefix(run))) {
      const one = (await quietly(() => $.store.get(key))) as QueueItem | undefined
      if (one) queue.push(one)
    }
  }

  return { live: lives, queue: queue.sort((a, b) => a.at - b.at) }
}

const poll = async ($: $, isTimer = false): Promise<void> => {
  const run = me?.run
  if (!run) return
  const now = await $.clock.now()
  const previous = await read($, board)
  let snapshot: Snapshot | null = previous?.run === run ? previous.snapshot : null
  try {
    snapshot = parseState(await $.fs.read(`${run}/STATE.json`), await readRoles($, run), now)
  } catch (error) {
    if (snapshot) snapshot = { ...snapshot, readAt: now, error: `STATE.json unreadable: ${String(error).slice(0, 120)}` }
  }
  const store = await readStore($, run, now)
  const next: Board = { run, snapshot, live: store.live, queue: store.queue.filter(q => q.handedAt === null), readAt: now }
  await update($, board, () => next)

  if (!isTimer) return
  await checkVersion($)
  if (isOrchestrator()) {
    await mirror($, next, now)
    await handQueue($, store.queue, now)
    await watchdog($, next, now)
    await recordHistory($, next, now)
  } else if (isWriter() && snapshot?.afk.isOn) {
    await watchOrchestrator($, next, now)
  }
}

/** `<run>/live.json`: the members' state for the agents, who cannot read the store. */
const mirror = async ($: $, b: Board, now: number): Promise<void> => {
  const sessions = Object.values(byRole(b.live)).map(l => ({
    role: l.role,
    session_id: l.sessionId,
    state: deriveState(l, now),
    tool: l.tool,
    doing: l.preview,
    waiting_for: l.waitingFor,
    last_event_at: new Date(l.lastEventAt).toISOString(),
    turns: l.turns,
    model: l.model,
    usd: Math.round(l.usd * 100) / 100,
    context_pct: Math.round(l.contextPct),
  }))
  const body = {
    updated_at: new Date(now).toISOString(),
    sessions,
    mod_version: loadedVersion,
    cost_usd: Math.round(b.live.reduce((sum, l) => sum + l.usd, 0) * 100) / 100,
    queued: b.queue.map(q => ({ id: q.id, role: q.role, tool: q.tool, command: q.command, at: new Date(q.at).toISOString() })),
  }
  await quietly(() => $.fs.write(`${b.run}/live.json`, `${JSON.stringify(body, null, 2)}\n`))
}

/** Hands new queue items to the orchestrator, which writes NEEDS_HUMAN.md and notifies. */
const handQueue = async ($: $, all: readonly QueueItem[], now: number): Promise<void> => {
  const fresh = all.filter(q => q.handedAt === null)
  if (fresh.length === 0) return
  for (const q of fresh) await quietly(() => $.store.set(`${queuePrefix(q.run)}${q.id}`, { ...q, handedAt: now }))
  const lines = fresh.map(q => `- ${q.id} (${q.role}): ${q.tool} ${q.command}`)
  void $.prompt.submit({
    text:
      `${TAG} queue: permission prompts answered with a deny while the engineer is away. ` +
      `Add each to NEEDS_HUMAN.md and STATE.json waiting_on_human under its id, and notify per references/afk.md:\n${lines.join('\n')}`,
  })
}

const alert = async ($: $, text: string, key: string): Promise<void> => {
  const sent = await quietly(() => $.ui.notify(text, { title: 'atedgi-flow', key }))
  if (!sent?.isSent) $.ui.toast(text, { key, place: 'bar' })
}

/** Wakes the orchestrator when a member is gone, stalled, or waiting on the engineer outside AFK. */
const watchdog = async ($: $, b: Board, now: number): Promise<void> => {
  if (b.snapshot?.step === 'done') return
  const seen = await read($, woken)
  const fresh: Record<string, number> = {}
  for (const l of Object.values(byRole(b.live))) {
    if (l.sessionId === self) continue
    const state = deriveState(l, now)
    const isLongWait =
      state === 'waiting' && !b.snapshot?.afk.isOn && l.waitingSince !== null && now - l.waitingSince >= WATCH_WAITING_MS
    if (state !== 'gone' && state !== 'stalled' && !isLongWait) continue
    const key = `${l.sessionId}:${state}:${l.turnOpenAt ?? l.waitingSince ?? l.turnEndAt ?? 0}`
    if (seen[key] !== undefined) continue
    fresh[key] = now
    const what = isLongWait ? `waiting on the engineer (${l.waitingFor ?? 'input'})` : STATE_LOOK[state].label
    void $.prompt.submit({
      text: `${TAG} watchdog: the ${l.role} is ${what}, last activity ${Math.round((now - l.lastEventAt) / 60_000)} min ago. Check it per the skill's watchdog rule.`,
    })
    await alert($, `${l.role} is ${what} in ${b.snapshot?.change ?? 'the run'}`, `atedgi-flow-${l.role}-${state}`)
  }
  if (Object.keys(fresh).length > 0) {
    await update($, woken, map => {
      const kept = Object.fromEntries(Object.entries(map).filter(([, at]) => now - at < 24 * 60 * 60_000))

      return { ...kept, ...fresh }
    })
  }
}

/** During AFK, a worker raises the alarm once when the orchestrator itself has been gone a while. */
const watchOrchestrator = async ($: $, b: Board, now: number): Promise<void> => {
  const orchestrator = byRole(b.live).orchestrator
  if (!orchestrator || deriveState(orchestrator, now) !== 'gone' || now - orchestrator.updatedAt < ORCHESTRATOR_GONE_MS) return
  const claim = await quietly(() =>
    $.store.set(`orchestrator-alarm:${b.run}:${orchestrator.updatedAt}`, { by: self, at: now }, { ifVersion: 0 }),
  )
  if (!claim?.isSet) return
  await alert($, `The atedgi-flow orchestrator of ${b.snapshot?.change ?? 'the run'} is gone. Check it.`, 'atedgi-flow-orchestrator-gone')
}

const recordHistory = async ($: $, b: Board, now: number): Promise<void> => {
  const s = b.snapshot
  if (!s || s.step !== 'done') return
  const key = `history:${s.change}`
  if ((await quietly(() => $.store.get(key))) !== undefined) return
  const costByRole: Record<string, number> = {}
  for (const l of b.live) costByRole[l.role] = Math.round(((costByRole[l.role] ?? 0) + l.usd) * 100) / 100
  const row: HistoryRow = {
    change: s.change,
    finishedAt: now,
    minutes: me ? Math.round((now - me.joinedAt) / 60_000) : 0,
    qaRounds: s.qa?.round ?? 0,
    runnerModel: s.qa?.runnerModel ?? '-',
    pass: s.qa?.pass ?? 0,
    total: s.qa?.total ?? 0,
    costByRole,
  }
  await quietly(() => $.store.set(key, row))
}

/** Drops store entries untouched for 30 days and keeps the 50 newest history rows, far from the 4 MiB limit. */
const prune = async ($: $): Promise<void> => {
  const now = await $.clock.now()
  const keys = (await quietly(() => $.store.keys())) ?? []
  const history: { key: string; at: number }[] = []
  for (const key of keys) {
    const value = asObject(await quietly(() => $.store.get(key)))
    if (key.startsWith('history:')) {
      history.push({ key, at: typeof value.finishedAt === 'number' ? value.finishedAt : 0 })
      continue
    }
    const at = [value.updatedAt, value.at, value.joinedAt].find((v): v is number => typeof v === 'number')
    const isRunScoped = /^(live|queue|member|orchestrator-alarm):/.test(key)
    if (isRunScoped && at !== undefined && now - at > PRUNE_MS) await quietly(() => $.store.delete(key))
  }
  for (const old of history.sort((a, b) => b.at - a.at).slice(50)) await quietly(() => $.store.delete(old.key))
}

// ---------- text views ----------

const statusText = (b: Board, now: number): string => {
  const s = b.snapshot
  const lines = [`atedgi-flow ${s?.change ?? b.run}${s ? ` · ${s.step} (${s.status})` : ''}${s?.afk.isOn ? ' · AFK' : ''}`]
  for (const l of Object.values(byRole(b.live))) {
    const st = STATE_LOOK[deriveState(l, now)]
    lines.push(`  ${st.dot} ${l.role.padEnd(12)} ${st.label}${l.preview ? ` · ${l.preview}` : ''} · ${money(l.usd)}`)
  }
  const waiting = [...(s?.waiting ?? []).map(w => `${w.id} ${w.what}`), ...b.queue.map(q => `${q.id} ${q.tool} ${q.command}`)]
  lines.push(waiting.length === 0 ? 'Nothing waiting on you.' : `Waiting on you:\n${waiting.map(w => `  ${w}`).join('\n')}`)

  return lines.join('\n')
}

const historyText = async ($: $): Promise<string> => {
  const rows: HistoryRow[] = []
  for (const key of (await quietly(() => $.store.keys())) ?? []) {
    if (!key.startsWith('history:')) continue
    const one = (await quietly(() => $.store.get(key))) as HistoryRow | undefined
    if (one) rows.push(one)
  }
  if (rows.length === 0) return 'No finished runs recorded yet.'

  return rows
    .sort((a, b) => b.finishedAt - a.finishedAt)
    .map(r => {
      const cost = Object.values(r.costByRole).reduce((sum, v) => sum + v, 0)
      const roles = Object.entries(r.costByRole)
        .map(([role, usd]) => `${role} ${money(usd)}`)
        .join(', ')

      return `${new Date(r.finishedAt).toISOString().slice(0, 10)} ${r.change}: ${r.minutes} min, QA ${r.qaRounds} rounds on ${r.runnerModel} (${r.pass}/${r.total}), ${money(cost)} (${roles})`
    })
    .join('\n')
}

/** What the band and pane buttons do. */
const actions = ($: $): Actions => ({
  openPane: () => void $.ui.open({ id: PANE, title: 'atedgi-flow' }),
  setTab: (to: Tab) => void update($, tab, () => to),
  control: (target, verb) => {
    void (async () => {
      const sent = await quietly(() =>
        $.session.send({
          to: { sessionId: target.sessionId },
          text: `${TAG} control: ${verb}. Steering only, from the engineer's dashboard; it approves nothing.`,
        }),
      )
      $.ui.toast(sent?.isDelivered ? `Sent "${verb}" to the ${target.role}` : `Could not reach the ${target.role}`, {
        key: 'atedgi-flow-control',
        place: 'bar',
      })
    })()
  },
  fill: text => {
    void (async () => {
      const filled = await quietly(() => $.prompt.fill({ text, mode: 'append' }))
      await update($, fillFallback, () => (filled?.isFilled ? null : text))
    })()
  },
})

// ---------- hooks ----------

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    try {
      await $.command.register({
        name: 'atedgi-flow',
        description: 'atedgi-flow run dashboard (no model turn)',
        argumentHint: '[status | use <run dir> [role] | history | off]',
        immediate: true,
      })
      self = await $.session.id()
      loadedVersion ??= await diskVersion($)
      live.isEnded = false
      if (me === null) await recall($)
      else await join($, { role: me.role, run: me.run, joinedAt: me.joinedAt })
    } catch {
      // Never let the mod stand in a session's way.
    }

    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    try {
      if (e.agentId !== undefined) {
        if (me) await touch($)
      } else if (me) {
        const now = await touch($)
        live.mainTurnId = e.turnId
        live.turnOpenAt = now
        live.tool = null
        live.preview = null
        await flush($)
      } else if (!isDecided) {
        isDecided = true
        const worker = (await $.session.turns()) <= 1 ? parseRolePrompt(e.text) : null
        if (worker && (await isRunDir($, worker.run))) {
          await join($, worker)
          const now = await touch($)
          live.mainTurnId = e.turnId
          live.turnOpenAt = now
          await flush($)
        } else if (carried) {
          await recall($)
        }
      }
    } catch {
      // Pass through.
    }

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    try {
      if (me && e.agentId === undefined) {
        live.turnOpenAt = null
        live.turnEndAt = await $.clock.now()
        live.mainTurnId = null
        live.tool = null
        live.preview = null
        live.turns = await $.session.turns()
        live.isDirty = true
        await flush($)
      }
    } catch {
      // Pass through.
    }

    return result
  })

  on('skill.prompt', { skill: 'atedgi-flow:run' }, async ($, e, next) => {
    try {
      // A role from the first prompt wins: a worker reading the skill stays a worker.
      if (me === null) await join($, { role: 'orchestrator', run: null })
    } catch {
      // Pass through.
    }

    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    if (!me) return next(e)
    const input = asObject(e)
    const before: Record<string, string | null> = {}
    try {
      const command = asString(input.command)
      if (e.tool === 'Bash' && command && me.role === 'orchestrator' && !me.isViewer) {
        for (const run of runsNamedIn(command, await $.session.cwd())) {
          if (run !== me.run) before[run] = await stateStamp($, run)
        }
      }
      await touch($)
      live.tool = e.tool
      live.preview = previewOf(e.tool, input)
      live.recentTools = [...live.recentTools, e.tool].slice(-12)
    } catch {
      // Pass through.
    }
    const result = await next(e)
    try {
      if (live.tool === e.tool) {
        live.tool = null
        live.preview = null
      }
      await touch($)
      const path = asString(input.file_path)
      const run = path ? runOfStatePath(path) : null
      const isWrite = e.tool === 'Write' || e.tool === 'Edit'
      const isDenied = 'deny' in result && Boolean(result.deny)
      if (run && isWrite && me?.role === 'orchestrator' && !isDenied) await bindRun($, run)
      if (!isDenied) {
        let written: string | null = null
        for (const [dir, stamp] of Object.entries(before)) {
          const now = await stateStamp($, dir)
          if (now !== null && now !== stamp) written = dir
        }
        if (written) await bindRun($, written)
      }
    } catch {
      // Pass through.
    }

    return result
  })

  on('tool.check', async ($, e, next) => {
    const result = await next(e)
    if (!isOrchestrator() || result.decision === 'deny') return result
    try {
      const verdict = guardVerdict(e.tool, asObject(e.input), { writable })
      if (!verdict) return result
      const reason = `atedgi-flow route-first: ${verdict.what} belongs to the ${verdict.owner}. Relay it to the ${verdict.owner} session.`
      if (await afkIsOn($)) return { decision: 'deny', reason: `${reason} The engineer is away, so it was not run.` }

      return { decision: 'ask', reason: `${reason} Approve only if you told the orchestrator to do it itself.` }
    } catch {
      return result
    }
  })

  on('classic.PermissionRequest', async ($, e, next) => {
    try {
      if (isWriter() && (await afkIsOn($))) {
        const preview = previewOf(e.tool_name, asObject(e.tool_input)) ?? '(no preview)'
        const item = await enqueue($, e.tool_name, preview)
        if (item) return { decision: { behavior: 'deny', message: queuedMessage(item) } }
      }
    } catch {
      // Pass through.
    }

    return next(e)
  })

  on('session.state', async ($, e, next) => {
    try {
      if (me) {
        const now = await touch($)
        if (e.status === 'waiting' && live.status !== 'waiting') live.waitingSince = now
        if (e.status !== 'waiting') live.waitingSince = null
        live.status = e.status
        live.waitingFor = e.waitingFor ?? null
        await flush($)
      }
    } catch {
      // Pass through.
    }

    return next(e)
  })

  on('session.send', async ($, e, next) => {
    if (me) {
      live.lastSent = e.text.replace(/\s+/g, ' ').slice(0, 160)
      live.isDirty = true
    }

    return next(e)
  })

  on('session.receive', async ($, e, next) => {
    if (me && e.agentId === undefined) {
      live.lastReceived = e.text.replace(/\s+/g, ' ').slice(0, 160)
      live.isDirty = true
    }

    return next(e)
  })

  on('session.end', async ($, e, next) => {
    try {
      if (me) {
        live.isEnded = true
        live.turnOpenAt = null
        await flush($)
        stopTimers()
        // `/clear` and an in-process `/resume` start another conversation of this process.
        carried = me
        me = null
        isDecided = false
        await update($, member, () => null)
        await update($, board, () => null)
      }
    } catch {
      // Pass through.
    }

    return next(e)
  })

  on('prompt.compose', async ($, e, next) => {
    const result = await next(e)
    if (!isOrchestrator()) return result

    return { sections: [...result.sections, { id: 'atedgi-flow-route-first', text: ROUTE_FIRST_REMINDER, scope: 'session' }] }
  })

  on('ui.close', async ($, e, next) => {
    if (me && e.id === PANE && e.origin.kind === 'person') await quietly(() => $.store.set(`closed:${self}`, true))

    return next(e)
  })

  on('command.run', { command: 'atedgi-flow' }, async ($, e) => {
    const [verb = '', ...rest] = e.args.trim().split(/\s+/)

    if (verb === 'use') {
      const last = rest[rest.length - 1] ?? ''
      const named = rest.length > 1 && isRole(last) ? last : null
      const given = (named ? rest.slice(0, -1) : rest).join(' ').replace(/\/$/, '')
      if (given === '') return { text: HELP, isTextDisplayOnly: true }
      const dir = given.startsWith('/') ? given : `${await $.session.cwd()}/${given}`
      if (!(await isRunDir($, dir))) return { text: `No STATE.json in ${dir}`, isTextDisplayOnly: true }
      const role = named ?? (await roleFor($, dir))
      await quietly(() => $.store.delete(`closed:${self}`))
      await join($, { role, run: dir })
      const as =
        role !== 'orchestrator' ? ` as its ${role}` : me?.isViewer ? ' as a viewer: another session is its orchestrator' : ' as its orchestrator'

      return { text: `Joined ${dir}${as}.`, isTextDisplayOnly: true }
    }

    if (verb === 'off') {
      await leave($)

      return { text: 'Left the run in this session.', isTextDisplayOnly: true }
    }

    if (verb === 'history') return { text: await historyText($), isTextDisplayOnly: true }

    if (verb !== '' && verb !== 'status' && verb !== 'show') return { text: HELP, isTextDisplayOnly: true }

    const stale = await checkVersion($)
    const note = stale ? `\n\n${stale}.` : ''
    if (!me) {
      // Asked by the person, in a session that never joined: rejoin as the
      // worker its first prompt made it, else follow the one run under this
      // folder, or list them. A session the mod could not place on its own (an
      // older mod at the start, a run directory written later) recovers here.
      const own = await fromTranscript($)
      if (own && own.role !== 'orchestrator' && (await isRunDir($, own.run))) await join($, own)
    }
    if (!me) {
      const runs = await runsUnderCwd($)
      if (runs.length > 1) {
        const list = runs.map(dir => `  /atedgi-flow use ${dir}`).join('\n')

        return { text: `Several runs are under this folder; pick one:\n${list}${note}`, isTextDisplayOnly: true }
      }
      if (runs.length === 0) return { text: `${NO_RUN}${note}\n\n${HELP}`, isTextDisplayOnly: true }
      const run = runs[0] ?? null
      await join($, { role: run ? await roleFor($, run) : 'orchestrator', run })
    }
    await quietly(() => $.store.delete(`closed:${self}`))
    await poll($)
    await $.ui.open({ id: PANE, title: 'atedgi-flow' })
    const b = await read($, board)
    if (!b) return { text: 'Joined as orchestrator; the run appears once STATE.json is written.', isTextDisplayOnly: true }

    return { text: `${statusText(b, await $.clock.now())}${note}`, isTextDisplayOnly: true }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (!me || e.props.hasSurvey) return next(e)
    const b = await read($, board)
    if (!b) return next(e)

    return drawBand($.ui.resolve(e), b, e.props.bodyColumns, await $.clock.now(), actions($))
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const els = $.ui.resolve(e)
    const m = await read($, member)
    const b = await read($, board)
    if (!m) return <els.Text dimColor>{NO_RUN}</els.Text>
    if (!b) return <els.Text dimColor>Waiting for the run's STATE.json…</els.Text>

    return drawPane(els, b, m, self, await read($, tab), await read($, fillFallback), await $.clock.now(), actions($))
  })
}

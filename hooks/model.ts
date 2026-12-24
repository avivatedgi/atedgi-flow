// Pure logic of the atedgi-flow mod: reading the run files, recognising members,
// deriving live state. No engine calls here, so all of it is unit-testable.

import type { LiveRecord, LiveState, Role, Snapshot, Waiting } from '../types'

export const GONE_MS = 3 * 60_000
export const STALL_MS = 20 * 60_000

const ROLES: readonly Role[] = ['planner', 'implementer', 'tester']

export const asObject = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
export const asString = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)
export const asNumber = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

// ---------- membership ----------

/**
 * The role and run directory a worker session was started with: a line of its
 * first prompt begins with the skill's sentence
 * (skills/run/SKILL.md, "Starting and talking to sessions"), and a later line names
 * `Run directory: <path>`. The desktop app puts its own "Background" lines
 * before the task, so the sentence need not open the prompt; it must open a
 * line. A quoted mention inside a line, or any later message, is not a join.
 */
export const parseRolePrompt = (text: string): { role: Role; run: string } | null => {
  const head = /^[ \t]*You are the (planner|implementer|tester) in an atedgi-flow run\b/m.exec(text)
  if (!head) return null
  const dir = /Run directory:\s*`?([^\s`]+)/.exec(text.slice(head.index))
  const run = dir?.[1]?.replace(/[.,;:]+$/, '').replace(/\/$/, '')
  if (!run?.startsWith('/')) return null

  return { role: head[1] as Role, run }
}

/** The run directory a STATE.json path belongs to, if it is one. */
export const runOfStatePath = (path: string): string | null => {
  const match = /^(.*\/\.atedgi-flow\/runs\/[^/]+)\/STATE\.json$/.exec(path)

  return match?.[1] ?? null
}

export const isRole = (value: string): value is Role => value === 'orchestrator' || (ROLES as readonly string[]).includes(value)

/** A path token in a shell command that names a run directory: `…/.atedgi-flow/runs/<name>`. */
const RUN_TOKEN = /[^\s'"`;|&<>()=]*\.atedgi-flow\/runs\/[A-Za-z0-9._-]*[A-Za-z0-9_-]/g

/**
 * Every run directory a shell command names, absolute or relative. A relative
 * path is resolved against the last `cd <absolute dir>` before it, else `cwd`.
 */
const runTokens = (command: string, cwd: string | null): { run: string; start: number; end: number }[] => {
  const found: { run: string; start: number; end: number }[] = []
  for (const match of command.matchAll(RUN_TOKEN)) {
    const token = match[0]
    const start = match.index ?? 0
    let run = token
    if (!token.startsWith('/')) {
      const cds = [...command.slice(0, start).matchAll(/\bcd\s+(['"]?)(\/[^\s;&|'"]+)\1/g)]
      const base = cds[cds.length - 1]?.[2] ?? cwd
      if (!base) continue
      run = `${base.replace(/\/$/, '')}/${token.replace(/^\.\//, '')}`
    }
    found.push({ run, start, end: start + token.length })
  }

  return found
}

/** The run directories a shell command names; whether the call wrote their STATE.json is checked on disk. */
export const runsNamedIn = (command: string, cwd: string | null): string[] => [
  ...new Set(runTokens(command, cwd).map(t => t.run)),
]

/**
 * The run directories whose STATE.json a shell command writes, read from the
 * command alone: `scripts/state.py <run> set …`, or a redirect, `tee`, `mv` or
 * `cp` onto `<run>/STATE.json`. For a transcript, where the file's change can
 * no longer be seen.
 */
export const stateWritesIn = (command: string, cwd: string | null): string[] => {
  const runs: string[] = []
  for (const { run, start, end } of runTokens(command, cwd)) {
    const before = command.slice(0, start)
    const after = command.slice(end)
    const isStateScript = /state\.py['"]?\s+['"]?$/.test(before) && /^\/?['"]?\s+set\b/.test(after)
    const isFileWrite = /(?:>>?|\btee(?:\s+-a)?|\b(?:mv|cp)\s+(?:-\w+\s+)*\S+)\s*['"]?$/.test(before) && /^\/STATE\.json\b/.test(after)
    if (isStateScript || isFileWrite) runs.push(run)
  }

  return [...new Set(runs)]
}

const textOf = (content: unknown): string => {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''

  return content
    .map(block => {
      const one = asObject(block)

      return one.type === 'text' ? (asString(one.text) ?? '') : ''
    })
    .join('\n')
}

/**
 * What a transcript says about membership, for a session the mod has no
 * stored membership for (resumed under a new id, or started with an older
 * mod): the first user prompt (a worker's role sentence), or a skill call plus
 * the last STATE.json it wrote, with Write, Edit or a shell command
 * (`stateWritesIn`), as an orchestrator. `head` is the start of the
 * transcript's JSONL; a cut-off last line is skipped.
 */
export const membershipFromTranscript = (
  head: string,
): { role: Role; run: string | null } | null => {
  let firstPrompt: string | null = null
  let isOrchestrator = false
  let run: string | null = null

  for (const line of head.split('\n')) {
    let row: Record<string, unknown>
    try {
      row = asObject(JSON.parse(line))
    } catch {
      continue
    }
    const message = asObject(row.message)
    if (row.type === 'user' && firstPrompt === null && row.isMeta !== true) {
      // The desktop app opens a started session's first prompt with a reminder block.
      const text = textOf(message.content).replace(/^\s*(<system-reminder>[\s\S]*?<\/system-reminder>\s*)+/, '')
      if (text.trim() !== '' && !text.startsWith('<')) firstPrompt = text
      if (text.includes('<command-name>/atedgi-flow:run</command-name>')) isOrchestrator = true
    }
    if (row.type === 'assistant' && Array.isArray(message.content)) {
      for (const block of message.content) {
        const one = asObject(block)
        if (one.type !== 'tool_use') continue
        const input = asObject(one.input)
        if (one.name === 'Skill' && input.skill === 'atedgi-flow:run') isOrchestrator = true
        const path = asString(input.file_path)
        if ((one.name === 'Write' || one.name === 'Edit') && path) run = runOfStatePath(path) ?? run
        const command = asString(input.command)
        if (one.name === 'Bash' && command) {
          const written = stateWritesIn(command, asString(row.cwd))
          run = written[written.length - 1] ?? run
        }
      }
    }
  }

  const worker = firstPrompt === null ? null : parseRolePrompt(firstPrompt)
  if (worker) return worker
  if (isOrchestrator) return { role: 'orchestrator', run }

  return null
}

// ---------- the run files ----------

/** Turns STATE.json and the role files (skills/run/references/contract.md, "State") into what the views draw. */
export const parseState = (text: string, roles: Record<string, string>, now: number): Snapshot => {
  const state = asObject(JSON.parse(text))
  const files: Record<string, Record<string, unknown>> = {}
  for (const [role, body] of Object.entries(roles)) {
    try {
      files[role] = asObject(JSON.parse(body))
    } catch {
      // Being rewritten right now; the next poll reads it.
    }
  }
  const implementer = files.implementer ?? {}
  const review = asObject(files.planner?.review)
  const reviewOpen = asObject(review.open)
  const qa = { ...asObject(state.qa), ...asObject(files.tester?.qa) }
  const rounds = Array.isArray(qa.rounds) ? qa.rounds.map(asObject) : []
  const lastRound = rounds[rounds.length - 1]
  const afk = asObject(state.afk)
  const fileBusy: Record<string, boolean> = {}
  for (const [role, one] of Object.entries(files)) fileBusy[role] = one.busy === true

  const waiting: Waiting[] = (Array.isArray(state.waiting_on_human) ? state.waiting_on_human : []).map(item => {
    const one = asObject(item)

    return { id: asString(one.id) ?? '?', what: asString(one.what) ?? '', isOneTap: one.one_tap === true }
  })

  return {
    change: asString(state.change) ?? '?',
    step: asString(state.step) ?? '?',
    status: asString(state.status) ?? '?',
    pr: typeof state.pr === 'number' ? state.pr : null,
    headSha: asString(implementer.head_sha),
    deployedSha: asString(implementer.deployed_sha),
    review:
      Object.keys(review).length === 0
        ? null
        : {
            round: asNumber(review.round),
            critical: asNumber(reviewOpen.critical),
            high: asNumber(reviewOpen.high),
            medium: asNumber(reviewOpen.medium),
            isClean: asString(review.clean_at) !== null,
          },
    qa:
      Object.keys(qa).length === 0
        ? null
        : {
            mode: asString(qa.mode) ?? '?',
            round: asNumber(qa.round),
            cap: asNumber(qa.cap),
            runnerModel: asString(qa.runner_model) ?? '?',
            pass: lastRound ? asNumber(lastRound.pass) : 0,
            total: lastRound ? asNumber(lastRound.pass) + asNumber(lastRound.fail) + asNumber(lastRound.blocked) : 0,
            openBugs: Array.isArray(qa.open_bugs) ? qa.open_bugs.filter((b): b is string => typeof b === 'string') : [],
          },
    skip: Array.isArray(state.skip) ? state.skip.filter((s): s is string => typeof s === 'string') : [],
    afk: { isOn: afk.on === true, goal: asString(afk.goal), until: asString(afk.until) },
    waiting,
    fileBusy,
    readAt: now,
    error: null,
  }
}

// ---------- live state ----------

/** One member's state now, from its own record (the plan's 🟢 🟡 🔴 ⚪ 🟠 ⚫). */
export const deriveState = (live: LiveRecord, now: number): LiveState => {
  if (live.isEnded) return 'gone'
  const isTurnOpen = live.turnOpenAt !== null
  if (isTurnOpen && now - live.updatedAt > GONE_MS) return 'gone'
  if (live.status === 'waiting') return 'waiting'
  if (isTurnOpen && now - live.lastEventAt > STALL_MS) return 'stalled'
  if (isTurnOpen || live.status === 'busy') return live.tool ? 'working' : 'thinking'

  return 'idle'
}

export const STATE_LOOK: Record<LiveState, { dot: string; label: string; color: string }> = {
  working: { dot: '🟢', label: 'working', color: 'success' },
  thinking: { dot: '🟡', label: 'thinking', color: 'warning' },
  waiting: { dot: '🔴', label: 'waiting on you', color: 'error' },
  idle: { dot: '⚪', label: 'idle', color: 'inactive' },
  stalled: { dot: '🟠', label: 'stalled', color: 'warning' },
  gone: { dot: '⚫', label: 'gone', color: 'subtle' },
}

export const ROLE_ORDER: readonly Role[] = ['orchestrator', ...ROLES]

/** The newest record per role: a restarted session replaces its predecessor. */
export const byRole = (live: readonly LiveRecord[]): Partial<Record<Role, LiveRecord>> => {
  const out: Partial<Record<Role, LiveRecord>> = {}
  for (const one of live) {
    const held = out[one.role]
    if (!held || one.updatedAt > held.updatedAt) out[one.role] = one
  }

  return out
}

/** A short, single-line preview of a tool call's input. */
export const previewOf = (tool: string, input: Record<string, unknown>): string | null => {
  const raw =
    asString(input.command) ??
    asString(input.file_path) ??
    asString(input.notebook_path) ??
    asString(input.pattern) ??
    asString(input.url) ??
    asString(input.description) ??
    asString(input.skill) ??
    null
  if (raw === null) return null
  const one = raw.replace(/\s+/g, ' ').trim()

  return one.length > 140 ? `${one.slice(0, 139)}…` : one
}

export const ago = (now: number, at: number | null): string => {
  if (!at) return '-'
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 60) return `${s}s ago`
  const m = Math.round(s / 60)
  if (m < 120) return `${m}m ago`

  return `${Math.round(m / 60)}h ago`
}

export const money = (usd: number): string => `$${usd.toFixed(2)}`

/** The pipeline the band draws, with where the run is. */
export const STEPS: readonly { id: string; label: string; of: readonly string[] }[] = [
  { id: 'plan', label: 'Plan', of: ['setup', 'plan'] },
  { id: 'build', label: 'Build', of: ['build'] },
  { id: 'review', label: 'Review', of: ['review'] },
  { id: 'qa', label: 'QA', of: ['qa-plan', 'qa-run'] },
  { id: 'wrap', label: 'Wrap', of: ['wrap-up', 'done'] },
]

/** The steps this run has: a step named in STATE.json `skip` (`review`, `qa`) is not drawn. */
export const stepsOf = (skip: readonly string[]): typeof STEPS => STEPS.filter(s => !skip.includes(s.id))

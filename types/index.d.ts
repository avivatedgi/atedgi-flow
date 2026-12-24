export type Role = 'orchestrator' | 'planner' | 'implementer' | 'tester'

/** This session's place in a run. Only a member draws, writes or guards anything. */
export type Member = {
  /** Absolute run directory (`.../.atedgi-flow/runs/<change>`); null while an orchestrator has not written STATE.json yet. */
  run: string | null
  role: Role
  /** Another session already holds the orchestrator claim for this run: this one only views it. */
  isViewer: boolean
  joinedAt: number
}

/** What the session is doing, derived from harness events and its last update. */
export type LiveState = 'working' | 'thinking' | 'waiting' | 'idle' | 'stalled' | 'gone'

export type Sample = { at: number; usd: number; contextPct: number }

/** One member's live record, written only by that member, under `live:<sessionId>` in the shared store. */
export type LiveRecord = {
  sessionId: string
  run: string
  role: Role
  model: string
  status: 'busy' | 'waiting' | 'idle'
  waitingFor: string | null
  /** The tool running now and a short preview of its input; while waiting, probably the call that asked. */
  tool: string | null
  preview: string | null
  /** Set while a main-loop turn is open. */
  turnOpenAt: number | null
  turnEndAt: number | null
  /** The last harness event of this session, its subagents included. */
  lastEventAt: number
  waitingSince: number | null
  turns: number
  usd: number
  contextPct: number
  lastSent: string | null
  lastReceived: string | null
  recentTools: string[]
  samples: Sample[]
  isEnded: boolean
  updatedAt: number
}

/** A permission prompt the mod answered during AFK, waiting for the engineer. */
export type QueueItem = {
  id: string
  run: string
  role: Role
  sessionId: string
  tool: string
  command: string
  at: number
  /** When the orchestrator was handed it. */
  handedAt: number | null
}

export type Waiting = { id: string; what: string; isOneTap: boolean }

/** What STATE.json and the role files say. */
export type Snapshot = {
  change: string
  step: string
  status: string
  pr: number | null
  headSha: string | null
  deployedSha: string | null
  review: { round: number; critical: number; high: number; medium: number; isClean: boolean } | null
  qa: { mode: string; round: number; cap: number; runnerModel: string; pass: number; total: number; openBugs: string[] } | null
  /** Steps the repository turned off: `review`, `qa`. */
  skip: string[]
  afk: { isOn: boolean; goal: string | null; until: string | null }
  waiting: Waiting[]
  /** Role to `busy` in its role file, for the contradiction hint. */
  fileBusy: Record<string, boolean>
  readAt: number
  error: string | null
}

/** Everything a pane or band draws: the run files plus every member's live record. */
export type Board = {
  run: string
  snapshot: Snapshot | null
  live: LiveRecord[]
  queue: QueueItem[]
  readAt: number
}

export type HistoryRow = {
  change: string
  finishedAt: number
  minutes: number
  qaRounds: number
  runnerModel: string
  pass: number
  total: number
  costByRole: Record<string, number>
}

export type Tab = 'overview' | Role | 'timeline'

declare module 'claude-code' {
  interface PluginState {
    'atedgi-flow': {
      member: Shaped<Member | null>
      board: Shaped<Board | null>
      tab: Shaped<Tab>
      /** Text a button could not put in the prompt box, shown to copy instead. */
      fillFallback: Shaped<string | null>
      /** Watchdog alerts already sent, by key, to when. */
      woken: Shaped<Record<string, number>>
    }
  }
}

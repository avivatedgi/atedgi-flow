// The band above the prompt and the dashboard pane. Both draw from one Board,
// so every session of a run shows the same thing. Theme colours carry the
// state; desktop adds small SVG icons and sparklines, the terminal falls back
// to emoji, weight and dim text.

import type { Elements, RenderElement, RenderSurface } from 'claude-code'

import type { Board, LiveRecord, LiveState, Member, QueueItem, Role, Snapshot, Tab } from '../types'
import { ROLE_ORDER, STATE_LOOK, ago, byRole, deriveState, money, stepsOf } from './model'

type Els = Elements[RenderSurface]

export type Actions = {
  openPane: () => void
  setTab: (tab: Tab) => void
  /** Sends a steering message to another member session. */
  control: (live: LiveRecord, verb: 'status' | 'continue' | 'pause-after-step' | 'resume') => void
  /** Puts text in the engineer's prompt box (orchestrator only). */
  fill: (text: string) => void
}

const ROLE_LOOK: Record<Role, { emoji: string; label: string; hue: string }> = {
  orchestrator: { emoji: '🧭', label: 'Orchestrator', hue: '#8b5cf6' },
  planner: { emoji: '📐', label: 'Planner', hue: '#0ea5e9' },
  implementer: { emoji: '🛠️', label: 'Implementer', hue: '#f59e0b' },
  tester: { emoji: '🧪', label: 'Tester', hue: '#10b981' },
}

const STATE_HEX: Record<LiveState, string> = {
  working: '#22c55e',
  thinking: '#eab308',
  waiting: '#ef4444',
  idle: '#9ca3af',
  stalled: '#f97316',
  gone: '#4b5563',
}

const hasSvg = (els: Els): els is Elements['desktop'] => 'Svg' in els

/** A role badge: an SVG disc with the role's initial and a state ring on desktop, an emoji elsewhere. */
const RoleIcon = (els: Els, role: Role, state: LiveState | null): RenderElement => {
  const look = ROLE_LOOK[role]
  if (!hasSvg(els)) return <els.Text>{look.emoji}</els.Text>
  const ring = state === null ? 'none' : STATE_HEX[state]
  const source =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">` +
    `<circle cx="12" cy="12" r="10.5" fill="${look.hue}" stroke="${ring}" stroke-width="2.5"/>` +
    `<text x="12" y="16.5" font-family="system-ui,sans-serif" font-size="12" font-weight="700" fill="#fff" text-anchor="middle">${look.label[0]}</text>` +
    `</svg>`

  return <els.Svg source={source} alt={`${look.label}${state ? `, ${STATE_LOOK[state].label}` : ''}`} width={20} height={20} />
}

/** A small line chart of a session's cost over its recent samples (desktop only). */
const Sparkline = (els: Els, live: LiveRecord): RenderElement | null => {
  if (!hasSvg(els) || live.samples.length < 2) return null
  const values = live.samples.map(s => s.usd)
  const min = Math.min(...values)
  const span = Math.max(0.01, Math.max(...values) - min)
  const points = values
    .map((v, i) => `${((i / (values.length - 1)) * 118 + 1).toFixed(1)},${(23 - ((v - min) / span) * 22).toFixed(1)}`)
    .join(' ')
  const source =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 24">` +
    `<polyline points="${points}" fill="none" stroke="${ROLE_LOOK[live.role].hue}" stroke-width="2" stroke-linejoin="round"/>` +
    `</svg>`

  return <els.Svg source={source} alt={`cost from ${money(min)} to ${money(values[values.length - 1] ?? 0)}`} width={120} height={24} />
}

const Chip = (els: Els, text: string, color: string, key: string): RenderElement => (
  <els.Box key={key} borderStyle="round" borderColor={color} paddingX={1}>
    <els.Text color={color} weight="semibold">
      {text}
    </els.Text>
  </els.Box>
)

const Stepper = (els: Els, s: Snapshot, isCompact: boolean): RenderElement => {
  const steps = stepsOf(s.skip)
  const at = s.step === 'done' ? steps.length : steps.findIndex(one => one.of.includes(s.step))

  return (
    <els.Box flexDirection="row" gap={1}>
      {steps.map((step, i) => {
        const isDone = i < at
        const isNow = i === at
        const qa = step.id === 'qa' && s.qa && s.qa.round > 0 ? ` ${s.qa.round}/${s.qa.cap}` : ''
        const label = isCompact && !isNow ? step.label[0] : `${step.label}${isNow ? qa : ''}`

        return (
          <els.Text key={step.id} color={isDone ? 'success' : isNow ? 'claude' : 'inactive'} weight={isNow ? 'bold' : 'regular'}>
            {isDone ? '✓ ' : isNow ? '● ' : '○ '}
            {label}
            {i < steps.length - 1 ? ' ▸' : ''}
          </els.Text>
        )
      })}
    </els.Box>
  )
}

const totalCost = (live: readonly LiveRecord[]): number => live.reduce((sum, l) => sum + l.usd, 0)

const runDot = (board: Board, now: number): { dot: string; color: string } => {
  const states = board.live.map(l => deriveState(l, now))
  if (board.queue.length > 0 || states.includes('waiting')) return { dot: '🔴', color: 'error' }
  if (states.includes('stalled') || states.includes('gone')) return { dot: '🟠', color: 'warning' }
  if (states.includes('working') || states.includes('thinking')) return { dot: '🟢', color: 'success' }

  return { dot: '⚪', color: 'inactive' }
}

/** The one-row band: run, stepper, chips, the waiting button, AFK and cost. Sheds parts as width shrinks. */
export const drawBand = (els: Els, board: Board, columns: number, now: number, act: Actions): RenderElement => {
  const s = board.snapshot
  const { dot, color } = runDot(board, now)
  const waitingCount = (s?.waiting.length ?? 0) + board.queue.length
  const chips: RenderElement[] = []
  if (s?.review && !s.review.isClean) chips.push(Chip(els, `review ${s.review.critical}C ${s.review.high}H`, 'warning', 'review'))
  if (s?.review?.isClean) chips.push(Chip(els, 'review ✓', 'success', 'review'))
  if (s?.qa && s.qa.total > 0) chips.push(Chip(els, `QA ${s.qa.pass}/${s.qa.total}`, s.qa.pass === s.qa.total ? 'success' : 'warning', 'qa'))
  if (s?.qa && s.qa.openBugs.length > 0) chips.push(Chip(els, `🐞 ${s.qa.openBugs.length}`, 'error', 'bugs'))
  const isWide = columns >= 110
  const isMid = columns >= 80

  return (
    <els.Box flexDirection="row" gap={1} alignItems="center">
      <els.Text color={color} weight="bold">
        {dot} atedgi-flow {s?.change ?? board.run.split('/').pop()}
      </els.Text>
      {s && isMid ? Stepper(els, s, !isWide) : null}
      {isWide ? chips : null}
      {waitingCount > 0 ? (
        <els.Button key="waiting" variant="primary" onPress={act.openPane}>
          {`⏳ ${waitingCount} waiting on you`}
        </els.Button>
      ) : null}
      {s?.afk.isOn ? Chip(els, `AFK${s.afk.until ? ` until ${s.afk.until}` : ''}`, 'permission', 'afk') : null}
      {isMid ? <els.Text dimColor>{money(totalCost(board.live))}</els.Text> : null}
    </els.Box>
  )
}

const Section = (els: Els, title: string, body: RenderElement | RenderElement[], key: string): RenderElement => (
  <els.Box key={key} flexDirection="column" borderStyle="round" borderColor="subtle" paddingX={1} marginBottom={1}>
    <els.Text weight="bold" color="claude">
      {title}
    </els.Text>
    {body}
  </els.Box>
)

const SessionCard = (
  els: Els,
  role: Role,
  live: LiveRecord | undefined,
  s: Snapshot | null,
  self: string,
  now: number,
  act: Actions,
): RenderElement => {
  const look = ROLE_LOOK[role]
  if (!live) {
    return (
      <els.Box key={role} flexDirection="row" gap={1} borderStyle="round" borderColor="subtle" paddingX={1}>
        {RoleIcon(els, role, null)}
        <els.Text weight="semibold">{look.label}</els.Text>
        <els.Text dimColor italic>
          not seen yet
        </els.Text>
      </els.Box>
    )
  }
  const state = deriveState(live, now)
  const st = STATE_LOOK[state]
  const doing =
    state === 'waiting'
      ? `${live.waitingFor ?? 'input'}${live.preview ? `: probably ${live.preview}` : ''}`
      : live.tool
        ? `${live.tool}${live.preview ? ` · ${live.preview}` : ''}`
        : state === 'thinking'
          ? 'thinking'
          : ''
  const fileSaysBusy = s?.fileBusy[role] === true && state === 'idle' && now - (live.turnEndAt ?? 0) > 10 * 60_000
  const isSelf = live.sessionId === self

  return (
    <els.Box key={role} flexDirection="column" borderStyle="round" borderColor={st.color} paddingX={1}>
      <els.Box flexDirection="row" gap={1} alignItems="center">
        {RoleIcon(els, role, state)}
        <els.Text weight="bold">{look.label}</els.Text>
        <els.Text color={st.color} weight="semibold">
          {st.dot} {st.label}
        </els.Text>
        <els.Text dimColor>· {ago(now, live.lastEventAt)}</els.Text>
        {isSelf ? (
          <els.Text dimColor italic>
            (this session)
          </els.Text>
        ) : null}
      </els.Box>
      {doing ? (
        <els.Text wrap="truncate-end" color={state === 'waiting' ? 'error' : undefined}>
          {doing}
        </els.Text>
      ) : null}
      <els.Box flexDirection="row" gap={2}>
        <els.Text dimColor>{live.model}</els.Text>
        <els.Text dimColor>{live.turns} turns</els.Text>
        <els.Text dimColor>{money(live.usd)}</els.Text>
      </els.Box>
      <els.Progress label="context" value={live.contextPct} max={100} valueText={`${Math.round(live.contextPct)}%`} color={live.contextPct > 80 ? 'warning' : 'subtle'} />
      {fileSaysBusy ? (
        <els.Text dimColor italic>
          its role file still says working
        </els.Text>
      ) : null}
      {!isSelf && role !== 'orchestrator' ? (
        <els.Box flexDirection="row" gap={1}>
          <els.Button key={`${role}-status`} onPress={() => act.control(live, 'status')}>
            Status
          </els.Button>
          <els.Button key={`${role}-continue`} onPress={() => act.control(live, 'continue')}>
            Continue
          </els.Button>
          <els.Button key={`${role}-pause`} onPress={() => act.control(live, 'pause-after-step')}>
            Pause after step
          </els.Button>
          <els.Button key={`${role}-resume`} onPress={() => act.control(live, 'resume')}>
            Resume
          </els.Button>
        </els.Box>
      ) : null}
    </els.Box>
  )
}

const QueueList = (els: Els, s: Snapshot | null, queue: readonly QueueItem[], member: Member, now: number, act: Actions): RenderElement => {
  const isOrchestrator = member.role === 'orchestrator' && !member.isViewer
  const rows: RenderElement[] = []
  for (const w of s?.waiting ?? []) {
    rows.push(
      <els.Box key={`w-${w.id}`} flexDirection="row" gap={1}>
        <els.Text color="error" weight="bold">
          {w.id}
        </els.Text>
        {w.isOneTap ? <els.Text color="permission">one tap</els.Text> : null}
        <els.Text wrap="truncate-end">{w.what}</els.Text>
        {isOrchestrator ? (
          <els.Button key={`ans-${w.id}`} onPress={() => act.fill(`${w.id}: `)}>
            Answer
          </els.Button>
        ) : null}
      </els.Box>,
    )
  }
  for (const q of queue) {
    rows.push(
      <els.Box key={`q-${q.id}`} flexDirection="row" gap={1}>
        <els.Text color="error" weight="bold">
          {q.id}
        </els.Text>
        <els.Text color="permission">{ROLE_LOOK[q.role].label}</els.Text>
        <els.Text wrap="truncate-end">
          {q.tool}: {q.command}
        </els.Text>
        <els.Text dimColor>{ago(now, q.at)}</els.Text>
        {isOrchestrator ? (
          <els.Button key={`ans-${q.id}`} onPress={() => act.fill(`${q.id}: `)}>
            Answer
          </els.Button>
        ) : null}
      </els.Box>,
    )
  }
  if (rows.length === 0) rows.push(<els.Text key="none" color="success">✓ nothing waiting on you</els.Text>)
  else if (!isOrchestrator) rows.push(<els.Text key="where" dimColor italic>answer in the orchestrator session</els.Text>)

  return <els.Box flexDirection="column">{rows}</els.Box>
}

const Overview = (els: Els, board: Board, member: Member, self: string, now: number, act: Actions): RenderElement[] => {
  const s = board.snapshot
  const roles = byRole(board.live)
  const header = (
    <els.Box key="head" flexDirection="column" marginBottom={1}>
      <els.Box flexDirection="row" gap={1}>
        <els.Text weight="bold" size="heading">
          {s?.change ?? board.run.split('/').pop()}
        </els.Text>
        {s ? <els.Text dimColor>{`${s.step} · ${s.status}`}</els.Text> : null}
        {s?.pr ? <els.Text color="suggestion">PR #{s.pr}</els.Text> : null}
      </els.Box>
      {s ? Stepper(els, s, false) : null}
      {s?.headSha ? (
        <els.Box flexDirection="row" gap={1}>
          <els.Text dimColor>
            head {s.headSha.slice(0, 7)} · env {s.deployedSha ? s.deployedSha.slice(0, 7) : '-'}
          </els.Text>
          {s.deployedSha && s.deployedSha !== s.headSha ? <els.Text color="warning">env behind</els.Text> : null}
        </els.Box>
      ) : null}
      {s?.afk.isOn ? (
        <els.Text color="permission">
          AFK{s.afk.goal ? ` · goal ${s.afk.goal}` : ''}
          {s.afk.until ? ` · until ${s.afk.until}` : ''}
        </els.Text>
      ) : null}
      {s?.error ? <els.Text color="error">{s.error}</els.Text> : null}
    </els.Box>
  )
  const progress: RenderElement[] = []
  if (s?.review) {
    progress.push(
      <els.Progress
        key="review"
        label={`Review round ${s.review.round}`}
        value={s.review.isClean ? 1 : 0}
        max={1}
        valueText={s.review.isClean ? 'clean' : `${s.review.critical} critical · ${s.review.high} high · ${s.review.medium} medium`}
        color={s.review.isClean ? 'success' : 'warning'}
      />,
    )
  }
  if (s?.qa && s.qa.total > 0) {
    progress.push(
      <els.Progress
        key="qa"
        label={`QA round ${s.qa.round} of ${s.qa.cap} · ${s.qa.runnerModel}`}
        value={s.qa.pass}
        max={s.qa.total}
        valueText={`${s.qa.pass}/${s.qa.total}`}
        color={s.qa.pass === s.qa.total ? 'success' : 'warning'}
      />,
    )
  }
  const costRows = ROLE_ORDER.filter(r => roles[r]).map(r => (
    <els.Box key={`cost-${r}`} flexDirection="row" gap={1}>
      <els.Text>{ROLE_LOOK[r].emoji}</els.Text>
      <els.Text>{ROLE_LOOK[r].label}</els.Text>
      <els.Text dimColor>{money(roles[r]?.usd ?? 0)}</els.Text>
    </els.Box>
  ))
  const isOrchestrator = member.role === 'orchestrator' && !member.isViewer

  return [
    header,
    Section(els, 'Sessions', ROLE_ORDER.map(r => SessionCard(els, r, roles[r], s, self, now, act)), 'sessions'),
    progress.length > 0 ? Section(els, 'Progress', progress, 'progress') : <els.Text key="noprogress"> </els.Text>,
    Section(els, 'Waiting on you', QueueList(els, s, board.queue, member, now, act), 'queue'),
    Section(
      els,
      `Cost ${money(totalCost(board.live))}`,
      [
        ...costRows,
        ...(isOrchestrator && !s?.afk.isOn
          ? [
              <els.Button key="afk" onPress={() => act.fill('go AFK until ')}>
                Go AFK…
              </els.Button>,
            ]
          : []),
      ],
      'cost',
    ),
  ]
}

const SessionTab = (els: Els, board: Board, role: Role, self: string, now: number, act: Actions): RenderElement[] => {
  const live = byRole(board.live)[role]
  if (!live) return [<els.Text key="none" dimColor italic>{`No ${ROLE_LOOK[role].label.toLowerCase()} session seen in this run yet.`}</els.Text>]
  const state = deriveState(live, now)
  const waited = live.waitingSince ? ago(now, live.waitingSince).replace(' ago', '') : null

  return [
    SessionCard(els, role, live, board.snapshot, self, now, act),
    Section(
      els,
      'Activity',
      [
        <els.Text key="turn">
          {live.turnOpenAt ? `turn open since ${ago(now, live.turnOpenAt)}` : `last turn ended ${ago(now, live.turnEndAt)}`}
        </els.Text>,
        ...(state === 'waiting' && waited ? [<els.Text key="wait" color="error">{`waiting for ${waited}`}</els.Text>] : []),
        <els.Text key="recent" dimColor wrap="wrap">
          {live.recentTools.length > 0 ? `recent tools: ${live.recentTools.join(' · ')}` : 'no tools yet'}
        </els.Text>,
      ],
      'activity',
    ),
    Section(
      els,
      'Cost and context',
      [
        Sparkline(els, live) ?? <els.Text key="nochart" dimColor>{money(live.usd)}</els.Text>,
        <els.Text key="ctx" dimColor>{`context ${Math.round(live.contextPct)}% · ${money(live.usd)}`}</els.Text>,
      ],
      'cost',
    ),
    Section(
      els,
      'Messages',
      [
        <els.Text key="sent" wrap="truncate-end">{`→ ${live.lastSent ?? '-'}`}</els.Text>,
        <els.Text key="received" wrap="truncate-end">{`← ${live.lastReceived ?? '-'}`}</els.Text>,
      ],
      'messages',
    ),
  ]
}

const Timeline = (els: Els, board: Board, now: number): RenderElement[] => {
  const events: { at: number; text: string; role: Role }[] = []
  for (const l of board.live) {
    if (l.turnOpenAt) events.push({ at: l.turnOpenAt, role: l.role, text: 'turn started' })
    if (l.turnEndAt) events.push({ at: l.turnEndAt, role: l.role, text: 'turn ended' })
    if (l.waitingSince) events.push({ at: l.waitingSince, role: l.role, text: `waiting: ${l.waitingFor ?? 'input'}` })
    if (l.lastSent) events.push({ at: l.updatedAt, role: l.role, text: `sent: ${l.lastSent}` })
  }
  for (const q of board.queue) events.push({ at: q.at, role: q.role, text: `queued ${q.id}: ${q.command}` })
  events.sort((a, b) => b.at - a.at)

  return events.slice(0, 40).map((ev, i) => (
    <els.Box key={`ev-${i}`} flexDirection="row" gap={1}>
      <els.Text dimColor>{ago(now, ev.at).padStart(8)}</els.Text>
      <els.Text>{ROLE_LOOK[ev.role].emoji}</els.Text>
      <els.Text wrap="truncate-end">{ev.text}</els.Text>
    </els.Box>
  ))
}

const TABS: readonly { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'orchestrator', label: '🧭 Orchestrator' },
  { id: 'planner', label: '📐 Planner' },
  { id: 'implementer', label: '🛠️ Implementer' },
  { id: 'tester', label: '🧪 Tester' },
  { id: 'timeline', label: 'Timeline' },
]

/** The dashboard pane: a tab row, then the chosen view. */
export const drawPane = (
  els: Els,
  board: Board,
  member: Member,
  self: string,
  tab: Tab,
  fillFallback: string | null,
  now: number,
  act: Actions,
): RenderElement => {
  const body =
    tab === 'overview'
      ? Overview(els, board, member, self, now, act)
      : tab === 'timeline'
        ? Timeline(els, board, now)
        : SessionTab(els, board, tab, self, now, act)

  return (
    <els.Box flexDirection="column">
      <els.Box flexDirection="row" gap={1} marginBottom={1} flexWrap="wrap">
        {TABS.map(t => (
          <els.Button key={`tab-${t.id}`} variant={t.id === tab ? 'primary' : 'secondary'} onPress={() => act.setTab(t.id)}>
            {t.label}
          </els.Button>
        ))}
      </els.Box>
      {fillFallback ? (
        <els.Box borderStyle="round" borderColor="warning" paddingX={1} marginBottom={1} flexDirection="column">
          <els.Text color="warning">The prompt box was busy. Copy this into it:</els.Text>
          <els.Text mono>{fillFallback}</els.Text>
        </els.Box>
      ) : null}
      {member.isViewer ? (
        <els.Text dimColor italic>
          Viewing: another session is this run's orchestrator.
        </els.Text>
      ) : null}
      {body}
    </els.Box>
  )
}

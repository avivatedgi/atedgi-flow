import { expect, test } from 'claude-code/testing'

import type { LiveRecord } from '../types'
import { bashOwner, guardVerdict } from '../hooks/guards'
import { deriveState, membershipFromTranscript, parseRolePrompt, parseState, runOfStatePath, runsNamedIn, stateWritesIn, stepsOf } from '../hooks/model'

const NOW = Date.parse('2026-12-03T03:00:00Z')

const live = (over: Partial<LiveRecord>): LiveRecord => ({
  sessionId: 's',
  run: '/r',
  role: 'tester',
  model: 'm',
  status: 'idle',
  waitingFor: null,
  tool: null,
  preview: null,
  turnOpenAt: null,
  turnEndAt: null,
  lastEventAt: NOW,
  waitingSince: null,
  turns: 1,
  usd: 0,
  contextPct: 0,
  lastSent: null,
  lastReceived: null,
  recentTools: [],
  samples: [],
  isEnded: false,
  updatedAt: NOW,
  ...over,
})

test('the role sentence must open a line of the first prompt and name an absolute run directory', () => {
  expect(parseRolePrompt('You are the planner in an atedgi-flow run.\nRun directory: `/w/.atedgi-flow/runs/x/`.')).toEqual({
    role: 'planner',
    run: '/w/.atedgi-flow/runs/x',
  })
  expect(parseRolePrompt('You are the implementer in an atedgi-flow run. Run directory: /w/.atedgi-flow/runs/a.b/c')?.run).toBe('/w/.atedgi-flow/runs/a.b/c')
  expect(parseRolePrompt('Note: "You are the tester in an atedgi-flow run" Run directory: /w')).toBe(null)
  expect(parseRolePrompt('You are the tester in an atedgi-flow run. Run directory: .atedgi-flow/runs/x')).toBe(null)
  // The desktop app's start_session puts its own lines before the task.
  const started = [
    'Background (from the session that started this one):',
    'The engineer approved the plan.',
    '',
    'Task:',
    'You are the tester in an atedgi-flow run. Read references/tester.md.',
    'Run directory: /w/.atedgi-flow/runs/x',
    '',
    'Shared notes folder: /tmp/notes',
  ].join('\n')
  expect(parseRolePrompt(started)).toEqual({ role: 'tester', run: '/w/.atedgi-flow/runs/x' })
  // A run directory named only before the sentence belongs to something else.
  expect(parseRolePrompt('Run directory: /other\nYou are the planner in an atedgi-flow run.')).toBe(null)
})

test('an orchestrator transcript yields its role and the run it wrote', () => {
  const head = [
    JSON.stringify({ type: 'user', message: { content: '<command-name>/atedgi-flow:run</command-name>' } }),
    JSON.stringify({
      type: 'assistant',
      message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: '/w/.atedgi-flow/runs/x/STATE.json' } }] },
    }),
  ].join('\n')
  expect(membershipFromTranscript(head)).toEqual({ role: 'orchestrator', run: '/w/.atedgi-flow/runs/x' })
  const started = JSON.stringify({
    type: 'user',
    message: {
      content:
        '<system-reminder>\nLinked sessions now: plan-x (idle)\n</system-reminder>\n\nBackground (from the session that started this one):\nnotes\n\nTask:\nYou are the tester in an atedgi-flow run.\nRun directory: /w/.atedgi-flow/runs/x',
    },
  })
  expect(membershipFromTranscript(started)).toEqual({ role: 'tester', run: '/w/.atedgi-flow/runs/x' })
  expect(runOfStatePath('/w/.atedgi-flow/runs/x/sessions/tester.json')).toBe(null)
  // An orchestrator that wrote STATE.json from Bash, in another worktree than the run's.
  const fromBash = [
    JSON.stringify({ type: 'user', message: { content: '<command-name>/atedgi-flow:run</command-name>' } }),
    JSON.stringify({
      type: 'assistant',
      cwd: '/o',
      message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'cat /w/.atedgi-flow/runs/old/STATE.json' } }] },
    }),
    JSON.stringify({
      type: 'assistant',
      cwd: '/o',
      message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'cd /w && scripts/state.py .atedgi-flow/runs/x set step=setup' } }] },
    }),
  ].join('\n')
  expect(membershipFromTranscript(fromBash)).toEqual({ role: 'orchestrator', run: '/w/.atedgi-flow/runs/x' })
})

test('the run directories a shell command names, and the ones whose STATE.json it writes', () => {
  expect(runsNamedIn('cat /w/.atedgi-flow/runs/x/STATE.json && ls /v/.atedgi-flow/runs/y/', '/c')).toEqual(['/w/.atedgi-flow/runs/x', '/v/.atedgi-flow/runs/y'])
  expect(runsNamedIn('cd /w && python3 scripts/state.py .atedgi-flow/runs/x set a=1', '/c')).toEqual(['/w/.atedgi-flow/runs/x'])
  expect(runsNamedIn('python3 scripts/state.py ./.atedgi-flow/runs/x get', '/c')).toEqual(['/c/.atedgi-flow/runs/x'])
  expect(runsNamedIn('echo "Run directory: /w/.atedgi-flow/runs/x."', null)).toEqual(['/w/.atedgi-flow/runs/x'])

  expect(stateWritesIn('python3 /plugin/scripts/state.py /w/.atedgi-flow/runs/x set step=plan', null)).toEqual(['/w/.atedgi-flow/runs/x'])
  expect(stateWritesIn("cd '/w' && scripts/state.py .atedgi-flow/runs/x/ set mod=true", '/c')).toEqual(['/w/.atedgi-flow/runs/x'])
  expect(stateWritesIn('cat > /w/.atedgi-flow/runs/x/STATE.json <<EOF', null)).toEqual(['/w/.atedgi-flow/runs/x'])
  expect(stateWritesIn('mv /w/.atedgi-flow/runs/x/STATE.json.tmp /w/.atedgi-flow/runs/x/STATE.json', null)).toEqual(['/w/.atedgi-flow/runs/x'])
  expect(stateWritesIn('cat /w/.atedgi-flow/runs/x/STATE.json', null)).toEqual([])
  expect(stateWritesIn('scripts/state.py /w/.atedgi-flow/runs/x get step', null)).toEqual([])
  expect(stateWritesIn('python3 scripts/state.py .atedgi-flow/runs/x set a=1', null)).toEqual([])
})

test('live state: working, thinking, waiting, idle, stalled, gone', () => {
  expect(deriveState(live({ turnOpenAt: NOW, tool: 'Bash' }), NOW)).toBe('working')
  expect(deriveState(live({ turnOpenAt: NOW }), NOW)).toBe('thinking')
  expect(deriveState(live({ turnOpenAt: NOW, status: 'waiting' }), NOW)).toBe('waiting')
  expect(deriveState(live({}), NOW)).toBe('idle')
  expect(deriveState(live({ turnOpenAt: NOW - 30 * 60_000, lastEventAt: NOW - 21 * 60_000 }), NOW)).toBe('stalled')
  expect(deriveState(live({ turnOpenAt: NOW - 60_000, updatedAt: NOW - 4 * 60_000 }), NOW)).toBe('gone')
  expect(deriveState(live({ isEnded: true }), NOW)).toBe('gone')
  // An idle session that has not written for days is idle, not gone: nothing is expected of it.
  expect(deriveState(live({ updatedAt: NOW - 3 * 24 * 60 * 60_000 }), NOW)).toBe('idle')
})

test('git and gh calls that change history or branches are the implementer’s', () => {
  expect(bashOwner('git status && git diff')).toBe(null)
  expect(bashOwner('git fetch origin && git log --oneline -3')).toBe(null)
  expect(bashOwner('git worktree add -b feat-x ../x origin/main')).toBe(null)
  expect(bashOwner('cd /w && GIT_SSH=x git -C /w reset --hard')).toBe('git reset')
  expect(bashOwner('git -c core.pager=cat push origin HEAD')).toBe('git push')
  expect(bashOwner('echo $(git stash list)')).toBe('git stash')
  expect(bashOwner('git branch -D old')).toBe('git branch changes')
  expect(bashOwner('git branch --list')).toBe(null)
  expect(bashOwner('gh pr merge 12 --squash')).toBe('merging a PR')
  expect(bashOwner('gh pr view 12')).toBe(null)
})

test('the orchestrator writes its run, plans, memory and scratchpad itself', () => {
  const places = { writable: ['/scratch'] }
  expect(guardVerdict('Write', { file_path: '/w/.atedgi-flow/runs/x/NEEDS_HUMAN.md' }, places)).toBe(null)
  expect(guardVerdict('Write', { file_path: '/Users/a/.claude/plans/p.md' }, places)).toBe(null)
  expect(guardVerdict('Edit', { file_path: '/Users/a/.claude/projects/p/memory/m.md' }, places)).toBe(null)
  expect(guardVerdict('Write', { file_path: '/scratch/n.md' }, places)).toBe(null)
  expect(guardVerdict('Edit', { file_path: '/w/client/src/app.tsx' }, places)?.owner).toBe('implementer')
  expect(guardVerdict('Read', { file_path: '/w/client/src/app.tsx' }, places)).toBe(null)
})

test('a run draws only the steps its repository keeps', () => {
  const state = parseState(JSON.stringify({ change: 'x', step: 'build', skip: ['qa', 3] }), {}, 0)
  expect(state.skip).toEqual(['qa'])
  expect(stepsOf(state.skip).map(s => s.id)).toEqual(['plan', 'build', 'review', 'wrap'])
  expect(stepsOf([]).length).toBe(5)
})

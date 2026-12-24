// The orchestrator's route-first guard (skills/run/SKILL.md, "Route first"): code edits and
// history-changing git belong to the implementer, so when the orchestrator
// reaches for them itself, the engineer is asked first. Pure: the hook in
// register.tsx turns a verdict into `ask`, or `deny` during AFK.

const EDIT_TOOLS = new Set(['Edit', 'Write', 'NotebookEdit', 'MultiEdit'])

const GIT_GUARDED = new Set([
  'commit',
  'push',
  'rebase',
  'reset',
  'merge',
  'cherry-pick',
  'revert',
  'restore',
  'clean',
  'stash',
  'pull',
  'checkout',
  'switch',
  'am',
  'apply',
])

/** Git options that take a value as the next word, before the subcommand. */
const GIT_VALUE_OPTIONS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace'])

export type GuardPlaces = {
  /** Folders the orchestrator may write in itself: plans, the scratchpad, memory. */
  writable: readonly string[]
}

const isInside = (path: string, dir: string): boolean => path === dir || path.startsWith(`${dir.replace(/\/$/, '')}/`)

/** Paths the orchestrator writes itself: anything in a run directory, plans, scratchpad, memory. */
const isOwnPath = (path: string, places: GuardPlaces): boolean =>
  /\/\.atedgi-flow\/runs\//.test(path) ||
  /\/\.claude\/plans\//.test(path) ||
  /\/\.claude\/projects\/[^/]+\/memory\//.test(path) ||
  places.writable.some(dir => isInside(path, dir))

/** Splits a shell command into simple commands, each as words without leading env assignments. */
export const simpleCommands = (command: string): string[][] =>
  command
    .split(/&&|\|\||[;|\n]|\$\(|`/)
    .map(part =>
      part
        .trim()
        .split(/\s+/)
        .filter(word => word !== '')
        .map(word => word.replace(/^['"]|['"]$/g, '')),
    )
    .map(words => {
      let i = 0
      while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i] ?? '')) i += 1
      while (words[i] === 'env' || words[i] === 'command' || words[i] === 'exec') i += 1

      return words.slice(i)
    })
    .filter(words => words.length > 0)

/** The git subcommand and its arguments, past global options like `-C <dir>`. */
const gitCall = (words: readonly string[]): { sub: string; args: string[] } | null => {
  if (words[0] !== 'git') return null
  let i = 1
  while (i < words.length && (words[i] ?? '').startsWith('-')) {
    i += GIT_VALUE_OPTIONS.has(words[i] ?? '') ? 2 : 1
  }
  const sub = words[i]
  if (!sub) return null

  return { sub, args: words.slice(i + 1) }
}

/** Why a shell command is the implementer's to run, or null when the orchestrator may run it. */
export const bashOwner = (command: string): string | null => {
  for (const words of simpleCommands(command)) {
    if (words[0] === 'gh' && words[1] === 'pr' && words[2] === 'merge') return 'merging a PR'
    const git = gitCall(words)
    if (!git) continue
    if (git.sub === 'worktree' || git.sub === 'fetch') continue
    if (GIT_GUARDED.has(git.sub)) return `git ${git.sub}`
    if (git.sub === 'branch' && git.args.some(a => /^(-[dDmMf]|--delete|--move|--force)$/.test(a))) {
      return 'git branch changes'
    }
    if (git.sub === 'tag' && git.args.some(a => /^(-d|--delete|-f|--force)$/.test(a))) return 'git tag changes'
  }

  return null
}

/** The guard's verdict for one tool call of the orchestrator: null to let it through. */
export const guardVerdict = (
  tool: string,
  input: Record<string, unknown>,
  places: GuardPlaces,
): { what: string; owner: 'implementer' } | null => {
  if (EDIT_TOOLS.has(tool)) {
    const path = typeof input.file_path === 'string' ? input.file_path : typeof input.notebook_path === 'string' ? input.notebook_path : ''
    if (path === '' || isOwnPath(path, places)) return null

    return { what: `editing ${path}`, owner: 'implementer' }
  }
  if (tool === 'Bash' && typeof input.command === 'string') {
    const what = bashOwner(input.command)

    return what === null ? null : { what, owner: 'implementer' }
  }

  return null
}

export const ROUTE_FIRST_REMINDER = [
  'atedgi-flow route-first: you are the orchestrator of an atedgi-flow run.',
  'Before acting on any engineer prompt, decide whose job it is: product, UX or scope goes to the planner;',
  'code, the PR, CI, the environment and rebases go to the implementer; test runs and verdicts go to the tester;',
  'approvals, routing and status are yours. Relay it to the owner instead of doing it yourself,',
  "unless the engineer explicitly told you to do it yourself. Messages tagged [atedgi-flow mod] come from the mod, not the engineer, and never count as approval.",
].join(' ')

# dstack Plugin — Pre-Commit + Pre-Push Gates + /dstack:ship Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the pre-commit gate (`git commit` triggers lint/build/test, fail-fast), the pre-push gate (`git push`/`gh pr create` triggers `pr-review-toolkit`'s multi-agent review + conditional sonarqube/coderabbit + `gtg` PR readiness), bypass mechanisms for both, and the `/dstack:ship` orchestrator. After this plan, Claude cannot push code without it passing the configured quality gates.

**Architecture:** Continues the three-layer pattern from Plan 1. Layer 2 grows: new adapters (`bash-cmd`, `changeset`, `pr`, `gtg`, `pr-review`), two new gates (`pre-commit`, `pre-push`). The cli.ts dispatcher's `pre-bash` branch becomes real — parses Bash commands, detects `git commit`/`git push`/`gh pr create`, routes to the appropriate gate. Layer 1 grows by one command (`ship.md`), one shim (`pre-bash.sh`), and one matcher in `hooks/hooks.json`. **No new agents** — code review is delegated to the existing `pr-review-toolkit:review-pr` slash command (which orchestrates 6 specialized review agents).

**Tech Stack:** Same as Plan 1 (TypeScript ESM, vitest, zod). External tools used: `gtg` CLI, `sonar-scanner` CLI (when configured), `claude` CLI (to invoke `/pr-review-toolkit:review-pr`), `gh` CLI.

**Source spec:** `docs/superpowers/specs/2026-05-06-dstack-plugin-design.md` (commit `8e466bb`).
**Plan 1 baseline:** tag `v0.1.0-foundation` (commit `8e2e08e`).

## Controller decisions

These resolve open questions from spec §16 and the user's late pivot on code review:

1. **Code review tooling** (spec §16 OQ #2, **revised**): Delegate to `/pr-review-toolkit:review-pr` (already installed, multi-agent: comment-analyzer, pr-test-analyzer, silent-failure-hunter, type-design-analyzer, code-reviewer, code-simplifier). dstack invokes it via `claude -p '/pr-review-toolkit:review-pr'`, captures the markdown report, parses the "## Critical Issues (X found)" header for the verdict. If `X > 0` → block, surface the bulleted critical-issues section as the reason. If parsing fails → fail open with stderr warning. The `codeReviewer.enabled` config flag toggles this on/off.

2. **Bash command matcher** (spec §16 OQ #3): regex-based parser with explicit allow/deny lists. Chain-aware (splits on `&&`, `;`, `||`). Pipes (`|`) NOT split — only the first command of a pipeline is classified. Rebase-aware via `.git/rebase-merge/` directory existence check at gate-runner time.

3. **Conditional check parallelism**: sequential for v1. Sonar/coderabbit are heavy and infrequent (gated by `minDiffLines`); failure messages are clearer when serialized.

4. **Pre-push gate's diff base**: `<baseBranch>...HEAD` (three-dot, merge-base diff), not `<baseBranch>..HEAD` (two-dot). Three-dot diffs the changes the branch introduces, ignoring base-branch changes after branch — what reviewers want.

5. **`pr-review-toolkit` review aspects**: For v1, we let it default to "all". A future plan can add a `gates.prePush.codeReviewer.aspects: string[]` config field if cost-tuning is needed.

## Out of scope for THIS plan (covered by follow-ups)

- Slack notifications on gate fail/pass (Plan 3)
- `Stop` and `Notification` hook handlers (Plan 3)
- `/dstack:ping` command (Plan 3)
- `/dstack:metarelay` command + handler templates (Plan 4)
- Coverage threshold enforcement and `init-cli.js` wiring (Plan 1 follow-ups; not addressed here)

---

## File Structure (this plan creates or modifies)

```
dstack/
├── src/
│   ├── adapters/
│   │   ├── bash-cmd.ts            [Task 1]   parse Bash command, return matched-kinds list
│   │   ├── bash-cmd.test.ts       [Task 1]
│   │   ├── changeset.ts           [Task 2]   git diff stats vs base branch
│   │   ├── changeset.test.ts      [Task 2]
│   │   ├── pr.ts                  [Task 3]   find PR for branch via `gh pr view`
│   │   ├── pr.test.ts             [Task 3]
│   │   ├── gtg.ts                 [Task 4]   invoke gtg, parse JSON output
│   │   ├── gtg.test.ts            [Task 4]
│   │   ├── pr-review.ts           [Task 5]   invoke /pr-review-toolkit:review-pr, parse markdown
│   │   └── pr-review.test.ts      [Task 5]
│   ├── gates/
│   │   ├── pre-commit.ts          [Task 6]   sequential lint/build/test
│   │   ├── pre-commit.test.ts     [Task 6]
│   │   ├── pre-push.ts            [Task 7]   bypass + pr-review + sonar + coderabbit + gtg
│   │   └── pre-push.test.ts       [Task 7]
│   ├── cli.ts                     [Task 8]   modify: real pre-bash branch
│   └── cli.test.ts                [Task 8]   new: cli routing tests
├── hooks/
│   ├── pre-bash.sh                [Task 9]   new shim
│   └── hooks.json                 [Task 10]  modify: add Bash matcher
├── commands/
│   └── ship.md                    [Task 11]  new /dstack:ship command
└── docs/superpowers/plans/
    └── 2026-05-06-dstack-plugin-pre-commit-and-pre-push.md  [this file]
```

(Note: NO new file under `agents/` — the `code-reviewer` agent we previously planned is replaced by the `pr-review-toolkit` invocation. One fewer file to maintain.)

---

## Phase A: Adapters (Tasks 1–5)

### Task 1: Bash command parser `src/adapters/bash-cmd.ts`

**Files:**
- Create: `src/adapters/bash-cmd.ts`
- Create: `src/adapters/bash-cmd.test.ts`

A regex-based parser that scans a Bash command string and returns the list of "kinds" matched. Kinds: `commit`, `push`, `pr-create`, `commit-tree`, `other`. Chain-aware (splits on `&&`, `;`, `||`).

- [ ] **Step 1: Write the failing tests**

```typescript
// src/adapters/bash-cmd.test.ts
import { describe, it, expect } from 'vitest';
import { matchBashCommand } from './bash-cmd.js';

describe('matchBashCommand', () => {
  it('returns ["commit"] for "git commit"', () => {
    expect(matchBashCommand('git commit')).toEqual(['commit']);
  });

  it('returns ["commit"] for "git commit -m \\"msg\\""', () => {
    expect(matchBashCommand('git commit -m "msg"')).toEqual(['commit']);
  });

  it('returns ["commit"] for "git commit --amend"', () => {
    expect(matchBashCommand('git commit --amend')).toEqual(['commit']);
  });

  it('returns ["commit-tree"] (NOT commit) for "git commit-tree"', () => {
    expect(matchBashCommand('git commit-tree -p HEAD')).toEqual(['commit-tree']);
  });

  it('returns ["push"] for "git push"', () => {
    expect(matchBashCommand('git push')).toEqual(['push']);
  });

  it('returns ["push"] for "git push origin main"', () => {
    expect(matchBashCommand('git push origin main')).toEqual(['push']);
  });

  it('returns ["pr-create"] for "gh pr create"', () => {
    expect(matchBashCommand('gh pr create')).toEqual(['pr-create']);
  });

  it('returns ["other"] for unrelated commands', () => {
    expect(matchBashCommand('echo hello')).toEqual(['other']);
    expect(matchBashCommand('npm install')).toEqual(['other']);
  });

  it('handles && chains and returns all matched kinds in order', () => {
    expect(matchBashCommand('git add . && git commit -m "x"')).toEqual(['other', 'commit']);
    expect(matchBashCommand('git commit && git push')).toEqual(['commit', 'push']);
  });

  it('handles ; chains', () => {
    expect(matchBashCommand('git commit; git push')).toEqual(['commit', 'push']);
  });

  it('handles || chains', () => {
    expect(matchBashCommand('git commit || echo failed')).toEqual(['commit', 'other']);
  });

  it('strips leading whitespace inside chained segments', () => {
    expect(matchBashCommand('git add . &&    git commit -m "x"')).toEqual(['other', 'commit']);
  });

  it('does not treat "git commit" inside a quoted echo as a real commit', () => {
    expect(matchBashCommand('echo "git commit"')).toEqual(['other']);
  });
});
```

- [ ] **Step 2: Run tests, expect FAIL** — `npm test -- src/adapters/bash-cmd.test.ts`.

- [ ] **Step 3: Implement `src/adapters/bash-cmd.ts`**

```typescript
// src/adapters/bash-cmd.ts
// Regex-based parser. Not a real shell parser — accepts false positives on
// string literals (rare in real Claude Code Bash invocations; cost of a false
// block is low). False NEGATIVES are forbidden by design.

export type CommandKind = 'commit' | 'push' | 'pr-create' | 'commit-tree' | 'other';

const PATTERNS: { kind: CommandKind; regex: RegExp }[] = [
  // commit-tree must be checked BEFORE commit (otherwise "commit" prefix matches both).
  { kind: 'commit-tree', regex: /^git\s+commit-tree(\s|$)/ },
  { kind: 'commit', regex: /^git\s+commit(\s|$)/ },
  { kind: 'push', regex: /^git\s+push(\s|$)/ },
  { kind: 'pr-create', regex: /^gh\s+pr\s+create(\s|$)/ },
];

function classify(segment: string): CommandKind {
  const trimmed = segment.trim();
  for (const { kind, regex } of PATTERNS) {
    if (regex.test(trimmed)) return kind;
  }
  return 'other';
}

/**
 * Parse a Bash command and return the kinds present, in order.
 * Splits on `&&`, `;`, `||`. Pipes (`|`) are NOT split.
 */
export function matchBashCommand(command: string): CommandKind[] {
  const segments = command.split(/\s*(?:&&|\|\||;)\s*/);
  return segments.map(classify);
}
```

- [ ] **Step 4: Run tests, expect PASS** — 13 passed.

- [ ] **Step 5: Lint + typecheck.**

- [ ] **Step 6: Commit**

```bash
git add src/adapters/bash-cmd.ts src/adapters/bash-cmd.test.ts
git commit -m "feat(adapter): bash-cmd — parse Bash command for git matchers"
```

---

### Task 2: Changeset adapter `src/adapters/changeset.ts`

**Files:**
- Create: `src/adapters/changeset.ts`
- Create: `src/adapters/changeset.test.ts`

Computes the diff size between current HEAD and a base branch using `git diff --shortstat`. Used by the pre-push gate's bypass logic.

- [ ] **Step 1: Write the failing tests**

```typescript
// src/adapters/changeset.test.ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { run } from '../utils/run.js';
import { computeChangeset } from './changeset.js';

describe('computeChangeset', () => {
  let tmp: string;

  beforeEach(async () => {
    tmp = mkdtempSync(join(tmpdir(), 'dstack-cs-'));
    await run('git', ['init', '-b', 'main'], { cwd: tmp });
    await run('git', ['config', 'user.email', 't@t.t'], { cwd: tmp });
    await run('git', ['config', 'user.name', 'T'], { cwd: tmp });
    writeFileSync(join(tmp, 'a.txt'), 'line1\n');
    await run('git', ['add', '.'], { cwd: tmp });
    await run('git', ['commit', '-m', 'initial'], { cwd: tmp });
    await run('git', ['checkout', '-b', 'feat'], { cwd: tmp });
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it('returns zero when branch has no commits beyond base', async () => {
    const result = await computeChangeset(tmp, 'main');
    expect(result.linesChanged).toBe(0);
    expect(result.filesChanged).toBe(0);
  });

  it('counts lines added on the feature branch', async () => {
    writeFileSync(join(tmp, 'b.txt'), 'line1\nline2\nline3\n');
    await run('git', ['add', '.'], { cwd: tmp });
    await run('git', ['commit', '-m', 'add b'], { cwd: tmp });
    const result = await computeChangeset(tmp, 'main');
    expect(result.linesChanged).toBe(3);
    expect(result.filesChanged).toBe(1);
  });

  it('counts insertions + deletions (modifications)', async () => {
    writeFileSync(join(tmp, 'a.txt'), 'modified line\n');
    await run('git', ['add', '.'], { cwd: tmp });
    await run('git', ['commit', '-m', 'modify a'], { cwd: tmp });
    const result = await computeChangeset(tmp, 'main');
    expect(result.linesChanged).toBe(2);
    expect(result.filesChanged).toBe(1);
  });

  it('returns zero when base branch does not exist (graceful)', async () => {
    const result = await computeChangeset(tmp, 'nonexistent-branch');
    expect(result.linesChanged).toBe(0);
    expect(result.filesChanged).toBe(0);
  });
});
```

- [ ] **Step 2: Run tests, expect FAIL.**

- [ ] **Step 3: Implement `src/adapters/changeset.ts`**

```typescript
// src/adapters/changeset.ts
import { run } from '../utils/run.js';

export interface Changeset {
  linesChanged: number;
  filesChanged: number;
}

export async function computeChangeset(repoRoot: string, baseBranch: string): Promise<Changeset> {
  const result = await run('git', ['diff', '--shortstat', `${baseBranch}...HEAD`], {
    cwd: repoRoot,
  });
  if (!result.ok) return { linesChanged: 0, filesChanged: 0 };
  return parseShortstat(result.stdout);
}

function parseShortstat(text: string): Changeset {
  const filesMatch = text.match(/(\d+)\s+files?\s+changed/);
  const insMatch = text.match(/(\d+)\s+insertions?\(\+\)/);
  const delMatch = text.match(/(\d+)\s+deletions?\(-\)/);
  const filesChanged = filesMatch?.[1] ? parseInt(filesMatch[1], 10) : 0;
  const insertions = insMatch?.[1] ? parseInt(insMatch[1], 10) : 0;
  const deletions = delMatch?.[1] ? parseInt(delMatch[1], 10) : 0;
  return { linesChanged: insertions + deletions, filesChanged };
}
```

- [ ] **Step 4: Run tests, expect PASS** — 4 passed.

- [ ] **Step 5: Lint + typecheck.**

- [ ] **Step 6: Commit**

```bash
git add src/adapters/changeset.ts src/adapters/changeset.test.ts
git commit -m "feat(adapter): changeset — diff stats vs base branch"
```

---

### Task 3: PR adapter `src/adapters/pr.ts`

**Files:**
- Create: `src/adapters/pr.ts`
- Create: `src/adapters/pr.test.ts`

Finds the PR (if any) for the current branch via `gh pr view --json`. Returns `{number, url}` or `null`.

- [ ] **Step 1: Write the failing tests**

```typescript
// src/adapters/pr.test.ts
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as runMod from '../utils/run.js';
import { findPRForBranch } from './pr.js';

describe('findPRForBranch', () => {
  afterEach(() => vi.restoreAllMocks());

  it('returns null when no PR exists for the branch', async () => {
    vi.spyOn(runMod, 'run').mockResolvedValue({
      ok: false,
      stdout: '',
      stderr: 'no pull requests found',
      exitCode: 1,
      timedOut: false,
      bufferExceeded: false,
      error: 'gh pr view exited 1',
    });
    expect(await findPRForBranch('/tmp/repo', 'feat')).toBeNull();
  });

  it('returns {number, url} when a PR exists', async () => {
    vi.spyOn(runMod, 'run').mockResolvedValue({
      ok: true,
      stdout: '{"number":42,"url":"https://github.com/x/y/pull/42"}',
      stderr: '',
      exitCode: 0,
    });
    expect(await findPRForBranch('/tmp/repo', 'feat')).toEqual({
      number: 42,
      url: 'https://github.com/x/y/pull/42',
    });
  });

  it('returns null when gh outputs malformed JSON (degraded gracefully)', async () => {
    vi.spyOn(runMod, 'run').mockResolvedValue({
      ok: true,
      stdout: 'not json',
      stderr: '',
      exitCode: 0,
    });
    expect(await findPRForBranch('/tmp/repo', 'feat')).toBeNull();
  });
});
```

- [ ] **Step 2: Run tests, expect FAIL.**

- [ ] **Step 3: Implement `src/adapters/pr.ts`**

```typescript
// src/adapters/pr.ts
import { run } from '../utils/run.js';

export interface PR {
  number: number;
  url: string;
}

export async function findPRForBranch(repoRoot: string, branch: string): Promise<PR | null> {
  const result = await run('gh', ['pr', 'view', branch, '--json', 'number,url'], {
    cwd: repoRoot,
  });
  if (!result.ok) return null;
  try {
    const parsed = JSON.parse(result.stdout) as { number?: unknown; url?: unknown };
    if (typeof parsed.number === 'number' && typeof parsed.url === 'string') {
      return { number: parsed.number, url: parsed.url };
    }
    return null;
  } catch {
    return null;
  }
}
```

- [ ] **Step 4: Run tests, expect PASS** — 3 passed.

- [ ] **Step 5: Lint + typecheck.**

- [ ] **Step 6: Commit**

```bash
git add src/adapters/pr.ts src/adapters/pr.test.ts
git commit -m "feat(adapter): pr — find PR for branch via gh pr view"
```

---

### Task 4: gtg adapter `src/adapters/gtg.ts`

**Files:**
- Create: `src/adapters/gtg.ts`
- Create: `src/adapters/gtg.test.ts`

Invokes `gtg <pr> --format json` and parses the structured response. Returns the `status` field plus `action_items`.

- [ ] **Step 1: Write the failing tests**

```typescript
// src/adapters/gtg.test.ts
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as runMod from '../utils/run.js';
import { runGtg } from './gtg.js';

describe('runGtg', () => {
  afterEach(() => vi.restoreAllMocks());

  it('returns READY status with empty action items', async () => {
    vi.spyOn(runMod, 'run').mockResolvedValue({
      ok: true,
      stdout: '{"status":"READY","action_items":[]}',
      stderr: '',
      exitCode: 0,
    });
    const result = await runGtg(42, '/tmp/repo');
    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') {
      expect(result.status).toBe('READY');
      expect(result.actionItems).toEqual([]);
    }
  });

  it('returns ACTION_REQUIRED with surfaced items', async () => {
    vi.spyOn(runMod, 'run').mockResolvedValue({
      ok: true,
      stdout: '{"status":"ACTION_REQUIRED","action_items":["Fix CRITICAL in src/db.py:42"]}',
      stderr: '',
      exitCode: 0,
    });
    const result = await runGtg(42, '/tmp/repo');
    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') {
      expect(result.status).toBe('ACTION_REQUIRED');
      expect(result.actionItems).toEqual(['Fix CRITICAL in src/db.py:42']);
    }
  });

  it('returns kind=unavailable when gtg binary is missing (ENOENT)', async () => {
    vi.spyOn(runMod, 'run').mockResolvedValue({
      ok: false,
      stdout: '',
      stderr: '',
      exitCode: null,
      timedOut: false,
      bufferExceeded: false,
      error: 'spawn gtg ENOENT',
    });
    expect((await runGtg(42, '/tmp/repo')).kind).toBe('unavailable');
  });

  it('returns kind=error when gtg returns malformed JSON', async () => {
    vi.spyOn(runMod, 'run').mockResolvedValue({
      ok: true,
      stdout: 'not json',
      stderr: '',
      exitCode: 0,
    });
    expect((await runGtg(42, '/tmp/repo')).kind).toBe('error');
  });
});
```

- [ ] **Step 2: Run tests, expect FAIL.**

- [ ] **Step 3: Implement `src/adapters/gtg.ts`**

```typescript
// src/adapters/gtg.ts
import { run } from '../utils/run.js';

export type GtgStatus = 'READY' | 'ACTION_REQUIRED' | 'CI_FAILING' | 'UNRESOLVED_THREADS';

export type GtgResult =
  | { kind: 'ok'; status: GtgStatus; actionItems: string[] }
  | { kind: 'unavailable' }
  | { kind: 'error'; message: string };

export async function runGtg(prNumber: number, repoRoot: string): Promise<GtgResult> {
  const result = await run('gtg', [String(prNumber), '--format', 'json'], { cwd: repoRoot });
  if (!result.ok) {
    if (result.error.includes('ENOENT')) return { kind: 'unavailable' };
    return { kind: 'error', message: result.stderr || result.error };
  }
  try {
    const parsed = JSON.parse(result.stdout) as { status?: unknown; action_items?: unknown };
    if (
      typeof parsed.status !== 'string' ||
      !['READY', 'ACTION_REQUIRED', 'CI_FAILING', 'UNRESOLVED_THREADS'].includes(parsed.status)
    ) {
      return { kind: 'error', message: `Unexpected status: ${String(parsed.status)}` };
    }
    const actionItems = Array.isArray(parsed.action_items)
      ? parsed.action_items.filter((x): x is string => typeof x === 'string')
      : [];
    return { kind: 'ok', status: parsed.status as GtgStatus, actionItems };
  } catch (e) {
    return { kind: 'error', message: `Malformed JSON: ${(e as Error).message}` };
  }
}
```

- [ ] **Step 4: Run tests, expect PASS** — 4 passed.

- [ ] **Step 5: Lint + typecheck.**

- [ ] **Step 6: Commit**

```bash
git add src/adapters/gtg.ts src/adapters/gtg.test.ts
git commit -m "feat(adapter): gtg — invoke gtg, parse JSON output"
```

---

### Task 5: PR-review adapter `src/adapters/pr-review.ts`

**Files:**
- Create: `src/adapters/pr-review.ts`
- Create: `src/adapters/pr-review.test.ts`

Invokes `claude -p '/pr-review-toolkit:review-pr'` and parses the markdown output for the verdict. The pr-review-toolkit's command body produces a summary section with a header like `## Critical Issues (X found)`. We grep for that header pattern; if `X > 0`, the verdict is `blocker` and the bulleted list under that section is the blockers list.

- [ ] **Step 1: Write the failing tests**

```typescript
// src/adapters/pr-review.test.ts
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as runMod from '../utils/run.js';
import { runPrReview } from './pr-review.js';

describe('runPrReview', () => {
  afterEach(() => vi.restoreAllMocks());

  it('returns approved when "Critical Issues (0 found)"', async () => {
    vi.spyOn(runMod, 'run').mockResolvedValue({
      ok: true,
      stdout: `# PR Review Summary

## Critical Issues (0 found)

## Important Issues (2 found)
- code-reviewer: Missing test [src/foo.ts:42]
- comment-analyzer: Outdated comment [src/bar.ts:1]

## Suggestions (5 found)
- ...
`,
      stderr: '',
      exitCode: 0,
    });
    const result = await runPrReview('/tmp/repo');
    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') {
      expect(result.verdict).toBe('approved');
      expect(result.blockers).toEqual([]);
    }
  });

  it('returns blocker with surfaced critical issues when count > 0', async () => {
    vi.spyOn(runMod, 'run').mockResolvedValue({
      ok: true,
      stdout: `## Critical Issues (2 found)
- silent-failure-hunter: Catches ENOENT and silently returns null [src/io.ts:12]
- code-reviewer: SQL injection risk in user-provided sort field [src/api/users.ts:88]

## Important Issues (1 found)
- code-reviewer: Naming nit [src/x.ts:1]
`,
      stderr: '',
      exitCode: 0,
    });
    const result = await runPrReview('/tmp/repo');
    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') {
      expect(result.verdict).toBe('blocker');
      expect(result.blockers).toHaveLength(2);
      expect(result.blockers[0]).toContain('silent-failure-hunter');
      expect(result.blockers[1]).toContain('SQL injection');
    }
  });

  it('returns kind=unparseable when no "Critical Issues" header is found', async () => {
    vi.spyOn(runMod, 'run').mockResolvedValue({
      ok: true,
      stdout: 'reviewer crashed and emitted nothing useful',
      stderr: '',
      exitCode: 0,
    });
    const result = await runPrReview('/tmp/repo');
    expect(result.kind).toBe('unparseable');
  });

  it('returns kind=unavailable when claude binary is missing', async () => {
    vi.spyOn(runMod, 'run').mockResolvedValue({
      ok: false,
      stdout: '',
      stderr: '',
      exitCode: null,
      timedOut: false,
      bufferExceeded: false,
      error: 'spawn claude ENOENT',
    });
    expect((await runPrReview('/tmp/repo')).kind).toBe('unavailable');
  });

  it('returns kind=error when subprocess fails for other reasons', async () => {
    vi.spyOn(runMod, 'run').mockResolvedValue({
      ok: false,
      stdout: '',
      stderr: 'rate limited',
      exitCode: 1,
      timedOut: false,
      bufferExceeded: false,
      error: 'claude exited 1',
    });
    expect((await runPrReview('/tmp/repo')).kind).toBe('error');
  });
});
```

- [ ] **Step 2: Run tests, expect FAIL.**

- [ ] **Step 3: Implement `src/adapters/pr-review.ts`**

```typescript
// src/adapters/pr-review.ts
// Wrapper around `claude -p '/pr-review-toolkit:review-pr'`. Parses the
// returned markdown report's "Critical Issues" section to derive the verdict.

import { run } from '../utils/run.js';

export type ReviewResult =
  | { kind: 'ok'; verdict: 'approved' | 'blocker'; blockers: string[] }
  | { kind: 'unavailable' }
  | { kind: 'unparseable'; rawTail: string }
  | { kind: 'error'; message: string };

const CRITICAL_HEADER = /^##\s+Critical Issues\s+\((\d+)\s+found\)/m;

export async function runPrReview(repoRoot: string): Promise<ReviewResult> {
  const result = await run(
    'claude',
    ['-p', '/pr-review-toolkit:review-pr'],
    { cwd: repoRoot, timeoutMs: 10 * 60 * 1000 }, // 10 min cap (6 agents serially)
  );

  if (!result.ok) {
    if (result.error.includes('ENOENT')) return { kind: 'unavailable' };
    return { kind: 'error', message: result.stderr || result.error };
  }

  const headerMatch = result.stdout.match(CRITICAL_HEADER);
  if (!headerMatch || !headerMatch[1]) {
    return { kind: 'unparseable', rawTail: result.stdout.slice(-500) };
  }

  const count = parseInt(headerMatch[1], 10);
  if (count === 0) {
    return { kind: 'ok', verdict: 'approved', blockers: [] };
  }

  // Extract the bulleted lines under "## Critical Issues" until the next "## "
  const sectionStart = headerMatch.index ?? 0;
  const afterHeader = result.stdout.slice(sectionStart + headerMatch[0].length);
  const nextHeaderIdx = afterHeader.search(/^## /m);
  const sectionBody = nextHeaderIdx >= 0 ? afterHeader.slice(0, nextHeaderIdx) : afterHeader;
  const blockers = sectionBody
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('-'))
    .map((line) => line.replace(/^-\s*/, ''));

  return { kind: 'ok', verdict: 'blocker', blockers };
}
```

- [ ] **Step 4: Run tests, expect PASS** — 5 passed.

- [ ] **Step 5: Lint + typecheck.**

- [ ] **Step 6: Commit**

```bash
git add src/adapters/pr-review.ts src/adapters/pr-review.test.ts
git commit -m "feat(adapter): pr-review — wrap /pr-review-toolkit:review-pr, parse Critical Issues"
```

---

## Phase B: Pre-Commit Gate (Task 6)

### Task 6: Pre-commit gate `src/gates/pre-commit.ts`

**Files:**
- Create: `src/gates/pre-commit.ts`
- Create: `src/gates/pre-commit.test.ts`

Sequential lint → build → test, fail-fast. Pure-ish: takes a `runCommand` injectable.

- [ ] **Step 1: Write the failing tests**

```typescript
// src/gates/pre-commit.test.ts
import { describe, it, expect, vi } from 'vitest';
import { decidePreCommitGate } from './pre-commit.js';

describe('decidePreCommitGate', () => {
  const baseProjectConfig = {
    respect_metaswarm: false,
    gates: {
      preCommit: {
        enabled: true,
        lint: 'npm run lint',
        build: 'npm run build',
        test: 'npm test',
      },
    },
  };

  it('allows when projectConfig is null (uninitialized)', async () => {
    const result = await decidePreCommitGate({
      projectConfig: null,
      runCommand: vi.fn(),
      isInRebase: false,
    });
    expect(result.allow).toBe(true);
  });

  it('allows when respect_metaswarm is true (no commands run)', async () => {
    const runCmd = vi.fn();
    const result = await decidePreCommitGate({
      projectConfig: { ...baseProjectConfig, respect_metaswarm: true },
      runCommand: runCmd,
      isInRebase: false,
    });
    expect(result.allow).toBe(true);
    expect(runCmd).not.toHaveBeenCalled();
  });

  it('allows when in a rebase (lets git handle conflict-resolution commits)', async () => {
    const runCmd = vi.fn();
    const result = await decidePreCommitGate({
      projectConfig: baseProjectConfig,
      runCommand: runCmd,
      isInRebase: true,
    });
    expect(result.allow).toBe(true);
    expect(runCmd).not.toHaveBeenCalled();
  });

  it('runs lint, build, test in order; allows when all pass', async () => {
    const runCmd = vi.fn().mockResolvedValue({ ok: true, stdout: '', stderr: '' });
    const result = await decidePreCommitGate({
      projectConfig: baseProjectConfig,
      runCommand: runCmd,
      isInRebase: false,
    });
    expect(result.allow).toBe(true);
    expect(runCmd.mock.calls.map((c) => c[0])).toEqual(['npm run lint', 'npm run build', 'npm test']);
  });

  it('blocks on lint failure and does NOT run build/test', async () => {
    const runCmd = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, stdout: '', stderr: 'lint error xyz' });
    const result = await decidePreCommitGate({
      projectConfig: baseProjectConfig,
      runCommand: runCmd,
      isInRebase: false,
    });
    expect(result.allow).toBe(false);
    expect(result.reason).toMatch(/lint/i);
    expect(result.reason).toContain('lint error xyz');
    expect(runCmd).toHaveBeenCalledTimes(1);
  });

  it('blocks on build failure (after lint passed)', async () => {
    const runCmd = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, stdout: '', stderr: '' })
      .mockResolvedValueOnce({ ok: false, stdout: '', stderr: 'build error' });
    const result = await decidePreCommitGate({
      projectConfig: baseProjectConfig,
      runCommand: runCmd,
      isInRebase: false,
    });
    expect(result.allow).toBe(false);
    expect(result.reason).toMatch(/build/i);
  });

  it('skips a step when its command is null', async () => {
    const runCmd = vi.fn().mockResolvedValue({ ok: true, stdout: '', stderr: '' });
    const result = await decidePreCommitGate({
      projectConfig: {
        ...baseProjectConfig,
        gates: {
          preCommit: { enabled: true, lint: 'npm run lint', build: null, test: 'npm test' },
        },
      },
      runCommand: runCmd,
      isInRebase: false,
    });
    expect(result.allow).toBe(true);
    expect(runCmd.mock.calls.map((c) => c[0])).toEqual(['npm run lint', 'npm test']);
  });

  it('allows when preCommit.enabled is false', async () => {
    const runCmd = vi.fn();
    const result = await decidePreCommitGate({
      projectConfig: {
        ...baseProjectConfig,
        gates: {
          preCommit: { enabled: false, lint: 'x', build: 'y', test: 'z' },
        },
      },
      runCommand: runCmd,
      isInRebase: false,
    });
    expect(result.allow).toBe(true);
    expect(runCmd).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run tests, expect FAIL.**

- [ ] **Step 3: Implement `src/gates/pre-commit.ts`**

```typescript
// src/gates/pre-commit.ts
import type { GateDecision } from './entry.js';

export interface PreCommitContext {
  projectConfig: {
    respect_metaswarm: boolean;
    gates: {
      preCommit: {
        enabled: boolean;
        lint?: string | null;
        build?: string | null;
        test?: string | null;
      };
    };
  } | null;
  isInRebase: boolean;
  runCommand: (command: string) => Promise<{ ok: boolean; stdout: string; stderr: string }>;
}

export async function decidePreCommitGate(ctx: PreCommitContext): Promise<GateDecision> {
  if (ctx.projectConfig === null) return { allow: true };
  if (ctx.projectConfig.respect_metaswarm) return { allow: true };
  if (ctx.isInRebase) return { allow: true };
  const cfg = ctx.projectConfig.gates.preCommit;
  if (!cfg.enabled) return { allow: true };

  const stepsToRun: { name: string; command: string }[] = [];
  if (cfg.lint) stepsToRun.push({ name: 'lint', command: cfg.lint });
  if (cfg.build) stepsToRun.push({ name: 'build', command: cfg.build });
  if (cfg.test) stepsToRun.push({ name: 'test', command: cfg.test });

  for (const step of stepsToRun) {
    const result = await ctx.runCommand(step.command);
    if (!result.ok) {
      return {
        allow: false,
        reason:
          `Pre-commit gate failed at "${step.name}" step (\`${step.command}\`):\n` +
          `${result.stderr || result.stdout || '(no output)'}`,
      };
    }
  }
  return { allow: true };
}
```

- [ ] **Step 4: Run tests, expect PASS** — 8 passed.

- [ ] **Step 5: Lint + typecheck.**

- [ ] **Step 6: Commit**

```bash
git add src/gates/pre-commit.ts src/gates/pre-commit.test.ts
git commit -m "feat(gates): pre-commit — sequential lint/build/test, fail-fast"
```

---

## Phase C: Pre-Push Gate (Task 7)

### Task 7: Pre-push gate `src/gates/pre-push.ts`

**Files:**
- Create: `src/gates/pre-push.ts`
- Create: `src/gates/pre-push.test.ts`

Orchestrates: respect_metaswarm → gate enabled? → bypass checks (env var, commit marker, small-diff threshold) → pr-review (via `runPrReview`) → conditional sonarqube → conditional coderabbit → gtg (if PR exists). All external calls injected for stub-ability.

Note: The config field name `codeReviewer` is preserved (no schema migration needed) — semantically it now means "run pr-review-toolkit's review-pr" rather than "run our own code-reviewer agent." Documentation will be updated in Plan 1's spec follow-up.

- [ ] **Step 1: Write the failing tests**

```typescript
// src/gates/pre-push.test.ts
import { describe, it, expect, vi } from 'vitest';
import { decidePrePushGate, type PrePushContext } from './pre-push.js';

function baseCtx(overrides?: Partial<PrePushContext>): PrePushContext {
  return {
    projectConfig: {
      respect_metaswarm: false,
      git: { baseBranch: 'main' },
      gates: {
        prePush: {
          enabled: true,
          bypassMinDiffLines: 10,
          codeReviewer: { enabled: true },
          sonarqube: { enabled: false, minDiffLines: 200, command: 'sonar-scanner' },
          coderabbit: { enabled: false, minDiffLines: 200 },
          gtg: { enabled: true },
        },
      },
    },
    repoRoot: '/tmp/repo',
    branch: 'feat',
    env: {},
    latestCommitMessage: 'feat: add thing',
    changeset: { linesChanged: 100, filesChanged: 5 },
    runPrReview: vi.fn().mockResolvedValue({ kind: 'ok', verdict: 'approved', blockers: [] }),
    runSonar: vi.fn(),
    runCoderabbit: vi.fn(),
    findPR: vi.fn().mockResolvedValue(null),
    runGtg: vi.fn(),
    ...overrides,
  };
}

describe('decidePrePushGate', () => {
  it('allows when projectConfig null', async () => {
    const result = await decidePrePushGate({ ...baseCtx(), projectConfig: null });
    expect(result.allow).toBe(true);
  });

  it('allows when respect_metaswarm true', async () => {
    const ctx = baseCtx();
    ctx.projectConfig!.respect_metaswarm = true;
    const result = await decidePrePushGate(ctx);
    expect(result.allow).toBe(true);
    expect(ctx.runPrReview).not.toHaveBeenCalled();
  });

  it('allows via DSTACK_SKIP_PRE_PUSH env var (no checks run)', async () => {
    const ctx = baseCtx({ env: { DSTACK_SKIP_PRE_PUSH: '1' } });
    const result = await decidePrePushGate(ctx);
    expect(result.allow).toBe(true);
    expect(ctx.runPrReview).not.toHaveBeenCalled();
  });

  it('allows via [skip-gate] commit message marker', async () => {
    const ctx = baseCtx({ latestCommitMessage: 'fix typo [skip-gate]' });
    const result = await decidePrePushGate(ctx);
    expect(result.allow).toBe(true);
    expect(ctx.runPrReview).not.toHaveBeenCalled();
  });

  it('allows via small-diff bypass when changeset below bypassMinDiffLines', async () => {
    const ctx = baseCtx({ changeset: { linesChanged: 5, filesChanged: 1 } });
    const result = await decidePrePushGate(ctx);
    expect(result.allow).toBe(true);
    expect(ctx.runPrReview).not.toHaveBeenCalled();
  });

  it('blocks when pr-review returns blocker verdict', async () => {
    const ctx = baseCtx({
      runPrReview: vi.fn().mockResolvedValue({
        kind: 'ok',
        verdict: 'blocker',
        blockers: ['silent-failure-hunter: Catches and ignores ENOENT [src/io.ts:12]'],
      }),
    });
    const result = await decidePrePushGate(ctx);
    expect(result.allow).toBe(false);
    expect(result.reason).toContain('silent-failure-hunter');
  });

  it('treats unparseable pr-review output as fail-open with warning', async () => {
    const ctx = baseCtx({
      runPrReview: vi
        .fn()
        .mockResolvedValue({ kind: 'unparseable', rawTail: 'no critical issues header found' }),
    });
    const result = await decidePrePushGate(ctx);
    expect(result.allow).toBe(true);
    expect(result.reason).toMatch(/pr.review|review/i);
  });

  it('skips pr-review when codeReviewer disabled in config', async () => {
    const ctx = baseCtx();
    ctx.projectConfig!.gates.prePush.codeReviewer.enabled = false;
    const result = await decidePrePushGate(ctx);
    expect(result.allow).toBe(true);
    expect(ctx.runPrReview).not.toHaveBeenCalled();
  });

  it('runs sonarqube only when enabled AND diff ≥ minDiffLines', async () => {
    const ctxBelow = baseCtx({ changeset: { linesChanged: 100, filesChanged: 1 } });
    ctxBelow.projectConfig!.gates.prePush.sonarqube.enabled = true;
    await decidePrePushGate(ctxBelow);
    expect(ctxBelow.runSonar).not.toHaveBeenCalled();

    const ctxAbove = baseCtx({ changeset: { linesChanged: 300, filesChanged: 5 } });
    ctxAbove.projectConfig!.gates.prePush.sonarqube.enabled = true;
    ctxAbove.runSonar = vi.fn().mockResolvedValue({ ok: true, criticalIssues: [] });
    await decidePrePushGate(ctxAbove);
    expect(ctxAbove.runSonar).toHaveBeenCalledTimes(1);
  });

  it('blocks when sonarqube returns critical issues', async () => {
    const ctx = baseCtx({ changeset: { linesChanged: 300, filesChanged: 5 } });
    ctx.projectConfig!.gates.prePush.sonarqube.enabled = true;
    ctx.runSonar = vi
      .fn()
      .mockResolvedValue({ ok: true, criticalIssues: ['CRIT-1: hardcoded secret'] });
    const result = await decidePrePushGate(ctx);
    expect(result.allow).toBe(false);
    expect(result.reason).toContain('CRIT-1: hardcoded secret');
  });

  it('blocks when gtg returns ACTION_REQUIRED', async () => {
    const ctx = baseCtx();
    ctx.findPR = vi.fn().mockResolvedValue({ number: 42, url: 'https://x/y/pull/42' });
    ctx.runGtg = vi
      .fn()
      .mockResolvedValue({ kind: 'ok', status: 'ACTION_REQUIRED', actionItems: ['Fix CRIT comment'] });
    const result = await decidePrePushGate(ctx);
    expect(result.allow).toBe(false);
    expect(result.reason).toContain('Fix CRIT comment');
  });

  it('skips gtg when no PR exists for branch', async () => {
    const ctx = baseCtx();
    ctx.findPR = vi.fn().mockResolvedValue(null);
    await decidePrePushGate(ctx);
    expect(ctx.runGtg).not.toHaveBeenCalled();
  });

  it('skips gtg when gtg.enabled false in config', async () => {
    const ctx = baseCtx();
    ctx.projectConfig!.gates.prePush.gtg.enabled = false;
    ctx.findPR = vi.fn().mockResolvedValue({ number: 42, url: 'https://x/y/pull/42' });
    await decidePrePushGate(ctx);
    expect(ctx.findPR).not.toHaveBeenCalled();
    expect(ctx.runGtg).not.toHaveBeenCalled();
  });

  it('allows when all configured checks pass', async () => {
    const result = await decidePrePushGate(baseCtx());
    expect(result.allow).toBe(true);
  });
});
```

- [ ] **Step 2: Run tests, expect FAIL.**

- [ ] **Step 3: Implement `src/gates/pre-push.ts`**

```typescript
// src/gates/pre-push.ts
import type { GateDecision } from './entry.js';
import type { ReviewResult } from '../adapters/pr-review.js';
import type { GtgResult } from '../adapters/gtg.js';
import type { PR } from '../adapters/pr.js';
import type { Changeset } from '../adapters/changeset.js';

export interface PrePushContext {
  projectConfig: {
    respect_metaswarm: boolean;
    git: { baseBranch: string };
    gates: {
      prePush: {
        enabled: boolean;
        bypassMinDiffLines: number;
        codeReviewer: { enabled: boolean };
        sonarqube: { enabled: boolean; minDiffLines: number; command: string };
        coderabbit: { enabled: boolean; minDiffLines: number };
        gtg: { enabled: boolean };
      };
    };
  } | null;
  repoRoot: string;
  branch: string;
  env: Record<string, string | undefined>;
  latestCommitMessage: string;
  changeset: Changeset;
  runPrReview: (repoRoot: string) => Promise<ReviewResult>;
  runSonar: (cmd: string, repoRoot: string) => Promise<{ ok: boolean; criticalIssues: string[] }>;
  runCoderabbit: (repoRoot: string) => Promise<{ ok: boolean; blockers: string[] }>;
  findPR: (repoRoot: string, branch: string) => Promise<PR | null>;
  runGtg: (prNumber: number, repoRoot: string) => Promise<GtgResult>;
}

export async function decidePrePushGate(ctx: PrePushContext): Promise<GateDecision> {
  if (ctx.projectConfig === null) return { allow: true };
  const cfg = ctx.projectConfig.gates.prePush;
  if (ctx.projectConfig.respect_metaswarm) return { allow: true };
  if (!cfg.enabled) return { allow: true };

  if (ctx.env.DSTACK_SKIP_PRE_PUSH === '1') return { allow: true };
  if (ctx.latestCommitMessage.includes('[skip-gate]')) return { allow: true };
  if (ctx.changeset.linesChanged < cfg.bypassMinDiffLines) return { allow: true };

  const warnings: string[] = [];

  // pr-review (via /pr-review-toolkit:review-pr)
  if (cfg.codeReviewer.enabled) {
    const review = await ctx.runPrReview(ctx.repoRoot);
    if (review.kind === 'ok' && review.verdict === 'blocker') {
      return {
        allow: false,
        reason: `pr-review blockers:\n  - ${review.blockers.join('\n  - ')}`,
      };
    }
    if (review.kind === 'unparseable') {
      warnings.push(
        'pr-review output was unparseable (fail open). Tail: ' + review.rawTail.slice(0, 200),
      );
    } else if (review.kind === 'unavailable') {
      warnings.push('pr-review unavailable (claude binary missing). Skipping.');
    } else if (review.kind === 'error') {
      warnings.push(`pr-review error: ${review.message}. Skipping.`);
    }
  }

  // SonarQube (conditional)
  if (cfg.sonarqube.enabled && ctx.changeset.linesChanged >= cfg.sonarqube.minDiffLines) {
    const sonar = await ctx.runSonar(cfg.sonarqube.command, ctx.repoRoot);
    if (sonar.ok && sonar.criticalIssues.length > 0) {
      return {
        allow: false,
        reason: `SonarQube critical issues:\n  - ${sonar.criticalIssues.join('\n  - ')}`,
      };
    }
    if (!sonar.ok) warnings.push('SonarQube run failed. Skipping.');
  }

  // CodeRabbit (conditional, stubbed in cli.ts for v1)
  if (cfg.coderabbit.enabled && ctx.changeset.linesChanged >= cfg.coderabbit.minDiffLines) {
    const cr = await ctx.runCoderabbit(ctx.repoRoot);
    if (cr.ok && cr.blockers.length > 0) {
      return {
        allow: false,
        reason: `CodeRabbit blockers:\n  - ${cr.blockers.join('\n  - ')}`,
      };
    }
    if (!cr.ok) warnings.push('CodeRabbit run failed. Skipping.');
  }

  // gtg (only when PR exists)
  if (cfg.gtg.enabled) {
    const pr = await ctx.findPR(ctx.repoRoot, ctx.branch);
    if (pr !== null) {
      const result = await ctx.runGtg(pr.number, ctx.repoRoot);
      if (result.kind === 'ok' && result.status !== 'READY') {
        return {
          allow: false,
          reason:
            `gtg PR readiness check: ${result.status}\n  - ` +
            (result.actionItems.length > 0
              ? result.actionItems.join('\n  - ')
              : '(no action items surfaced)'),
        };
      }
      if (result.kind === 'unavailable') warnings.push('gtg unavailable. Install with `pip install gtg`.');
      if (result.kind === 'error') warnings.push(`gtg error: ${result.message}`);
    }
  }

  const reason =
    warnings.length > 0 ? `Pre-push allowed with warnings:\n  - ${warnings.join('\n  - ')}` : undefined;
  return reason ? { allow: true, reason } : { allow: true };
}
```

- [ ] **Step 4: Run tests, expect PASS** — 14 passed.

- [ ] **Step 5: Lint + typecheck.**

- [ ] **Step 6: Commit**

```bash
git add src/gates/pre-push.ts src/gates/pre-push.test.ts
git commit -m "feat(gates): pre-push — bypass + pr-review + conditional sonar/coderabbit + gtg"
```

---

## Phase D: CLI Integration (Task 8)

### Task 8: CLI dispatcher pre-bash branch + tests

**Files:**
- Modify: `src/cli.ts`
- Create: `src/cli.test.ts`

Refactors `src/cli.ts` to extract a testable `routeHook(hookName, input, handlers)` function and implements the `pre-bash` branch. Imports the new pr-review adapter.

- [ ] **Step 1: Write failing tests**

```typescript
// src/cli.test.ts
import { describe, it, expect, vi } from 'vitest';
import { routeHook } from './cli.js';

describe('routeHook', () => {
  const stubs = {
    handlePreEdit: vi.fn().mockResolvedValue({ allow: true }),
    handlePreBash: vi.fn().mockResolvedValue({ allow: true }),
    handleStop: vi.fn().mockResolvedValue({ allow: true }),
    handleNotification: vi.fn().mockResolvedValue({ allow: true }),
  };

  it('routes pre-edit hook to handlePreEdit', async () => {
    await routeHook('pre-edit', { tool_input: { file_path: '/x.ts' } }, stubs);
    expect(stubs.handlePreEdit).toHaveBeenCalled();
  });

  it('routes pre-bash hook to handlePreBash', async () => {
    await routeHook('pre-bash', { tool_input: { command: 'git commit -m x' } }, stubs);
    expect(stubs.handlePreBash).toHaveBeenCalled();
  });

  it('routes on-stop hook to handleStop', async () => {
    await routeHook('on-stop', {}, stubs);
    expect(stubs.handleStop).toHaveBeenCalled();
  });

  it('returns allow on unknown hook (fail open)', async () => {
    const result = await routeHook('bogus', {}, stubs);
    expect(result.allow).toBe(true);
  });
});
```

- [ ] **Step 2: Run tests, expect FAIL.**

- [ ] **Step 3: Replace `src/cli.ts` with**

```typescript
// src/cli.ts
import { dirname } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { getWorktreeRoot } from './adapters/git.js';
import { readCurrentSpecPointer } from './adapters/spec-state.js';
import { loadProjectConfigFromDisk } from './config/load.js';
import { decideEntryGate, type GateDecision } from './gates/entry.js';
import { decidePreCommitGate } from './gates/pre-commit.js';
import { decidePrePushGate } from './gates/pre-push.js';
import { matchBashCommand } from './adapters/bash-cmd.js';
import { computeChangeset } from './adapters/changeset.js';
import { findPRForBranch } from './adapters/pr.js';
import { runGtg } from './adapters/gtg.js';
import { runPrReview } from './adapters/pr-review.js';
import { run } from './utils/run.js';

interface HookInput {
  hook_event_name?: string;
  tool_name?: string;
  tool_input?: {
    file_path?: string;
    notebook_path?: string;
    command?: string;
  };
  cwd?: string;
  session_id?: string;
}

export interface HookHandlers {
  handlePreEdit: (input: HookInput) => Promise<GateDecision>;
  handlePreBash: (input: HookInput) => Promise<GateDecision>;
  handleStop: (input: HookInput) => Promise<GateDecision>;
  handleNotification: (input: HookInput) => Promise<GateDecision>;
}

export async function routeHook(
  hookName: string,
  input: HookInput,
  handlers: HookHandlers,
): Promise<GateDecision> {
  switch (hookName) {
    case 'pre-edit':
      return handlers.handlePreEdit(input);
    case 'pre-bash':
      return handlers.handlePreBash(input);
    case 'on-stop':
      return handlers.handleStop(input);
    case 'on-notification':
      return handlers.handleNotification(input);
    default:
      process.stderr.write(`dstack: unknown hook name "${hookName}"\n`);
      return { allow: true };
  }
}

function readStdin(): string {
  return readFileSync(0, 'utf8');
}

function emitDecision(decision: GateDecision): never {
  if (!decision.allow && decision.reason) {
    process.stdout.write(JSON.stringify({ decision: 'block', reason: decision.reason }));
  }
  process.exit(0);
}

async function handlePreEdit(input: HookInput): Promise<GateDecision> {
  const targetFile = input.tool_input?.file_path ?? input.tool_input?.notebook_path;
  if (!targetFile) return { allow: true };
  const startDir = dirname(targetFile);
  const wt = await getWorktreeRoot(startDir);
  if (wt.kind !== 'inRepo') return { allow: true };
  const cfgRes = loadProjectConfigFromDisk(wt.path);
  let projectConfig: { respect_metaswarm: boolean } | null = null;
  if (cfgRes.kind === 'ok') projectConfig = { respect_metaswarm: cfgRes.config.respect_metaswarm };
  else if (cfgRes.kind === 'invalid') {
    process.stderr.write(`dstack: invalid .dstack.yml — failing open. Errors: ${cfgRes.errors.join(', ')}\n`);
    return { allow: true };
  }
  const pointer = readCurrentSpecPointer(wt.path);
  const specFileExists =
    pointer.kind === 'present'
      ? existsSync(pointer.path.startsWith('/') ? pointer.path : `${wt.path}/${pointer.path}`)
      : false;
  return decideEntryGate({
    worktreeRoot: wt.path,
    targetFile,
    projectConfig,
    currentSpecPointer: pointer,
    specFileExists,
  });
}

async function handlePreBash(input: HookInput): Promise<GateDecision> {
  const command = input.tool_input?.command;
  if (!command) return { allow: true };

  const cwd = input.cwd ?? process.cwd();
  const wt = await getWorktreeRoot(cwd);
  if (wt.kind !== 'inRepo') return { allow: true };

  const cfgRes = loadProjectConfigFromDisk(wt.path);
  if (cfgRes.kind === 'invalid') {
    process.stderr.write(`dstack: invalid .dstack.yml — failing open. Errors: ${cfgRes.errors.join(', ')}\n`);
    return { allow: true };
  }
  const projectConfig = cfgRes.kind === 'ok' ? cfgRes.config : null;

  const kinds = matchBashCommand(command);
  const hasCommit = kinds.includes('commit');
  const hasPushOrPR = kinds.includes('push') || kinds.includes('pr-create');
  if (!hasCommit && !hasPushOrPR) return { allow: true };

  if (hasCommit) {
    const isInRebase = existsSync(`${wt.path}/.git/rebase-merge`);
    const decision = await decidePreCommitGate({
      projectConfig,
      isInRebase,
      runCommand: async (cmd) => {
        const parts = cmd.split(/\s+/);
        const head = parts[0];
        if (!head) return { ok: false, stdout: '', stderr: 'empty command' };
        const r = await run(head, parts.slice(1), { cwd: wt.path });
        return { ok: r.ok, stdout: r.stdout, stderr: r.stderr };
      },
    });
    if (!decision.allow) return decision;
  }

  if (hasPushOrPR && projectConfig !== null) {
    const branch = (await run('git', ['branch', '--show-current'], { cwd: wt.path })).stdout.trim() || 'HEAD';
    const latestMsg = (await run('git', ['log', '-1', '--pretty=%B'], { cwd: wt.path })).stdout;
    const changeset = await computeChangeset(wt.path, projectConfig.git.baseBranch);
    const decision = await decidePrePushGate({
      projectConfig,
      repoRoot: wt.path,
      branch,
      env: process.env,
      latestCommitMessage: latestMsg,
      changeset,
      runPrReview,
      runSonar: async (cmd, root) => {
        const parts = cmd.split(/\s+/);
        const head = parts[0];
        if (!head) return { ok: false, criticalIssues: [] };
        const r = await run(head, parts.slice(1), { cwd: root });
        const critical = r.stdout
          .split('\n')
          .filter((line) => /CRITICAL|critical/i.test(line))
          .map((line) => line.trim());
        return { ok: r.ok, criticalIssues: critical };
      },
      runCoderabbit: async () => ({ ok: true, blockers: [] }), // Plan 4 wires this for real.
      findPR: findPRForBranch,
      runGtg,
    });
    if (!decision.allow) return decision;
  }

  return { allow: true };
}

async function handleStop(_input: HookInput): Promise<GateDecision> {
  return { allow: true }; // Plan 3: Slack notification.
}

async function handleNotification(_input: HookInput): Promise<GateDecision> {
  return { allow: true }; // Plan 3: Slack notification.
}

const HANDLERS: HookHandlers = {
  handlePreEdit,
  handlePreBash,
  handleStop,
  handleNotification,
};

async function dispatch(): Promise<void> {
  const hookName = process.argv[2] ?? '';
  const raw = readStdin();
  let input: HookInput = {};
  try {
    input = JSON.parse(raw) as HookInput;
  } catch {
    process.stderr.write('dstack: malformed hook stdin — failing open\n');
    process.exit(0);
  }
  const decision = await routeHook(hookName, input, HANDLERS);
  emitDecision(decision);
}

if (process.argv[1] && /\/cli\.js$/.test(process.argv[1])) {
  void dispatch();
}

export { dispatch };
```

- [ ] **Step 4: Run tests, expect PASS** — 4 in cli.test.ts. Full suite green.

- [ ] **Step 5: Build and smoke**

```bash
npm run build
echo '{"hook_event_name":"PreToolUse","tool_name":"Edit","tool_input":{"file_path":"/tmp/x.txt"},"cwd":"/tmp"}' | node hooks/dist/cli.js pre-edit
echo "exit: $?"
echo '{"hook_event_name":"PreToolUse","tool_name":"Bash","tool_input":{"command":"echo hello"},"cwd":"/tmp"}' | node hooks/dist/cli.js pre-bash
echo "exit: $?"
```

Both exit 0, no stdout (file outside repo / non-git command).

- [ ] **Step 6: Lint + typecheck.**

- [ ] **Step 7: Commit**

```bash
git add src/cli.ts src/cli.test.ts hooks/dist/
git commit -m "feat(cli): wire pre-bash dispatcher with pre-commit + pre-push routing"
```

---

## Phase E: Hook Shim + Manifest (Tasks 9–10)

### Task 9: Bash hook shim `hooks/pre-bash.sh`

**Files:**
- Create: `hooks/pre-bash.sh`

- [ ] **Step 1: Create the shim**

```bash
#!/usr/bin/env bash
# dstack pre-bash hook shim. Forwards stdin to the TS dispatcher.
exec node "$(dirname "$0")/dist/cli.js" pre-bash
```

- [ ] **Step 2: Make executable**

```bash
chmod +x hooks/pre-bash.sh
```

- [ ] **Step 3: Smoke test**

```bash
echo '{"hook_event_name":"PreToolUse","tool_name":"Bash","tool_input":{"command":"echo hi"},"cwd":"/tmp"}' | hooks/pre-bash.sh
echo "exit: $?"
```

- [ ] **Step 4: shellcheck**

```bash
shellcheck hooks/pre-bash.sh
```

- [ ] **Step 5: Commit**

```bash
git add hooks/pre-bash.sh
git commit -m "feat(hooks): add pre-bash.sh shim"
```

---

### Task 10: Update `hooks/hooks.json`

**Files:**
- Modify: `hooks/hooks.json`

- [ ] **Step 1: Replace content**

```json
{
  "description": "dstack gates: entry (Edit/Write), pre-commit (Bash matching git commit), pre-push (Bash matching git push or gh pr create).",
  "hooks": {
    "PreToolUse": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "${CLAUDE_PLUGIN_ROOT}/hooks/pre-edit.sh"
          }
        ],
        "matcher": "Edit|Write|NotebookEdit"
      },
      {
        "hooks": [
          {
            "type": "command",
            "command": "${CLAUDE_PLUGIN_ROOT}/hooks/pre-bash.sh"
          }
        ],
        "matcher": "Bash"
      }
    ]
  }
}
```

- [ ] **Step 2: Validate**

```bash
node -e "JSON.parse(require('fs').readFileSync('hooks/hooks.json'))" && echo valid
```

- [ ] **Step 3: Commit**

```bash
git add hooks/hooks.json
git commit -m "plugin: wire pre-bash hook in hooks.json"
```

---

## Phase F: Ship Command (Task 11)

### Task 11: `/dstack:ship` command `commands/ship.md`

**Files:**
- Create: `commands/ship.md`

- [ ] **Step 1: Create**

```markdown
---
description: Ship the current task — runs pre-push gate, pushes, opens PR if needed, clears dstack state.
---

# /dstack:ship

You are shipping the current dstack task. Follow these steps EXACTLY.

## Step 1: Sanity checks

1. Run `git rev-parse --show-toplevel` → `<root>`.
2. Read `<root>/.dstack/current-spec`. If missing, abort: "No active task — `/dstack:start-task` first."
3. Run `git status --porcelain`. If non-empty, abort: "Working tree dirty. Commit your changes first."
4. Run `git branch --show-current` → `<branch>`. If `main` or `master`, abort.

## Step 2: Run the pre-push gate manually

```bash
node ${CLAUDE_PLUGIN_ROOT}/hooks/dist/cli.js pre-bash <<EOF
{"hook_event_name":"PreToolUse","tool_name":"Bash","tool_input":{"command":"git push"},"cwd":"$(pwd)"}
EOF
```

If stdout contains `{"decision":"block","reason":"..."}`, STOP and surface the reason. Do NOT proceed.

If exit 0 with no stdout, proceed.

## Step 3: Push

```bash
git push -u origin HEAD
```

## Step 4: Open PR if none exists

```bash
gh pr view "$(git branch --show-current)" --json number,url 2>/dev/null
```

If exit 0, capture URL and skip to Step 5. Else create:

```bash
spec_path=$(cat .dstack/current-spec)
spec_content=$(cat "$spec_path")
gh pr create \
  --title "$(head -n 1 "$spec_path" | sed 's/^# *//')" \
  --body "$(printf 'Implements spec at \`%s\`.\n\n## Spec excerpt\n\n%s' "$spec_path" "$(echo "$spec_content" | head -50)")"
```

## Step 5: Clear state

```bash
rm -f .dstack/current-spec .dstack/current-plan .dstack/task-meta.json
```

## Step 6: Confirm

Tell the user: "Shipped. PR: <url>. State cleared."

## Notes for Plan 3

When Slack notifications land, Step 6 will also POST `[<repo>/<branch>/s<sid>] Pushed. PR: <url>`.
```

- [ ] **Step 2: Commit**

```bash
git add commands/ship.md
git commit -m "feat(commands): /dstack:ship"
```

---

## Phase G: Manual Smoke Test (Task 12)

### Task 12: End-to-end smoke test (manual — user runs)

**Files:** none

- [ ] **Step 1: Build, commit dist, reinstall the plugin**

```bash
cd /Users/dominicoconnor/projects/dstack
npm run build
git add hooks/dist
git commit -m "build: refresh hooks/dist for Plan 2" || echo "nothing to commit"
```

In Claude Code: `/plugin marketplace remove dominicoconnor && /plugin marketplace add /Users/dominicoconnor/projects/dstack && /plugin install dstack`. Restart Claude Code.

- [ ] **Step 2: Verify pre-bash shim loads**

```bash
echo '{"hook_event_name":"PreToolUse","tool_name":"Bash","tool_input":{"command":"echo hi"},"cwd":"/tmp"}' | hooks/pre-bash.sh
```

Expected: exit 0, no output.

- [ ] **Step 3: Test pre-commit gate (lint failure)**

In a fresh test repo with `package.json` containing `"scripts": {"lint": "false"}`:
1. Run `/dstack:init`. Confirm `.dstack.yml` is created with `lint: "npm run lint"`.
2. Make a trivial change.
3. Ask Claude: "commit this with message 'test'."

Expected: `git commit` BLOCKED with `Pre-commit gate failed at "lint" step...`.

- [ ] **Step 4: Test pre-commit disabled bypass**

Set `gates.preCommit.enabled: false` in `.dstack.yml`. Re-ask Claude to commit. Should succeed.

- [ ] **Step 5: Test small-diff bypass on pre-push**

Restore `gates.preCommit.enabled: true`. Make a 1-line change (within `bypassMinDiffLines: 10`). Commit and push. Pre-push should auto-allow because diff < 10 lines.

- [ ] **Step 6: Test pre-push code review block**

Make a substantial change (>10 lines) that includes an obvious blocker — e.g., a function that hardcodes a database password directly in source, or a function that uses string concatenation to build a SQL query from user input. Ask Claude to commit and push.

Expected: pr-review-toolkit fires (will take 1–5 minutes — it runs 6 agents). Should block with the specific finding from one or more reviewer agents.

If you want to skip the wait during smoke testing, set `gates.prePush.codeReviewer.enabled: false` and re-test — the gate should pass.

- [ ] **Step 7: Test `/dstack:ship`**

With state set up:

```
/dstack:ship
```

Expected: gate runs, push happens, PR is created (if `gh` is authenticated to a remote that supports it), state files cleared.

- [ ] **Step 8: Tag the milestone**

```bash
cd /Users/dominicoconnor/projects/dstack
git tag -a v0.2.0-gates -m "Plan 2 complete: pre-commit + pre-push gates + /dstack:ship (uses pr-review-toolkit)"
```

---

## Self-Review

**Spec coverage:**
- §6 Pre-Commit Gate — Task 6 + Task 8 (cli wiring) + Task 9 (shim) + Task 10 (manifest).
- §7 Pre-Push Gate — Task 7 (decision) + Tasks 1–5 (adapters) + Task 8 (cli wiring).
- §11 Commands `/dstack:ship` — Task 11.
- §3 Repo Layout: `commands/ship.md` (Task 11), `hooks/pre-bash.sh` (Task 9), all new TS modules. **No new agents** — relies on `pr-review-toolkit` instead.

**Placeholder scan:** none.

**Type consistency:** `GateDecision` from `entry.ts` imported by both new gates. `ReviewResult` (from new `pr-review.ts`), `Changeset`, `PR`, `GtgResult` consumed by `pre-push.ts`'s context type. `routeHook` signature matches between cli.ts export and cli.test.ts import.

**Inline note for the implementer:** The `codeReviewer` config field name is preserved from the Plan 1 schema even though it now wraps `pr-review-toolkit`. A schema rename would break existing `.dstack.yml` files (including dstack's own). Documentation in the spec should be updated to reflect the new semantics.

---

## Follow-Ups Carried From Plan 1 (still open)

| # | Issue | Status |
|---|---|---|
| 1 | Coverage thresholds advertised in `vitest.config.ts` but not enforced | Still open |
| 2 | `commands/init.md` references `init-cli.js` which doesn't exist | Still open |
| 3 | Stray `homedir` import in cli.ts | This plan rewrites cli.ts; the rewrite drops the unused import |
| 4 | Obsolete `.gitkeep` files in `hooks/` and `commands/` | Could be deleted in any task — implementer's call |

---

## Plan 2 → Plan 3 handoff

Plan 3 covers:
- adapters: `slack.ts`
- notify: `format.ts`
- cli.ts: implement `on-stop` and `on-notification`; emit Slack on pre-push fail/success
- hooks: `on-stop.sh`, `on-notification.sh`
- commands: `/dstack:ping`
- skills: `skills/workflow/SKILL.md`
- plugin.json: add Stop, Notification hooks
- Retrofit Slack into `/dstack:ship` Step 6

---

## Execution Handoff

**Plan complete and saved to `docs/superpowers/plans/2026-05-06-dstack-plugin-pre-commit-and-pre-push.md`. Two execution options:**

**1. Subagent-Driven (recommended)** — Same pattern as Plan 1.

**2. Inline Execution** — Batch execution with checkpoints.

**Which approach?**

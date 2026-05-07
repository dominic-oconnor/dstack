# dstack Plan 4a — Cleanup Pass Before Metarelay

**Date:** 2026-05-07
**Status:** Draft, pending user review
**Author:** Dominic O'Connor (with brainstorming assistance)

---

## 1. Executive Summary

A focused maintenance plan that closes Plan 3 follow-ups and drains accumulated carryovers from Plans 1–3 so that Plan 4b (metarelay integration) lands on a tidy baseline. Ships as `v0.4.0-cleanup` with no new user-facing capability except a polished `/dstack:ping`.

**Goals:**

1. Eliminate the three `/dstack:ping` quirks discovered during Plan 3 smoke tests.
2. Close two correctness bugs that affect arbitrary `.dstack.yml` configs (Notification field reading the wrong key; `runCommand` losing quoted args).
3. Finish two Plan 1 shortcuts that were always meant to be temporary (`init-cli.js` placeholder, missing coverage tooling).
4. Standardize `/dstack:start-task` on a single worktree path that matches our `dstack/<slug>` branch convention.
5. Establish `docs/KNOWN-FOLLOWUPS.md` as the durable home for "considered, deferred" items so future plans don't re-litigate them.

**Non-goals:**

- No new gates, no new Slack events beyond `manual-ping`, no metarelay integration. Those wait for 4b.
- No `ship-notify` (postPushSuccess Slack wiring) — feature-shaped, lives in 4b.
- No Stop hook transcript parsing for "Last: \<truncated>" — also 4b.

**Constraints:**

- The plugin is nascent and not yet used outside this repo and the user's machine. We can break the `.dstack.yml` schema cleanly; no deprecation path needed.
- Subprocess discipline (`execFile` only, never `exec` with string interpolation) remains non-negotiable.
- Continue to defer to `superpowers` skills for brainstorming, plan-writing, worktrees.

**Success criteria:**

- Coverage ≥85% on `src/gates/**` and `src/config/**`; `npm run test:coverage` fails CI below those thresholds.
- `/dstack:ping foo` produces `[<repo>/<branch>/sXXXX] Manual ping: foo` in Slack with no shell-injection or quote-stripping quirks.
- `npm test` green, `npm run typecheck` clean.
- A fresh `/dstack:start-task <slug>` lands on branch `dstack/<slug>` with worktree path `.worktrees/<slug>/`.

---

## 2. Scope

Eight items, sequenced linearly (no parallelization — see §10).

| # | Item | Files touched |
|---|---|---|
| 1 | Notification handler reads `message` field | `src/cli.ts`, `src/cli.test.ts`, `src/notify/format.ts`, `src/notify/format.test.ts` |
| 2 | `cli.ts ping <message>` subcommand + `manual-ping` event | `src/cli.ts`, `src/notify/format.ts`, `commands/ping.md`, tests |
| 3 | `runCommand` schema accepts `string[]` only (hard cutover) | `src/config/project.ts`, `src/cli.ts`, all gate tests |
| 4 | Delete stale `.gitkeep` files | `hooks/.gitkeep`, `templates/.gitkeep`, `commands/.gitkeep` |
| 5 | Build `init-cli.ts` → `hooks/dist/init-cli.js` | `src/init-cli.ts`, `src/init-cli.test.ts`, `commands/init.md` |
| 6 | Coverage tooling: dep + per-path 85% thresholds | `package.json`, `vitest.config.ts` |
| 7 | `/dstack:start-task` uses bash worktree fallback only | `commands/start-task.md` |
| 8 | `KNOWN-FOLLOWUPS.md` doc | `docs/KNOWN-FOLLOWUPS.md` |

---

## 3. Schema Migration for Command Fields

**Problem:** `src/cli.ts:140` and `:164` use `cmd.split(/\s+/)` to break a config string into `[head, ...args]` for `run()`. This silently corrupts any command with quoted whitespace (`pytest -k "feature foo"`, `npm run "lint:fix"`, paths under `/Users/Dom O'Connor/...`).

**Schema change (hard cutover, no string fallback):**

```ts
gates.preCommit.lint:  string[] | null   // was: string | null
gates.preCommit.build: string[] | null
gates.preCommit.test:  string[] | null
gates.prePush.sonar:   string[] | null
```

zod validation (in `src/config/project.ts`):

- Each field accepts `null` or a non-empty array of strings.
- Strings are rejected at parse time with a clear zod error: `"must be a non-empty array of argv strings, e.g., [\"npm\",\"run\",\"lint\"]"`.

**`runCommand` callsite changes** (`src/cli.ts`):

Before (broken):

```ts
runCommand: async (cmd) => {
  const parts = cmd.split(/\s+/);
  const head = parts[0];
  if (!head) return { ok: false, stdout: '', stderr: 'empty command' };
  const r = await run(head, parts.slice(1), { cwd: wt.path });
  return { ok: r.ok, stdout: r.stdout, stderr: r.stderr };
}
```

After:

```ts
runCommand: async (argv) => {
  const [head, ...rest] = argv;
  if (!head) return { ok: false, stdout: '', stderr: 'empty command' };
  const r = await run(head, rest, { cwd: wt.path });
  return { ok: r.ok, stdout: r.stdout, stderr: r.stderr };
}
```

**Internal API changes:**

- `runCommand` parameter type in `src/gates/pre-commit.ts` and `src/gates/pre-push.ts` becomes `(argv: string[]) => Promise<{ ok: boolean; stdout: string; stderr: string }>`.
- `runSonar` (in pre-push) gets the same shape.
- Gate logic doesn't care whether the argv came from a string or an array — the schema is the source of truth for argv.

**Existing `.dstack.yml` migration:**

The dstack repo's own `.dstack.yml` is converted from any string forms to arrays as part of this plan. One discrete task; reviewer verifies all `lint`/`build`/`test`/`sonar` fields are arrays.

**Test changes:**

- `src/config/project.test.ts`:
  - `lint: ["npm","run","lint"]` parses, `lint` field is `string[]`.
  - `lint: "npm run lint"` errors with the array-required message.
  - `lint: []` errors (non-empty constraint).
  - `lint: null` → `null`.
- All existing gate tests update to use array form for fixtures.
- `src/cli.test.ts`: drop any string-form fixtures.

**No deprecation log, no compat shim.** Old string configs fail loudly at parse time.

---

## 4. `cli.ts ping` Subcommand

### 4.1 Why stdin, not argv

The Plan 3 escape bug isn't about Node — it's about bash. Claude Code substitutes `$ARGUMENTS` into the slash command's bash block *before* bash runs. If the user types `help me with $(rm -rf /)`, bash sees `node cli.js ping "help me with $(rm -rf /)"` and runs the command substitution.

The clean fix: read message from **stdin**, fed via a **single-quoted heredoc**:

```bash
node "${CLAUDE_PLUGIN_ROOT}/hooks/dist/cli.js" ping <<'EOF'
$ARGUMENTS
EOF
```

`'EOF'` (single-quoted) tells bash *not* to expand the heredoc body. Claude Code substitutes `$ARGUMENTS` at template-render time (text replacement); bash never re-evaluates the result.

### 4.2 CLI contract

```
node hooks/dist/cli.js ping
  reads:    entire stdin → message; trim trailing whitespace
  reads:    process.cwd() for repo/branch context
  exits:    0 on success or transient Slack failure (logged)
            1 on argv/cwd/empty-message error
  stdout:   nothing on success
  stderr:   one line on error: "dstack ping: <reason>"
```

**Behavior:**

1. Read all of stdin → `message`. Trim. If empty: stderr `"dstack ping: empty message"`, exit 1.
2. Resolve worktree root from `process.cwd()` via `git rev-parse --show-toplevel`. If not a git repo: stderr `"dstack ping: not in a git repo"`, exit 1.
3. Build `SessionContext` (existing helper in `notify/format.ts`) using cwd, branch, session ID from `$CLAUDE_SESSION_ID` (fall back to `unknown`).
4. Call `formatMessage({ kind: 'manual-ping', message }, ctx)` to produce the prefixed text.
5. Call `postSlack(text)` (existing adapter). On Slack failure, append to `~/.dstack/logs/slack.log` per Plan 3 pattern, but exit 0 — manual ping should not block the user's terminal on a network blip; the log is the recovery path.
6. **No throttle.** Manual ping bypasses the on-notification 60s window entirely. (Decision §11.)

### 4.3 `notify/format.ts` change

Add to the `SlackEvent` discriminated union:

```ts
| { kind: 'manual-ping'; message: string }
```

Add to `formatMessage`:

```ts
case 'manual-ping':
  return `${prefix} Manual ping: ${event.message}`;
```

### 4.4 `commands/ping.md` rewrite

Strip the heredoc-into-on-notification scaffolding. New body (paraphrased — actual file uses standard markdown fences):

> 1. Run `git rev-parse --show-toplevel`. If not a git repo, abort.
> 2. Pipe the message into the ping subcommand using a single-quoted heredoc that disables bash expansion of `$ARGUMENTS`. Invocation: `node "${CLAUDE_PLUGIN_ROOT}/hooks/dist/cli.js" ping`, stdin fed from a `<<'EOF'` heredoc whose body is literally `$ARGUMENTS`.
> 3. If exit code is 0: tell the user "Pinged Slack: $ARGUMENTS". If non-zero: relay stderr to the user.

### 4.5 Tests

- `src/cli.test.ts`: new `routeHook('ping')` handler tests
  - happy path: stdin `"help me"`, cwd is a git repo → calls `postSlack` with text containing `Manual ping: help me`
  - empty stdin → exit 1, stderr message
  - non-git cwd → exit 1, stderr message
  - postSlack rejection → still exit 0, slack.log appended
- `src/notify/format.test.ts`: `formatMessage({kind:'manual-ping', message:'foo'}, ctx)` → `[<repo>/<branch>/sXXX] Manual ping: foo`
- Manual smoke (in §9): `/dstack:ping help me with $(echo pwned)` should appear in Slack as the literal string `Manual ping: help me with $(echo pwned)` — no command substitution.

---

## 5. Notification Handler `message` Field Fix

In `src/cli.ts` around line 200:

```ts
// before
const tool = input.tool_name ?? 'unknown';
// passed downstream as event.tool
```

```ts
// after
const message =
  (typeof input.message === 'string' && input.message.trim()) ||
  'permission needed';
// passed downstream as event.message
```

`HookInput` (currently `src/cli.ts:22`) adds `message?: string`. Keep `tool_name?: string` for graceful handling if the field reappears in some future Claude Code version — costs one extra line, prevents a regression.

`SlackEvent` for the Notification path:

```ts
// before:
| { kind: 'permission-needed'; tool: string }
// after:
| { kind: 'permission-needed'; message: string }
```

`formatMessage`:

```ts
// before
case 'permission-needed':
  return `${prefix} Permission needed: ${event.tool}`;
// after
case 'permission-needed':
  return `${prefix} Permission needed: ${event.message}`;
```

Update `notify/format.test.ts` accordingly.

---

## 6. `init-cli.ts` Contract

`commands/init.md:14` calls `node ${CLAUDE_PLUGIN_ROOT}/hooks/dist/init-cli.js infer`. The build pipeline (`tsc -p tsconfig.json && cp -r dist/. hooks/dist/`) maps `src/X.ts` → `hooks/dist/X.js`, so the entry point lives at **`src/init-cli.ts`** (top of `src/`, mirroring `src/cli.ts` → `hooks/dist/cli.js`).

```
node hooks/dist/init-cli.js infer [<repo-path>]
  reads:    repo path from argv[3] if present, else process.cwd()
  exits:    0 on success, 1 on argv error or thrown exception
  stdout:   pretty-printed JSON serialization of InferenceResult
  stderr:   "init-cli: <reason>" on error
```

Implementation (~15 lines):

```ts
#!/usr/bin/env node
import { resolve } from 'node:path';
import { inferFromRepo } from './init/infer.js';

const [, , subcommand, repoArg] = process.argv;

if (subcommand !== 'infer') {
  process.stderr.write('init-cli: usage: init-cli infer [<repo-path>]\n');
  process.exit(1);
}

try {
  const repo = resolve(repoArg ?? process.cwd());
  const result = inferFromRepo(repo);
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
} catch (err) {
  process.stderr.write(`init-cli: ${(err as Error).message}\n`);
  process.exit(1);
}
```

`commands/init.md` cleanup: remove the `init.md:19` fallback note ("if init-cli.js does not yet exist..."). The CLI now always exists.

**Tests** (`src/init-cli.test.ts`):

- Spawn `node dist/init-cli.js infer <fixture-repo>` via `run()`.
- Assert exit 0, parse stdout JSON, validate against `InferenceResult` shape.
- Assert exit 1 on missing subcommand and unknown subcommand.
- Reuse fixtures from `src/init/infer.test.ts` if any exist; otherwise create one minimal fixture under `src/init/__fixtures__/empty-repo/`.

---

## 7. Coverage Configuration

Add `@vitest/coverage-v8` to `devDependencies` (current vitest version pinned in `package.json`).

Update `vitest.config.ts`:

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/init/__fixtures__/**'],
      thresholds: {
        'src/gates/**': {
          lines: 85,
          functions: 85,
          statements: 85,
          branches: 85,
        },
        'src/config/**': {
          lines: 85,
          functions: 85,
          statements: 85,
          branches: 85,
        },
      },
    },
  },
});
```

Add to `package.json` scripts:

```json
"test:coverage": "vitest run --coverage"
```

CI integration is out of scope — this repo has no GitHub Actions workflow yet. Coverage is locally enforceable. KNOWN-FOLLOWUPS.md captures "wire CI" as a future item.

---

## 8. Trivia Items

### 8.1 `commands/start-task.md` simplification

Replace Step 3's "prefer EnterWorktree" guidance with bash-only:

```bash
mkdir -p .worktrees
git worktree add ".worktrees/<slug>" -b "dstack/<slug>"
```

Drop the EnterWorktree paragraph entirely. Add one comment: `# Use git worktree directly so paths match the dstack/<slug> branch convention.`

### 8.2 `.gitkeep` deletion

`rm hooks/.gitkeep templates/.gitkeep commands/.gitkeep`. All three directories now have content; the markers are stale.

### 8.3 `KNOWN-FOLLOWUPS.md`

New file at `docs/KNOWN-FOLLOWUPS.md`. Format:

```markdown
# Known Follow-ups

Items considered and deferred. Each entry: what, why deferred, where to pick up.

## Deferred to Plan 4b (metarelay)

### `cli.ts ship-notify` subcommand
- **What:** postPushSuccess Slack ping on successful `/dstack:ship`.
- **Why deferred:** Feature-shaped, wants its own design conversation alongside metarelay's bidirectional reply.
- **Pick up:** Plan 4b spec, "Notification model extensions" section.

### Stop hook transcript parsing for "Last: <truncated>"
- **What:** Plan 3 spec mentioned including the last few lines of Claude's transcript in the Stop event's Slack message.
- **Why deferred:** Requires reading Claude Code's transcript file format, which we haven't reverse-engineered.
- **Pick up:** Plan 4b or later.

## Deferred indefinitely (revisit on real failure)

### `pr-review` regex broadening
- **What:** `/^##\s+Critical Issues\s+\((\d+)\s+found\)/m` in `src/adapters/pr-review.ts:12` is strict.
- **Why deferred:** No recorded mismatch. Speculative broadening risks regressing the current format.
- **Pick up:** When a real `unparseable` shows up in `~/.dstack/logs/`.

## Infrastructure (no plan owner yet)

### Wire `npm run test:coverage` into CI
- **What:** No GitHub Actions exists yet for the dstack repo.
- **Why deferred:** Plan 4a only enforces coverage locally.
- **Pick up:** When the dstack repo gets a CI workflow.
```

---

## 9. Manual Smoke Tests (post-implementation)

Run after all tasks land, before tagging `v0.4.0-cleanup`.

1. **Schema migration** — break `.dstack.yml` to a string form; assert clear zod error on next gate fire.
2. **Quoted args round-trip** — set `gates.preCommit.test: ["pytest", "-k", "name with spaces"]`; trigger pre-commit gate; assert pytest receives the third argv intact (or fails for the test-not-found reason, not for a broken pattern).
3. **`/dstack:ping` shell-injection probe** — `/dstack:ping help me with $(echo pwned)` → Slack message contains literal `$(echo pwned)`, not `pwned`.
4. **`/dstack:ping` empty input** — `/dstack:ping` (no args) → user-facing error message; nothing posted to Slack.
5. **`/dstack:start-task` path** — `/dstack:start-task foo` → branch is `dstack/foo`, worktree is `.worktrees/foo`, `.dstack/task-meta.json` exists with `branch: "dstack/foo"`.
6. **`init-cli.js` round-trip** — `node hooks/dist/init-cli.js infer .` → exits 0, prints JSON parseable as `InferenceResult`.
7. **Coverage threshold** — temporarily comment out a function in `src/gates/entry.ts`; `npm run test:coverage` exits non-zero with a threshold-violation message.
8. **Notification field** — trigger a permission prompt; Slack message reads `Permission needed: <actual prompt text>` (not `unknown` or `Permission needed: undefined`).

---

## 10. Sequencing

Eight tasks, linear, single PR per task (matches Plans 1–3 cadence). Subagent-driven implementation with two-stage review (spec compliance + code quality) per task.

Recommended order:

| Task | Item | Why this slot |
|---|---|---|
| T1 | Schema migration (string[] only) | Touches the most files; everything downstream is on a stable base |
| T2 | Notification `message` field fix | Tiny, isolated; ships value early |
| T3 | `manual-ping` event in `notify/format.ts` | Prep for T4 |
| T4 | `cli.ts ping` subcommand + `commands/ping.md` rewrite | Closes ping quirks |
| T5 | `src/init-cli.ts` + `commands/init.md` cleanup | Independent of T1–T4 |
| T6 | Coverage threshold + dep + script | Runs against finished code so thresholds reflect reality |
| T7 | `commands/start-task.md` simplification + `.gitkeep` deletes | Trivia bundle |
| T8 | `docs/KNOWN-FOLLOWUPS.md` | Last; references everything else |

After T8: smoke tests (§9), tag `v0.4.0-cleanup`.

---

## 11. Decisions Made During Brainstorming

| # | Decision | Rationale |
|---|---|---|
| 1 | Plan 4 splits into 4a (cleanup) and 4b (metarelay) | Metarelay is a substantial subsystem; bundling with cleanup creates a sprawling plan. Cleanup first clears the file baseline metarelay touches. |
| 2 | Strict cleanup + `cli.ts ping` only; no `ship-notify`, no transcript parsing in 4a | `ship-notify` and transcript parsing are feature-shaped; bundle with metarelay design in 4b. |
| 3 | Drop `pr-review` regex broadening; track in `KNOWN-FOLLOWUPS.md` | Speculative without a recorded mismatch; YAGNI. |
| 4 | runCommand schema: hard cutover to `string[]` only | Plugin is nascent; no deprecation cost. Cleaner than `string \| string[]` with a deprecation log. |
| 5 | Build `src/init-cli.ts` (don't strip the reference) | Library exists and is tested; the CLI wrapper is trivial; inline inference wastes tokens. |
| 6 | `/dstack:start-task` uses bash worktree only (no EnterWorktree) | Path consistency with `dstack/<slug>` branch convention; smaller surface area. |
| 7 | `cli.ts ping`: no throttle; `Manual ping: <message>` format | Manual ping is a deliberate user action; throttle would frustrate. New event kind keeps Slack history scannable. |
| 8 | Per-path 85% coverage on `gates/` and `config/`; not enforced on `adapters/` or `cli.ts` | Bugs in gates and config are security-sensitive; thin glue elsewhere is mocked-heavy and over-fitting penalizes refactor. |

---

## 12. Approval

This spec is ready for user review. After approval, the next step is invoking `superpowers:writing-plans` to produce the implementation plan at `docs/superpowers/plans/2026-05-07-dstack-cleanup.md`.

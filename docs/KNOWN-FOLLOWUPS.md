# Known Follow-ups

Items considered and consciously deferred. Each entry: what, why deferred, where to pick up.

## Deferred to Plan 4b (metarelay)

### `cli.ts ship-notify` subcommand
- **What:** postPushSuccess Slack ping on successful `/dstack:ship`.
- **Why deferred:** Feature-shaped, wants its own design conversation alongside metarelay's bidirectional reply (which routes Slack threads back into the originating session via `RemoteTrigger`).
- **Pick up:** Plan 4b spec, "Notification model extensions" section.

### Stop hook transcript parsing for "Last: <truncated>"
- **What:** Plan 3 spec called for the Stop event's Slack message to include the last few lines of Claude's transcript (e.g., `[<sid>] Idle. Last: "<truncated 80c>"`). Plan 3 shipped without it; current message is `[<sid>] Idle. Awaiting input.`
- **Why deferred:** Requires reading Claude Code's transcript JSONL format from `transcript_path`. We haven't reverse-engineered the message-shape envelope and didn't want to block Plan 3 on it.
- **Pick up:** Plan 4b or later.

## Deferred indefinitely (revisit on real failure)

### `pr-review` regex broadening
- **What:** `/^##\s+Critical Issues\s+\((\d+)\s+found\)/m` in `src/adapters/pr-review.ts:12` is strict — it expects exactly the literal "## Critical Issues (N found)" header.
- **Why deferred:** No recorded mismatch. Speculative broadening risks regressing the current format. The `unparseable` discriminator already returns `result.stdout.slice(-500)` so a real failure surfaces with diagnostic context.
- **Pick up:** When an `unparseable` shows up in `~/.dstack/logs/` or in a real `/dstack:ship` failure mode.

### `HookInput.tool_name?` field on `src/cli.ts`
- **What:** After Plan 4a Task 2, no production code reads `input.tool_name` anymore — the Notification handler reads `input.message`. The `tool_name?: string` field on `HookInput` is silent dead code.
- **Why deferred:** Code quality reviewer flagged this in T2 review. Cost of removal is one line; benefit is marginal. Not blocking.
- **Pick up:** Sweep during any future `cli.ts` refactor; or delete in Plan 4b if convenient.

### `pre-push.ts` branch coverage at 78.37%
- **What:** `src/gates/pre-push.ts` has 78.37% branch coverage in isolation. Coverage threshold currently passes only because the per-glob aggregate (`src/gates/**`) is 85.5%.
- **Why deferred:** Adding more uncovered branches in `pre-push.ts` could push the aggregate below 85% and trip CI in surprising ways. Not currently broken.
- **Pick up:** If the threshold trips in a future PR, add targeted tests for the `pre-push.ts` branches under `src/gates/pre-push.ts:80-107`.

## Infrastructure (no plan owner yet)

### Wire `npm run test:coverage` into CI
- **What:** Plan 4a configured per-path 85% thresholds locally. No CI workflow runs them.
- **Why deferred:** No GitHub Actions exists yet for the dstack repo.
- **Pick up:** When the dstack repo gets a CI workflow. The threshold definition in `vitest.config.ts` is portable — CI just needs to run `npm run test:coverage`.

### `init-cli.ts` not measured by coverage
- **What:** `src/init-cli.ts` is excluded from coverage (`vitest.config.ts:exclude`). The CLI is exercised via spawned-process tests in `src/init-cli.test.ts`, but v8 instrumentation can't measure subprocess execution.
- **Why deferred:** No clean way to instrument a spawned Node process from within the parent vitest run. The test file does cover the CLI's behavioral surface (4 tests).
- **Pick up:** If ever needed, switch the approach to importing `main` directly and exercising it as a function (would require restructuring `init-cli.ts` to export `main`). Not worth it for a 30-line shim.

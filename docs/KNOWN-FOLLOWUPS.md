# Known Follow-ups

Items considered and consciously deferred. Each entry: what, why deferred, where to pick up.

## Deferred to Plan 4c (bidirectional Slack reply)

### Bidirectional Slack reply via `RemoteTrigger`
- **What:** When a user replies to a dstack Slack thread, metarelay receives the Slack event webhook and triggers a `claude -p` for the originating session. Requires session-ID round-tripping in the Slack message format.
- **Why deferred:** Substantial new design (session-ID round-tripping, RemoteTrigger handler config, Slack-event flow). Plan 4b focused on outbound-only metarelay integration.
- **Pick up:** Plan 4c spec.

### Daemon liveness probing for metarelay
- **What:** v1 metarelay detection is filesystem-only — `/dstack:metarelay status` is honest about not verifying daemon liveness.
- **Why deferred:** metarelay's status contract (CLI command? PID file? HTTP endpoint?) isn't yet known.
- **Pick up:** Plan 4c+ when metarelay's contract is documented.

## Deferred indefinitely (revisit on real failure)

### `pr-review` regex broadening
- **What:** `/^##\s+Critical Issues\s+\((\d+)\s+found\)/m` in `src/adapters/pr-review.ts:12` is strict — it expects exactly the literal "## Critical Issues (N found)" header.
- **Why deferred:** No recorded mismatch. Speculative broadening risks regressing the current format. The `unparseable` discriminator already returns `result.stdout.slice(-500)` so a real failure surfaces with diagnostic context.
- **Pick up:** When an `unparseable` shows up in `~/.dstack/logs/` or in a real `/dstack:ship` failure mode.

### `pre-push.ts` branch coverage at 78.37%
- **What:** `src/gates/pre-push.ts` has 78.37% branch coverage in isolation. Coverage threshold currently passes only because the per-glob aggregate (`src/gates/**`) is 85.5%.
- **Why deferred:** Adding more uncovered branches in `pre-push.ts` could push the aggregate below 85% and trip CI in surprising ways. Not currently broken.
- **Pick up:** If the threshold trips in a future PR, add targeted tests for the `pre-push.ts` branches under `src/gates/pre-push.ts:80-107`.

### `src/cli.ts` size approaching 600 lines
- **What:** `src/cli.ts` now contains the dispatcher plus 5 subcommand bodies (ping, metarelay-status, metarelay-handlers, metarelay-toggle, ship-notify). Plan 4a's T4 review flagged the dual-import seam concern; Plan 4b's T3 review flagged the file size.
- **Why deferred:** The natural extraction is `src/subcommands/*.ts` (one file per subcommand) leaving `cli.ts` as a pure dispatcher. Doing the refactor mid-Plan-4b would have churned through every other task.
- **Pick up:** Before the next subcommand lands (likely Plan 4c's bidirectional Slack reply trigger).

## Infrastructure (no plan owner yet)

### Wire `npm run test:coverage` into CI
- **What:** Plan 4a configured per-path 85% thresholds locally. No CI workflow runs them.
- **Why deferred:** No GitHub Actions exists yet for the dstack repo.
- **Pick up:** When the dstack repo gets a CI workflow. The threshold definition in `vitest.config.ts` is portable — CI just needs to run `npm run test:coverage`.

### `init-cli.ts` not measured by coverage
- **What:** `src/init-cli.ts` is excluded from coverage (`vitest.config.ts:exclude`). The CLI is exercised via spawned-process tests in `src/init-cli.test.ts`, but v8 instrumentation can't measure subprocess execution.
- **Why deferred:** No clean way to instrument a spawned Node process from within the parent vitest run. The test file does cover the CLI's behavioral surface (4 tests).
- **Pick up:** If ever needed, switch the approach to importing `main` directly and exercising it as a function (would require restructuring `init-cli.ts` to export `main`). Not worth it for a 30-line shim.

# Known Follow-ups

Items considered and consciously deferred. Each entry: what, why deferred, where to pick up.

## Deferred indefinitely (structural blocker or revisit on real failure)

### Bidirectional Slack reply via metarelay or RemoteTrigger
- **What:** When a user replies to a dstack Slack thread, the reply should land back in the originating Claude Code session (or trigger a new task on the user's behalf).
- **Why deferred indefinitely:** metarelay's published schema (per its README) supports GitHub webhook events only — no Slack inbound. Realizing this feature requires one of:
  1. An upstream metarelay change to accept Slack Events API webhooks.
  2. A new dstack-side Slack listener (substantial new daemon component, public URL or tunnel required).
  3. A different architecture (e.g., RemoteTrigger / claude.ai routines, which is a separate product surface).
- **Pick up:** When one of those three paths becomes the right next step. Each is a separate plan.

### Daemon liveness probing for metarelay
- **What:** dstack does not probe whether metarelay's daemon is actually running. Plan 4c removed dstack's metarelay parser entirely; the only metarelay check that remains is `existsSync(~/.metarelay/config.yaml)` in the ship-notify nudge.
- **Why deferred indefinitely:** metarelay has its own `metarelay status` CLI. dstack adding subprocess shell-out for liveness is friction without a real user need.
- **Pick up:** If users hit confusion about "metarelay configured but not running."

### `metarelay.compose: always|never` schema field
- **What:** Plan 4b introduced a `metarelay: { compose: auto|always|never }` field in `.dstack.yml`. Plan 4c removed it after recognizing its only consumer (`ship-notify` nudge gating) didn't earn the schema surface area.
- **Why deferred:** Not deferred — deleted. If we later want a per-project metarelay opt-out, we'll re-add it with a clear consumer in mind.
- **Pick up:** Only if a real per-project use case appears.

### `pr-review` regex broadening
- **What:** `/^##\s+Critical Issues\s+\((\d+)\s+found\)/m` in `src/adapters/pr-review.ts:12` is strict — it expects exactly the literal "## Critical Issues (N found)" header.
- **Why deferred:** No recorded mismatch. Speculative broadening risks regressing the current format. The `unparseable` discriminator already returns `result.stdout.slice(-500)` so a real failure surfaces with diagnostic context.
- **Pick up:** When an `unparseable` shows up in `~/.dstack/logs/` or in a real `/dstack:ship` failure mode.

### `pre-push.ts` branch coverage at 78.37%
- **What:** `src/gates/pre-push.ts` has 78.37% branch coverage in isolation. Coverage threshold currently passes only because the per-glob aggregate (`src/gates/**`) is 85.5%.
- **Why deferred:** Adding more uncovered branches in `pre-push.ts` could push the aggregate below 85% and trip CI in surprising ways. Not currently broken.
- **Pick up:** If the threshold trips in a future PR, add targeted tests for the `pre-push.ts` branches under `src/gates/pre-push.ts:80-107`.

### `src/cli.ts` file size
- **What:** `src/cli.ts` was approaching 600 lines after Plan 4b. Plan 4c trimmed it back substantially (deleted ~300 lines from `runMetarelayStatus` + `runMetarelayToggle` + their interfaces + the adapter's nudge consumption). It now sits comfortably under that threshold.
- **Why deferred:** The natural extraction is `src/subcommands/*.ts` if growth resumes. Currently no pressure.
- **Pick up:** When the next substantial subcommand pushes `cli.ts` past ~600 lines again.

## Infrastructure (no plan owner yet)

### Wire `npm run test:coverage` into CI
- **What:** Plan 4a configured per-path 85% thresholds locally. No CI workflow runs them.
- **Why deferred:** No GitHub Actions exists yet for the dstack repo.
- **Pick up:** When the dstack repo gets a CI workflow. The threshold definition in `vitest.config.ts` is portable — CI just needs to run `npm run test:coverage`.

### `init-cli.ts` not measured by coverage
- **What:** `src/init-cli.ts` is excluded from coverage (`vitest.config.ts:exclude`). The CLI is exercised via spawned-process tests in `src/init-cli.test.ts`, but v8 instrumentation can't measure subprocess execution.
- **Why deferred:** No clean way to instrument a spawned Node process from within the parent vitest run. The test file does cover the CLI's behavioral surface (4 tests).
- **Pick up:** If ever needed, switch the approach to importing `main` directly and exercising it as a function (would require restructuring `init-cli.ts` to export `main`). Not worth it for a 30-line shim.

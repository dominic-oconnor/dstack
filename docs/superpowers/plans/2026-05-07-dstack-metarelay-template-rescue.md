# dstack Plugin — Plan 4c Metarelay Template Rescue Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rescue the broken metarelay templates from Plan 4b (wrong schema, wrong intent) and trim the wrapper machinery that doesn't earn its keep. Net code DECREASE: dstack ends up as a template-library + thin delivery affordance, not a metarelay wrapper.

**Architecture:** Plan 4b shipped fabricated handler schema and Slack-ping intent that contradicts metarelay's actual purpose (waking AI agents via `claude -p`). This plan rewrites templates against metarelay's real schema, deletes the parser/status/toggle/init-detection scaffolding that exists only to support the dstack-internal wrapper, and simplifies `ship-notify`'s nudge logic from a 9-case decision matrix to a plain `existsSync` check. dstack stays out of metarelay's runtime path entirely.

**Tech Stack:** Same as Plans 1–4b (TypeScript ESM, vitest, zod, Node ≥20). No new dependencies. Net: subtraction.

**Source spec:** `docs/superpowers/specs/2026-05-07-dstack-metarelay-template-rescue-design.md` (commit `1a580b3`).
**Plan 4b baseline:** tag `v0.5.0-metarelay`. Plan 4b's broken templates are still merged on `main`; this plan corrects them in place.

---

## Controller decisions

These resolve cross-task ambiguities surfaced during plan-writing:

1. **Test count delta:** Plan 4b ended at 203 tests. Plan 4c deletes ~17 tests (5 metarelay-status + 4 metarelay-toggle + 1 comment-preservation + 5 metarelay-adapter detection + 5 metarelay-adapter compose + 4 metarelay-schema + 3 init metarelay = 27 deletions) and updates a handful of ship-notify nudge fixtures. Realistic landing target: ~176-180 tests.

2. **`InferOptions.homeDir?` stays even after metarelay detection deletion.** It's harmless and lets us inject homedir() in tests for the existing infer scaffolding. If absolutely nothing remaining needs it, the implementer can decide to drop it — judgment call during T6.

3. **`cli.ts` import cleanup is per-task.** Each task that deletes a function also deletes that function's specific imports. Final cleanup after T6 — verify no orphaned imports remain.

4. **`runMetarelayHandlers` keeps its dual-path resolution** (`hooks/dist/cli.js → ../../templates/...` and `src/cli.ts → ../templates/...`). Still needed since it's called from both compiled and ts-node paths.

5. **The branch name `dstack/bidirectional-slack-reply` stays misleading for the duration.** Renaming a worktree+branch mid-flight is more friction than the value of accuracy. Commit messages and the spec name reflect the real work; merge + tag will use the actual milestone name.

6. **`hooks/dist/adapters/metarelay.{js,js.map}` deletion fires automatically.** When `npm run build` runs after `src/adapters/metarelay.ts` is deleted, the build pipeline (`tsc -p tsconfig.json && cp -r dist/. hooks/dist/`) won't regenerate them, but they'll persist in `hooks/dist/` until manually removed. Each task that runs `npm run build` should also `rm -rf` orphaned dist files explicitly. T3 owns this.

7. **`metarelay-handlers` test stays as-is.** Plan 4b T3 added one test for `runMetarelayHandlers`. It still passes after the templates rewrite (asserts on handler names like `dstack-pr-review-respond`). Update one assertion (handler name change from `dstack-pr-review-ping` to `dstack-pr-review-respond`).

---

## Out of scope for THIS plan

- Bidirectional Slack reply (deferred indefinitely; structural blocker)
- Daemon liveness probing (deferred indefinitely)
- Slack pings on GitHub events (different feature, separate plan)
- Per-project metarelay opt-out (`metarelay.compose` deleted; re-add when a real use case appears)
- RemoteTrigger / claude.ai routines (separate product surface)
- `add-handlers` writing to `~/.metarelay/config.yaml` directly (stays as copy-paste)

---

## File Structure (this plan modifies or deletes)

```
dstack/
├── src/
│   ├── adapters/
│   │   ├── metarelay.ts                [Task 3] DELETE
│   │   └── metarelay.test.ts           [Task 3] DELETE
│   ├── cli.ts                          [Tasks 2, 5] MODIFY — delete 2 subcommands; simplify nudge
│   ├── cli.test.ts                     [Tasks 2, 5] MODIFY — delete 10 tests; update ship-notify fixtures
│   ├── config/
│   │   ├── project.ts                  [Task 4] MODIFY — delete metarelay.compose schema
│   │   └── project.test.ts             [Task 4] MODIFY — delete 4 metarelay tests
│   └── init/
│       ├── infer.ts                    [Task 6] MODIFY — delete metarelay field + detection
│       └── infer.test.ts               [Task 6] MODIFY — delete 3 metarelay tests
├── commands/
│   ├── init.md                         [Task 6] MODIFY — remove metarelay line
│   └── metarelay.md                    [Task 7] MODIFY — trim to install + add-handlers
├── templates/
│   └── metarelay-handlers.yml          [Task 1] REWRITE — real schema + claude -p intent
├── docs/
│   └── KNOWN-FOLLOWUPS.md              [Task 9] MODIFY — consolidate bidirectional reply
├── hooks/
│   └── dist/
│       ├── adapters/
│       │   ├── metarelay.js            [Task 3] DELETE
│       │   └── metarelay.js.map        [Task 3] DELETE
│       └── (other dist files)         [auto] regenerated by build
├── CLAUDE.md                           [Task 8] MODIFY — rewrite Composition section
└── .dstack.yml                         [Task 4] MODIFY — remove metarelay block
```

---

## Phase A: The Rescue (Task 1)

### Task 1: Rewrite `templates/metarelay-handlers.yml` with real schema + correct intent

**Files:**
- Modify: `templates/metarelay-handlers.yml` (full rewrite)

- [ ] **Step 1: Replace the file content**

Open `templates/metarelay-handlers.yml`. Replace the entire content with:

```yaml
# dstack handlers for metarelay
# Drop these under the `handlers:` key in ~/.metarelay/config.yaml.
# Each handler wakes Claude (`claude -p`) on a GitHub event so Claude
# can act on the event automatically (read review, address comment,
# investigate CI failure, etc.).

- name: "dstack-pr-review-respond"
  event_type: "pull_request_review"
  action: "submitted"
  command: >-
    claude -p 'A PR review was submitted on {{repo}} PR #{{payload.pull_request.number}}
    by {{payload.review.user.login}}. State: {{payload.review.state}}.
    Read it at {{payload.review.html_url}} and address the feedback.'

- name: "dstack-pr-review-comment-respond"
  event_type: "pull_request_review_comment"
  action: "created"
  command: >-
    claude -p 'A new inline review comment was posted on {{repo}}
    PR #{{payload.pull_request.number}} by {{payload.comment.user.login}}.
    Read it at {{payload.comment.html_url}} and address it.'

- name: "dstack-ci-failure-fix"
  event_type: "check_run"
  action: "completed"
  command: >-
    claude -p 'CI check "{{summary}}" failed on branch {{ref}} in {{repo}}.
    Conclusion: {{payload.conclusion}}. Investigate the failure and push a fix.'
  filters:
    - "payload.conclusion == 'failure'"

- name: "dstack-workflow-failure-fix"
  event_type: "workflow_run"
  action: "completed"
  command: >-
    claude -p 'A GitHub Actions workflow run failed on {{repo}}.
    Workflow: {{payload.workflow_run.name}}. Branch: {{payload.workflow_run.head_branch}}.
    URL: {{payload.workflow_run.html_url}}. Investigate and push a fix.'
  filters:
    - "payload.workflow_run.conclusion == 'failure'"
```

- [ ] **Step 2: Update the `runMetarelayHandlers` test in `src/cli.test.ts`**

Find the existing test:

```ts
it('writes contents of templates/metarelay-handlers.yml to stdout', async () => {
  const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  const exit = await runMetarelayHandlers();
  expect(exit).toBe(0);
  const out = stdoutSpy.mock.calls.map((c) => String(c[0])).join('');
  expect(out).toContain('dstack-pr-review-ping');  // <-- old handler name
  expect(out).toContain('event:');                  // <-- old field name
  expect(out).toContain('action: slack');           // <-- old field value
  stdoutSpy.mockRestore();
});
```

Replace with:

```ts
it('writes contents of templates/metarelay-handlers.yml to stdout', async () => {
  const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  const exit = await runMetarelayHandlers();
  expect(exit).toBe(0);
  const out = stdoutSpy.mock.calls.map((c) => String(c[0])).join('');
  expect(out).toContain('dstack-pr-review-respond');
  expect(out).toContain('event_type:');
  expect(out).toContain('command:');
  expect(out).toContain('claude -p');
  stdoutSpy.mockRestore();
});
```

- [ ] **Step 3: Run the test, verify pass**

Run: `npx vitest run src/cli.test.ts -t "writes contents of templates"`
Expected: pass.

- [ ] **Step 4: Run lint, typecheck, full test suite**

Run: `npm run lint`
Expected: 0 errors.

Run: `npm run typecheck`
Expected: 0 errors.

Run: `npm test`
Expected: all tests pass (no count change — same tests, updated assertions).

- [ ] **Step 5: Commit**

```bash
git add templates/metarelay-handlers.yml src/cli.test.ts
git commit -m "fix(templates): rewrite metarelay handlers with real schema and claude -p intent"
```

(No `npm run build` needed — pure data file change, no dist artifacts. The cli.test.ts change doesn't affect dist.)

- [ ] **Step 6: Spec compliance review** — dispatch a fresh subagent. Subagent verifies §4 of spec: 4 handlers present, real schema fields used (`event_type`, `action`, `command`, `filters`), `claude -p` intent (not Slack pings), filters only on check_run and workflow_run.

- [ ] **Step 7: Code quality review** — dispatch a fresh subagent. Subagent verifies the prompts are brief, action-oriented, and resolve metarelay template variables consistently.

---

## Phase B: Delete Wrapper Subcommands (Task 2)

### Task 2: Delete `metarelay-status` and `metarelay-toggle` subcommands

**Files:**
- Modify: `src/cli.ts` — delete 2 functions, 2 dispatcher branches, related imports
- Modify: `src/cli.test.ts` — delete 10 tests across 2 describe blocks + 1 comment-preservation test in metarelay-toggle

**Note:** This task does NOT delete `runMetarelayStatus`'s dependency on `detectMetarelay`/`decideMetarelayCompose`. Those imports stay in `cli.ts` until T5 (which removes them from `runShipNotifySubcommand`). T3 then deletes the adapter file itself.

- [ ] **Step 1: Delete the test describe blocks**

In `src/cli.test.ts`:

Find and delete the entire `describe('metarelay-status subcommand', …)` block (5 tests).

Find and delete the entire `describe('metarelay-toggle subcommand', …)` block (4 tests + 1 comment-preservation test = 5 tests).

Remove imports that only those tests used:
- `runMetarelayStatus` from `'./cli.js'` import statement
- `runMetarelayToggle` from `'./cli.js'` import statement

Other imports may stay (they're used by other tests).

- [ ] **Step 2: Run tests, verify failure-to-find (sanity check)**

Run: `npx vitest run src/cli.test.ts -t "metarelay-status"`
Expected: 0 tests found.

Run: `npx vitest run src/cli.test.ts -t "metarelay-toggle"`
Expected: 0 tests found.

(This confirms the describe blocks were deleted, not just their bodies.)

- [ ] **Step 3: Delete `runMetarelayStatus` from `src/cli.ts`**

Find and delete:
- The `MetarelayStatusInputs` interface (around line 119)
- The `runMetarelayStatus` function (around line 129) and its surrounding JSDoc
- Any constants used only by `runMetarelayStatus` (none currently — it inlines its formatting)

- [ ] **Step 4: Delete `runMetarelayToggle` from `src/cli.ts`**

Find and delete:
- The `MetarelayToggleInputs` interface (around line 212)
- The `runMetarelayToggle` function and its surrounding JSDoc
- The `parseDocument` import from `'yaml'` (only used by `runMetarelayToggle`)
- The `renameSync` import from `'node:fs'` if it's only used by `runMetarelayToggle` (check — atomic write helpers in slack.ts have their own `renameSync` import)

- [ ] **Step 5: Delete the dispatcher branches**

Find in the argv dispatcher (around line 540+):

```ts
if (subcommand === 'metarelay-status') {
  const exit = await runMetarelayStatus({ homeDir: homedir(), cwd: process.cwd() });
  process.exit(exit);
}
```

```ts
if (subcommand === 'metarelay-toggle') {
  const action = process.argv[3] as 'enable' | 'disable';
  const exit = await runMetarelayToggle({ action, cwd: process.cwd() });
  process.exit(exit);
}
```

Delete both branches. The `metarelay-handlers` branch stays.

- [ ] **Step 6: Run lint + typecheck**

Run: `npm run lint`
Expected: 0 errors.

Run: `npm run typecheck`
Expected: 0 errors. The unused `loadProjectConfigFromDisk` import (if no longer used) and `decideMetarelayCompose` (still used by `runShipNotifySubcommand`) should still be fine.

If typecheck reports unused imports, delete them — but ONLY ones that have zero remaining uses. `decideMetarelayCompose` and `detectMetarelay` are still used by `runShipNotifySubcommand` and stay until T5.

- [ ] **Step 7: Run full test suite**

Run: `npm test`
Expected: ~190 tests pass (203 baseline − 10 deleted).

- [ ] **Step 8: Build**

Run: `npm run build`

- [ ] **Step 9: Stage and commit**

```bash
git add src/cli.ts src/cli.test.ts hooks/dist/cli.js hooks/dist/cli.js.map
git status --short  # verify only expected files
git commit -m "chore(cli): delete metarelay-status and metarelay-toggle subcommands"
```

- [ ] **Step 10: Spec compliance review** — subagent verifies §5.1 of spec: `runMetarelayStatus`, `runMetarelayToggle`, `MetarelayStatusInputs`, `MetarelayToggleInputs`, and 2 dispatcher branches deleted. `runMetarelayHandlers` and its dispatcher branch retained.

- [ ] **Step 11: Code quality review** — subagent verifies no orphaned imports, no remnant test fixtures referencing deleted functions, the dispatcher's metarelay-handlers branch positioning relative to hook routing is preserved.

---

## Phase C: Delete the Adapter (Task 3)

### Task 3: Delete `src/adapters/metarelay.ts` and tests

**Note:** This task is intentionally placed AFTER T2 (which removed metarelay-status and metarelay-toggle's consumption of the adapter) but BEFORE T5 (which still imports from the adapter via `runShipNotifySubcommand`). This means `cli.ts` will have a broken import for one task — T5 fixes it. To keep the tree green at every commit, T3 must be paired with T5 in the SAME commit OR T3 must deal with the lingering import differently.

**Decision:** T3 will preemptively replace the `runShipNotifySubcommand` adapter calls with a temporary `existsSync` check, leaving T5 to clean up imports and tests. This way the tree stays green at every commit.

**Files:**
- Delete: `src/adapters/metarelay.ts`
- Delete: `src/adapters/metarelay.test.ts`
- Delete: `hooks/dist/adapters/metarelay.js`
- Delete: `hooks/dist/adapters/metarelay.js.map`
- Modify: `src/cli.ts` — replace `detectMetarelay` + `decideMetarelayCompose` calls in `runShipNotifySubcommand` with `existsSync`

- [ ] **Step 1: Update `runShipNotifySubcommand` in `src/cli.ts`**

Find the nudge logic block (around line 285-298):

```ts
const projectCfgRes = loadProjectConfigFromDisk(wt.path);
const compose =
  projectCfgRes.kind === 'ok' ? projectCfgRes.config.metarelay.compose : 'auto';
const detection = detectMetarelay(inputs.homeDir);
const decision = decideMetarelayCompose(detection, compose);
let nudge: string | null = null;
if (
  !decision.compose &&
  decision.reason === 'not-configured' &&
  !readNudgeShown(inputs.homeDir, ctx.fullSid)
) {
  nudge = METARELAY_NUDGE;
  markNudgeShown(inputs.homeDir, ctx.fullSid);
}
```

Replace with:

```ts
const metarelayConfigured = existsSync(
  join(inputs.homeDir, '.metarelay', 'config.yaml'),
);
let nudge: string | null = null;
if (!metarelayConfigured && !readNudgeShown(inputs.homeDir, ctx.fullSid)) {
  nudge = METARELAY_NUDGE;
  markNudgeShown(inputs.homeDir, ctx.fullSid);
}
```

The `existsSync` and `join` imports are likely already at the top of `cli.ts` from other code paths. Verify; add if missing.

The `loadProjectConfigFromDisk` import may now have one fewer caller — leave the import for now (it's used by `fireSlackForHook` for the gate check). T4 audits.

The `metarelay.compose` field reference is gone — but T4 hasn't deleted the schema field yet. That's fine: until T4, `projectCfgRes.config.metarelay` still exists in the type but isn't read here.

- [ ] **Step 2: Delete the adapter imports from `src/cli.ts`**

Find:

```ts
import { detectMetarelay, decideMetarelayCompose } from './adapters/metarelay.js';
```

Delete this import line.

- [ ] **Step 3: Delete the adapter source files**

```bash
rm src/adapters/metarelay.ts
rm src/adapters/metarelay.test.ts
```

- [ ] **Step 4: Run lint + typecheck**

Run: `npm run lint`
Expected: 0 errors.

Run: `npm run typecheck`
Expected: 0 errors. `cli.ts` no longer imports from the deleted adapter.

If typecheck reports an error in `runShipNotifySubcommand` because Step 1 wasn't applied first, go back and apply it.

- [ ] **Step 5: Run full test suite**

Run: `npm test`
Expected: tests for the deleted adapter (10 tests: 5 detection + 5 compose + 4 hardening invalid-config tests = ~14) are gone. ship-notify tests should still pass.

If ship-notify nudge tests fail because the simplification in Step 1 changed semantics in a way the old fixtures didn't anticipate, T5 will repair them. For T3, it's acceptable to land with ship-notify tests in a transient broken state — but only IF the rest of the suite is clean. **Verify:** if any non-ship-notify test fails, that's a real regression — diagnose before committing.

If ship-notify tests fail AND the failure is purely about fixture shape (missing `metarelay:` block in `.dstack.yml` fixture, or different "configured" detection path), fix the fixtures inline as part of T3 to keep the suite green at every commit. This may overlap with T5; that's fine.

- [ ] **Step 6: Build, verify hooks/dist sync**

Run: `npm run build`

After the build, `hooks/dist/adapters/metarelay.js` and `.js.map` are NOT regenerated (since `src/adapters/metarelay.ts` is gone), but they may persist as orphaned files. Delete them explicitly:

```bash
rm hooks/dist/adapters/metarelay.js hooks/dist/adapters/metarelay.js.map
```

Verify:

```bash
ls hooks/dist/adapters/
```

Expected: no `metarelay.*` files.

- [ ] **Step 7: Stage and commit**

```bash
git add -A
git status --short  # verify the deletions and modifications are all expected
git commit -m "chore(adapter): delete metarelay adapter; simplify ship-notify nudge to existsSync"
```

- [ ] **Step 8: Spec compliance review** — subagent verifies §5.3 + §2 of spec: adapter source files deleted, `cli.ts` imports of `detectMetarelay`/`decideMetarelayCompose` removed, `runShipNotifySubcommand` nudge logic simplified to `existsSync`-based check, `hooks/dist/adapters/metarelay.*` removed.

- [ ] **Step 9: Code quality review** — subagent verifies the simplified nudge logic is correct (configured ⇒ no nudge; not-configured + first call ⇒ show nudge; not-configured + already shown ⇒ no nudge), no orphaned imports remain, the diff is purely subtractive in spirit (replacing 14 lines with 5).

---

## Phase D: Schema Trim (Task 4)

### Task 4: Delete `metarelay.compose` schema field

**Files:**
- Modify: `src/config/project.ts` — delete `metarelay:` block from `ProjectConfigSchema`
- Modify: `src/config/project.test.ts` — delete `describe('metarelay schema', …)` block (4 tests)
- Modify: `.dstack.yml` — delete `metarelay:` block

- [ ] **Step 1: Delete the schema test block**

In `src/config/project.test.ts`, find:

```ts
describe('metarelay schema', () => {
  // ... 4 tests
});
```

Delete the entire block.

- [ ] **Step 2: Run tests, verify failure-to-find (sanity check)**

Run: `npx vitest run src/config/project.test.ts -t "metarelay schema"`
Expected: 0 tests found.

- [ ] **Step 3: Delete the schema field from `src/config/project.ts`**

Find and delete:

```ts
metarelay: z
  .object({
    compose: z.enum(['auto', 'always', 'never']).default('auto'),
  })
  .default({ compose: 'auto' }),
```

(Likely 5 lines, located in the top-level `ProjectConfigSchema.object({...})` block.)

- [ ] **Step 4: Migrate `.dstack.yml`**

In the worktree root's `.dstack.yml`, find:

```yaml
metarelay:
  compose: auto
```

Delete those 2 lines (plus any leading blank line for readability).

- [ ] **Step 5: Run lint + typecheck**

Run: `npm run lint`
Expected: 0 errors.

Run: `npm run typecheck`
Expected: errors in any code that referenced `projectConfig.metarelay.compose`. After T3 simplified `runShipNotifySubcommand`, that file no longer references it.

If typecheck reports `Property 'metarelay' does not exist on type 'ProjectConfig'`, find and remove the reference. The likely culprit: any leftover access of `projectCfgRes.config.metarelay.compose` in `cli.ts`. Should already be cleaned in T3 — re-verify.

- [ ] **Step 6: Run full test suite**

Run: `npm test`
Expected: ~178 tests pass (190 from T2 minus 14 from T3 minus 4 from T4 = 172, plus existing test counts may differ).

(Exact counts may shift; the absolute number is less important than "no regressions.")

- [ ] **Step 7: Build**

Run: `npm run build`

- [ ] **Step 8: Stage and commit**

```bash
git add -A
git commit -m "chore(config): delete metarelay.compose schema field"
```

- [ ] **Step 9: Spec compliance review** — subagent verifies §6 of spec: `metarelay.compose` field deleted from schema, 4 schema tests deleted, this repo's `.dstack.yml` migrated.

- [ ] **Step 10: Code quality review** — subagent verifies no remaining production code references `projectConfig.metarelay`, the schema tests file is internally consistent.

---

## Phase E: ship-notify Test Fixture Cleanup (Task 5)

### Task 5: Update `runShipNotifySubcommand` tests for the simplified nudge

**Note:** T3 simplified the nudge logic and may have left tests in a transient broken state (depending on whether T3's Step 5 repaired them in-flight). T5 ensures all ship-notify tests pass cleanly under the new logic.

**Files:**
- Modify: `src/cli.test.ts` — update ship-notify test fixtures and assertions

- [ ] **Step 1: Run ship-notify tests, observe state**

Run: `npx vitest run src/cli.test.ts -t "ship-notify"`

Expected outcomes (depending on T3's fixture repair):
- All 7 tests pass: T3 already cleaned them; T5 is mostly a no-op verification.
- Some fail: fix per the patterns below.

- [ ] **Step 2: Update fixtures to remove `metarelay:` block**

In `src/cli.test.ts`, find the `describe('ship-notify subcommand', …)` block. Look at the `beforeEach` that writes a `.dstack.yml` fixture. Remove any `metarelay:` block — schema rejects it now.

Before:

```ts
writeFileSync(
  join(repoDir, '.dstack.yml'),
  `version: 1
git: { baseBranch: main }
gates:
  entry: { enabled: true }
  preCommit: { enabled: true }
  prePush: { enabled: false }
notifications:
  slack: { enabled: true, events: [postPushSuccess] }
metarelay: { compose: auto }
`,
);
```

After:

```ts
writeFileSync(
  join(repoDir, '.dstack.yml'),
  `version: 1
git: { baseBranch: main }
gates:
  entry: { enabled: true }
  preCommit: { enabled: true }
  prePush: { enabled: false }
notifications:
  slack: { enabled: true, events: [postPushSuccess] }
`,
);
```

- [ ] **Step 3: Verify "configured" test creates `~/.metarelay/config.yaml`**

The test `'suppresses metarelay nudge when metarelay is configured'` should already create:

```ts
mkdirSync(join(homeDir, '.metarelay'));
writeFileSync(
  join(homeDir, '.metarelay', 'config.yaml'),
  `handlers:
  - name: x
    event: y
    action: slack
`,
);
```

This still works post-T3 because `existsSync` doesn't care about the file's content — only its presence. The test stays valid.

- [ ] **Step 4: Run ship-notify tests, verify pass**

Run: `npx vitest run src/cli.test.ts -t "ship-notify"`
Expected: all 7 tests pass.

- [ ] **Step 5: Run full test suite**

Run: `npm test`
Expected: same total as T4's pass count.

- [ ] **Step 6: Build**

Run: `npm run build`

- [ ] **Step 7: Commit (if any changes were needed)**

```bash
git add -A
git status --short
```

If only `hooks/dist/` files changed (build re-ran), do nothing — T4 already committed those. Skip the commit.

If `src/cli.test.ts` changed:

```bash
git commit -m "test(ship-notify): update fixtures for simplified existsSync nudge logic"
```

- [ ] **Step 8: Spec compliance review** — subagent verifies §5.3 of spec: ship-notify nudge logic uses plain `existsSync` (already verified in T3) and tests reflect the new contract.

- [ ] **Step 9: Code quality review** — subagent verifies test fixtures are minimal (no leftover `metarelay:` blocks), assertions still test meaningful behavior (nudge fires on first call, suppresses on second, suppresses when configured).

---

## Phase F: Init Trim (Task 6)

### Task 6: Delete metarelay from `DetectionReport` and `init.md`

**Files:**
- Modify: `src/init/infer.ts` — delete `metarelay` field from `DetectionReport`, delete detection call in `inferFromRepo`
- Modify: `src/init/infer.test.ts` — delete `describe('inferFromRepo metarelay detection', …)` block (3 tests)
- Modify: `commands/init.md` — remove metarelay line from Step 2

- [ ] **Step 1: Delete the test block**

In `src/init/infer.test.ts`, find:

```ts
describe('inferFromRepo metarelay detection', () => {
  // ... 3 tests
});
```

Delete the entire block.

Also remove imports from `node:fs`, `node:os`, `node:path` if they were added solely for this describe block. (Other tests in the file may use them — check.)

- [ ] **Step 2: Run tests, verify failure-to-find**

Run: `npx vitest run src/init/infer.test.ts -t "metarelay detection"`
Expected: 0 tests found.

- [ ] **Step 3: Delete the field from `DetectionReport` interface**

In `src/init/infer.ts`, find:

```ts
export interface DetectionReport {
  stacks: DetectResult['stacks'];
  sonarqube: boolean;
  coderabbit: boolean;
  metaswarm: boolean;
  gitignoreCovers: { dstack: boolean; worktrees: boolean };
  metarelay: 'configured' | 'not-configured' | 'invalid';
}
```

Delete the `metarelay:` line.

- [ ] **Step 4: Delete the detection call inside `inferFromRepo`**

In `src/init/infer.ts`, find the detection logic added in Plan 4b T9:

```ts
const detection = detectMetarelay(home);
const metarelayState: 'configured' | 'not-configured' | 'invalid' =
  detection.kind === 'configured'
    ? 'configured'
    : detection.kind === 'invalid'
      ? 'invalid'
      : 'not-configured';
```

Delete it.

In the return statement, remove `metarelay: metarelayState,` from the `detected:` object.

Delete the import:

```ts
import { detectMetarelay } from '../adapters/metarelay.js';
```

(This import was already broken after T3, so this is actual cleanup.)

If `homedir` was imported only for the metarelay detection (check — it may also be used elsewhere), remove that import too. If `home` and `options.homeDir` are no longer used anywhere in `inferFromRepo` after deletion, remove them.

- [ ] **Step 5: Update `commands/init.md`**

Read the current Step 2 of `commands/init.md` (the section that displays the detection report). Find the metarelay rendering block, e.g.:

```markdown
- metarelay: <state>
  - configured: "configured ✓"
  - not-configured: "not configured (run /dstack:metarelay install for setup instructions)"
  - invalid: "invalid config (run /dstack:metarelay status for details)"
```

Or however T9 rendered it. Delete the line(s) referring to metarelay. The other detected items (stacks, sonarqube, coderabbit, metaswarm, gitignore) stay.

- [ ] **Step 6: Run lint + typecheck**

Run: `npm run lint`
Expected: 0 errors.

Run: `npm run typecheck`
Expected: 0 errors. `inferFromRepo` no longer imports from the deleted adapter.

If `init-cli.test.ts` has assertions on `detected.metarelay` (it shouldn't — Plan 4b T5's tests just checked for `detected.stacks`), update them.

- [ ] **Step 7: Run full test suite**

Run: `npm test`
Expected: ~3 fewer tests than T4/T5's pass count.

- [ ] **Step 8: Build**

Run: `npm run build`

- [ ] **Step 9: Commit**

```bash
git add -A
git commit -m "chore(init): delete metarelay field from DetectionReport and init.md"
```

- [ ] **Step 10: Spec compliance review** — subagent verifies §7 of spec: `metarelay` field deleted from `DetectionReport`, detection call inside `inferFromRepo` deleted, 3 tests deleted, init.md metarelay line removed.

- [ ] **Step 11: Code quality review** — subagent verifies no orphaned imports in `infer.ts`, `init-cli.test.ts` still passes, the `InferOptions.homeDir?` field is either retained (if still useful) or removed (if no longer needed) — implementer's judgment.

---

## Phase G: Slash Command Trim (Task 7)

### Task 7: Trim `commands/metarelay.md` to `install` + `add-handlers` only

**Files:**
- Modify: `commands/metarelay.md` — delete `status`, `enable`, `disable` branches; update argument-hint and unknown-subcommand list

- [ ] **Step 1: Read the current `commands/metarelay.md`**

Note the structure: frontmatter (with `argument-hint`), top section, then `## Steps` with branches for `status`, `install`, `add-handlers`, `enable`, `disable`, `unknown`.

- [ ] **Step 2: Delete the `status`, `enable`, `disable` branches**

In `commands/metarelay.md`, find and delete:

```markdown
### status

Run:

\`\`\`bash
node "${CLAUDE_PLUGIN_ROOT}/hooks/dist/cli.js" metarelay-status
\`\`\`

Print the stdout to the user verbatim.
```

```markdown
### enable

Run:

\`\`\`bash
node "${CLAUDE_PLUGIN_ROOT}/hooks/dist/cli.js" metarelay-toggle enable
\`\`\`

Print the stdout (confirmation message) to the user.
```

```markdown
### disable

Run:

\`\`\`bash
node "${CLAUDE_PLUGIN_ROOT}/hooks/dist/cli.js" metarelay-toggle disable
\`\`\`

Print the stdout to the user.
```

- [ ] **Step 3: Update the frontmatter `argument-hint`**

Change:

```yaml
---
description: Manage metarelay integration — status, install, add-handlers, enable/disable.
argument-hint: "[status|install|add-handlers|enable|disable]"
---
```

To:

```yaml
---
description: Manage metarelay integration — install walkthrough or fetch dstack handler templates.
argument-hint: "[install|add-handlers]"
---
```

- [ ] **Step 4: Update the default subcommand and unknown-subcommand error text**

Change Step 1 from `Default to "status" if empty.` to `Default to "install" if empty.` (or whichever fallback makes sense — `install` is the most useful default for a new user).

Change the `### unknown` branch's text from:

```
"Unknown subcommand: $ARGUMENTS. Valid: status, install, add-handlers, enable, disable."
```

To:

```
"Unknown subcommand: $ARGUMENTS. Valid: install, add-handlers."
```

- [ ] **Step 5: Run full test suite (sanity check)**

Run: `npm test`
Expected: same as T6.

(No tests touch the slash command directly, but a regression in cli.ts surfaced through unrelated tests would be caught here.)

- [ ] **Step 6: Commit**

```bash
git add commands/metarelay.md
git commit -m "chore(commands): trim /dstack:metarelay to install + add-handlers"
```

- [ ] **Step 7: Spec compliance review** — subagent verifies §8 of spec: `status`, `enable`, `disable` branches removed; argument-hint updated; unknown-subcommand error text updated.

- [ ] **Step 8: Code quality review** — subagent verifies the slash command file is internally consistent (no orphan references to deleted branches; default subcommand makes sense).

---

## Phase H: Docs Rewrite (Task 8)

### Task 8: Rewrite `CLAUDE.md` "Composition with metarelay" section

**Files:**
- Modify: `CLAUDE.md` — replace the section per spec §9

- [ ] **Step 1: Read the current `CLAUDE.md`**

Find the `## Composition with metarelay` section (added in Plan 4b T10).

- [ ] **Step 2: Replace the section content**

Replace from `## Composition with metarelay` through the end of that section (typically until the next `##` heading or end of file) with:

```markdown
## Composition with metarelay

dstack works standalone. When [metarelay](https://github.com/dsifry/metarelay) is also installed, dstack ships handler templates that wake Claude on GitHub events.

| Direction | Layer | Effect |
|---|---|---|
| Claude → human (attention) | dstack Slack webhook | Slack ping on session events (Notification, Idle, push fail/success, manual ping) |
| GitHub → Claude (action) | metarelay handler firing `claude -p` | Claude wakes on `pull_request_review`, `pull_request_review_comment`, `check_run` failures, `workflow_run` failures and acts via `claude -p` |

Run `/dstack:metarelay add-handlers` to get dstack's handler templates. Run `/dstack:metarelay install` for the metarelay setup walkthrough.
```

- [ ] **Step 3: Run full test suite (sanity check)**

Run: `npm test`
Expected: same as T7.

- [ ] **Step 4: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: rewrite Composition with metarelay section honestly"
```

- [ ] **Step 5: Spec compliance review** — subagent verifies §9 of spec: section is short (~12 lines), uses the two-direction table, mentions both slash commands, uses the correct intent (claude → human via dstack, github → claude via metarelay).

- [ ] **Step 6: Code quality review** — subagent verifies the table renders correctly in markdown, no broken cross-references to the old longer section.

---

## Phase I: KNOWN-FOLLOWUPS Update (Task 9)

### Task 9: Reorganize `docs/KNOWN-FOLLOWUPS.md`

**Files:**
- Modify: `docs/KNOWN-FOLLOWUPS.md` per spec §10

- [ ] **Step 1: Read the current `KNOWN-FOLLOWUPS.md`**

Note the existing sections:
- Deferred to Plan 4c (metarelay) — bidirectional Slack reply, daemon liveness probing
- Deferred indefinitely — pr-review regex, pre-push.ts coverage, cli.ts size
- Infrastructure — npm run test:coverage in CI, init-cli.ts coverage

- [ ] **Step 2: Move "Bidirectional Slack reply" entry to "Deferred indefinitely"**

In `docs/KNOWN-FOLLOWUPS.md`, find the existing `## Deferred to Plan 4c (metarelay)` section. Delete the section heading. Move both entries (`Bidirectional Slack reply` and `Daemon liveness probing for metarelay`) into the existing `## Deferred indefinitely (revisit on real failure)` section, but with rewritten content per spec §10.

Replace the bidirectional reply entry with:

```markdown
### Bidirectional Slack reply via metarelay or RemoteTrigger
- **What:** When a user replies to a dstack Slack thread, the reply should land back in the originating Claude Code session (or trigger a new task on the user's behalf).
- **Why deferred indefinitely:** metarelay's published schema (per its README) supports GitHub webhook events only — no Slack inbound. Realizing this feature requires one of:
  1. An upstream metarelay change to accept Slack Events API webhooks.
  2. A new dstack-side Slack listener (substantial new daemon component, public URL or tunnel required).
  3. A different architecture (e.g., RemoteTrigger / claude.ai routines, which is a separate product surface).
- **Pick up:** When one of those three paths becomes the right next step. Each is a separate plan.
```

Replace the daemon liveness probing entry with:

```markdown
### Daemon liveness probing for metarelay
- **What:** v1 metarelay detection in dstack was filesystem-only (configured ≠ running). Plan 4c removed dstack's metarelay detection entirely — `existsSync(~/.metarelay/config.yaml)` is the only check that remains, in the ship-notify nudge.
- **Why deferred indefinitely:** metarelay has its own `metarelay status` CLI. dstack adding subprocess shell-out for liveness is friction without a real user need.
- **Pick up:** If users hit confusion about "metarelay configured but not running."
```

- [ ] **Step 3: Add a new entry documenting the `metarelay.compose` deletion**

In the same `## Deferred indefinitely` section, add:

```markdown
### `metarelay.compose: always|never` schema field
- **What:** Plan 4b introduced a `metarelay: { compose: auto|always|never }` field. Plan 4c removed it after recognizing its only consumer (`ship-notify` nudge gating) didn't earn the schema surface area.
- **Why deferred:** Not deferred — deleted. If we later want a per-project metarelay opt-out, we'll re-add it with a clear consumer in mind.
- **Pick up:** Only if a real per-project use case appears.
```

- [ ] **Step 4: Verify section structure**

The final `KNOWN-FOLLOWUPS.md` should have:

- `## Deferred indefinitely (revisit on real failure)` containing: bidirectional Slack reply, daemon liveness probing, metarelay.compose deletion, pr-review regex, pre-push.ts coverage, cli.ts size
- `## Infrastructure (no plan owner yet)` containing: CI for test:coverage, init-cli.ts coverage

(No `## Deferred to Plan 4c` section anymore.)

- [ ] **Step 5: Commit**

```bash
git add docs/KNOWN-FOLLOWUPS.md
git commit -m "docs: consolidate metarelay-related followups; document schema deletion"
```

- [ ] **Step 6: Spec compliance review** — subagent verifies §10 of spec: bidirectional reply moved with rewritten content, daemon liveness probing rewritten, metarelay.compose entry added, no remaining "Deferred to Plan 4c" section.

- [ ] **Step 7: Code quality review** — subagent verifies no broken cross-references, section structure is internally consistent.

---

## Phase J: Smoke + Tag (Task 10)

### Task 10: Manual smoke + tag `v0.6.0-template-rescue`

**This task is run by the user, not a subagent.**

- [ ] **Step 1: Reinstall plugin from this branch**

In Claude Code:

```
/plugin marketplace remove dominicoconnor
/plugin marketplace add /Users/dominicoconnor/projects/dstack/.worktrees/bidirectional-slack-reply
/plugin install dstack
/reload-plugins
```

Restart Claude Code so the new hooks load.

- [ ] **Step 2: Smoke checklist (9 tests from spec §12)**

Run each, confirm expected outcome:

1. **Templates content** — Run `/dstack:metarelay add-handlers`. Expected: 4 `claude -p` handlers printed with correct schema (`event_type`, `action`, `command`, `filters` where applicable).

2. **add-handlers integration** — Copy-paste output into `~/.metarelay/config.yaml`. Run `metarelay status` (metarelay's own CLI, not dstack's). Expected: handlers parse without error.

3. **`/dstack:metarelay status`/`enable`/`disable` are gone** — Try `/dstack:metarelay status`. Expected: "Unknown subcommand: status. Valid: install, add-handlers."

4. **ship-notify nudge — not-configured** — Ensure `~/.metarelay/config.yaml` doesn't exist. Run `/dstack:ship` in a fresh session. Expected: Slack ping includes the metarelay nudge footer.

5. **ship-notify nudge — configured** — Create `~/.metarelay/config.yaml` (any minimal content). Run `/dstack:ship` in a fresh session. Expected: Slack ping has NO nudge footer.

6. **ship-notify nudge — once per session** — In a non-configured environment, run `/dstack:ship` twice in the same session. Expected: first ping has nudge, second does not.

7. **`/dstack:init` no metarelay line** — Run `/dstack:init` in a fresh repo. Expected: detection report does NOT mention metarelay.

8. **CLAUDE.md accuracy** — Read the trimmed "Composition with metarelay" section. Expected: short (~12 lines), accurate, two-direction table.

9. **KNOWN-FOLLOWUPS readability** — Read the consolidated "Bidirectional Slack reply" entry. Expected: explains the structural blocker honestly.

- [ ] **Step 3: If all pass, merge and tag**

```bash
cd /Users/dominicoconnor/projects/dstack
git -C . merge --ff-only dstack/bidirectional-slack-reply
git tag -a v0.6.0-template-rescue -m "Plan 4c complete: metarelay wrapper trim + template rescue"
git tag --list
```

Expected tags: `v0.1.0-foundation`, `v0.2.0-gates`, `v0.3.0-slack`, `v0.4.0-cleanup`, `v0.5.0-metarelay`, `v0.6.0-template-rescue`.

- [ ] **Step 4: Clean up worktree**

```bash
git -C /Users/dominicoconnor/projects/dstack worktree remove .worktrees/bidirectional-slack-reply
git -C /Users/dominicoconnor/projects/dstack branch -d dstack/bidirectional-slack-reply
```

(Or use `ExitWorktree` if the session created the worktree via that tool — but this worktree was created via bash, so manual cleanup applies.)

- [ ] **Step 5: Update tasks**

Mark all P4c tasks complete. Plan 4d (TBD) is a future planning cycle.

---

## Self-Review

This section is the controller's check after the plan lands; it does not require a subagent.

**Spec coverage check:**

| Spec §  | Item                                       | Implemented in |
|---------|--------------------------------------------|----------------|
| §1      | Goals 1-8                                  | Tasks 1-9      |
| §2      | All 9 scope items                          | Tasks 1-9      |
| §3      | Two-direction restatement                  | Task 8 (CLAUDE.md) |
| §4      | Templates rewrite                          | Task 1         |
| §5.1-2  | Delete metarelay-status, metarelay-toggle  | Task 2         |
| §5.3    | Simplify ship-notify nudge                 | Tasks 3 (logic) + 5 (tests) |
| §5.4    | Update tests                               | Tasks 2, 3, 5  |
| §6      | Delete metarelay.compose schema            | Task 4         |
| §7      | Delete metarelay from DetectionReport      | Task 6         |
| §8      | Trim slash command                         | Task 7         |
| §9      | CLAUDE.md rewrite                          | Task 8         |
| §10     | KNOWN-FOLLOWUPS update                     | Task 9         |
| §11     | Sequencing                                 | Phases A–J     |
| §12     | Manual smoke tests                         | Task 10        |
| §13     | Decisions captured                         | Controller decisions |

No gaps.

**Placeholder scan:** No "TODO", "TBD", or "implement later" in this plan.

**Type consistency check:**

- `runMetarelayHandlers` signature unchanged — used in T1 (test update), T2 (kept), T7 (slash command call).
- `runShipNotifySubcommand` body simplified in T3, fixtures updated in T5 — both reference the same `existsSync(~/.metarelay/config.yaml)` pattern.
- `DetectionReport` fields after T6: `stacks`, `sonarqube`, `coderabbit`, `metaswarm`, `gitignoreCovers` — no `metarelay`.
- `ProjectConfig` fields after T4: standard top-level keys minus `metarelay`. zod schema and TypeScript inference both reflect this.

No inconsistencies.

---

## Plan 4c → Plan 4d Handoff

After tagging `v0.6.0-template-rescue`:

- Plan 4d topic: TBD. The KNOWN-FOLLOWUPS list contains real candidates: bidirectional Slack reply (when one of the three structural paths becomes attractive), `cli.ts` size growing past 600 lines (extract subcommands into `src/subcommands/*.ts`), or new feature work entirely.
- The `cli.ts` size growth concern from Plan 4b's T3 review may be partially mitigated by Plan 4c's deletions — re-measure before adding more subcommands.
- The branch name `dstack/bidirectional-slack-reply` will be deleted after merge; future plans use accurate branch names from the start.

---

## Execution Handoff

Plan complete and saved to `docs/superpowers/plans/2026-05-07-dstack-metarelay-template-rescue.md`. Two execution options:

**1. Subagent-Driven (recommended)** — Controller dispatches a fresh subagent per task; spec compliance + code quality review subagents run between tasks. Matches Plan 4a/4b cadence.

**2. Inline Execution** — Execute tasks in this session using `superpowers:executing-plans`. Batch execution with checkpoints.

Which approach?

# dstack Plan 4c — Metarelay Wrapper Trim + Template Rescue

**Date:** 2026-05-07
**Status:** Draft, pending user review
**Author:** Dominic O'Connor (with brainstorming assistance)

---

## 1. Executive Summary

Plan 4c trims dstack's metarelay integration down to its real value (templates + delivery) and deletes the wrapper machinery that doesn't earn its keep.

Two findings drove the rescope:

1. **Plan 4b's `templates/metarelay-handlers.yml` is wrong on two axes.** It uses fabricated schema field names (`event:`, `action: slack`, `message:` — none exist in metarelay) and the wrong intent (Slack pings on GitHub events, when metarelay's actual purpose is waking AI agents via `claude -p`).

2. **Most of the wrapper around the templates doesn't earn its keep.** Auditing what dstack adds on top of metarelay revealed that the parser, status display, enable/disable toggle, schema field, and init detection line are mostly dstack-internal scaffolding — they exist because we *built* a metarelay adapter, not because users need one. The genuine value-add is the templates themselves and the convenience of delivering them.

Plan 4c keeps what earns its keep and deletes the rest.

The original Plan 4c goal (bidirectional Slack reply) is **deferred indefinitely** — metarelay does not accept Slack inbound; reaching that feature requires either an upstream metarelay change or a new dstack daemon component.

**What stays:**

- `templates/metarelay-handlers.yml` — rewritten with real schema and `claude -p` intent.
- `cli.ts metarelay-handlers` subcommand — reads the template file, prints to stdout (10 lines, doc-only).
- `/dstack:metarelay` slash command, trimmed to `install` and `add-handlers` branches.
- `ship-notify` metarelay nudge — simplified to a plain `existsSync(~/.metarelay/config.yaml)` check (no schema field, no detection helper).

**What goes:**

- `src/adapters/metarelay.ts` (and tests) — entire adapter.
- `cli.ts metarelay-status` and `metarelay-toggle` subcommands.
- `metarelay.compose` schema field in `src/config/project.ts`.
- `metarelay` field in `DetectionReport` from `src/init/infer.ts`.
- The `metarelay:` block in this repo's own `.dstack.yml`.
- `/dstack:metarelay status`, `enable`, `disable` slash command branches.

**Two orthogonal directions of attention** (the framing that drove the trim):

- **dstack Slack webhook (already built):** Claude → human. "Get the user's attention." Session events.
- **metarelay (its actual purpose):** GitHub → Claude. "Wake an AI agent on a repo event."

dstack and metarelay each handle their own direction. dstack is no longer in metarelay's runtime path; metarelay is no longer the imagined inbound layer for Slack replies.

**Goals:**

1. Rewrite `templates/metarelay-handlers.yml` with metarelay's real schema and `claude -p` handlers (PR review respond, PR comment respond, CI failure fix, workflow-run failure fix).
2. Trim `cli.ts` to retain only `metarelay-handlers` subcommand (delete `metarelay-status`, `metarelay-toggle`).
3. Trim `commands/metarelay.md` to two branches (`install`, `add-handlers`).
4. Delete `src/adapters/metarelay.ts` and its tests.
5. Delete `metarelay.compose` schema field; simplify `ship-notify` nudge logic to plain `existsSync`.
6. Delete `metarelay` field from `DetectionReport`; remove `init.md` line.
7. Rewrite `CLAUDE.md` "Composition with metarelay" section honestly.
8. Move "Bidirectional Slack reply" to "Deferred indefinitely" in `KNOWN-FOLLOWUPS.md`.

**Non-goals:**

- No new dstack runtime code beyond the trimmed `metarelay-handlers` subcommand.
- No bidirectional Slack reply.
- No new dependencies.
- No daemon liveness probing.

**Constraints:**

- TypeScript strict (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`).
- Subprocess discipline: `execFile` only via `src/utils/run.ts`.
- Coverage thresholds (gates 85%, config 85%) maintained — net coverage will *rise* since we're deleting glue code.
- Pre-commit gate runs lint + build + test on every commit.

**Success criteria:**

- `npm test` green.
- `npm run typecheck` clean.
- `npm run test:coverage` thresholds met.
- A user runs `/dstack:metarelay add-handlers`, copy-pastes the output into `~/.metarelay/config.yaml`, and metarelay parses it without error.
- `/dstack:metarelay status`/`enable`/`disable` no longer exist (or report "not implemented" via the slash command's unknown-subcommand path).
- `CLAUDE.md`'s "Composition with metarelay" section is short, accurate, and aligned with the new intent.

---

## 2. Scope

| # | Item | Files | Net delta |
|---|---|---|---|
| 1 | Rewrite handler templates with real schema + correct intent | `templates/metarelay-handlers.yml` | rewrite |
| 2 | Delete metarelay adapter + tests | `src/adapters/metarelay.ts`, `src/adapters/metarelay.test.ts`, `hooks/dist/adapters/metarelay.js{,.map}` | delete |
| 3 | Delete `metarelay-status` + `metarelay-toggle` subcommands; simplify ship-notify nudge | `src/cli.ts`, `src/cli.test.ts` | delete + simplify |
| 4 | Delete `metarelay.compose` schema field | `src/config/project.ts`, `src/config/project.test.ts` | delete |
| 5 | Delete `metarelay` field from DetectionReport; remove init.md line | `src/init/infer.ts`, `src/init/infer.test.ts`, `commands/init.md` | delete |
| 6 | Trim slash command to `install` + `add-handlers` only | `commands/metarelay.md` | trim |
| 7 | Rewrite `CLAUDE.md` "Composition with metarelay" section | `CLAUDE.md` | rewrite |
| 8 | Update `.dstack.yml` (remove `metarelay:` block) | `.dstack.yml` | delete |
| 9 | Move "Bidirectional Slack reply" to "Deferred indefinitely" + housekeep | `docs/KNOWN-FOLLOWUPS.md` | rewrite |

---

## 3. The Two Directions, Restated

| Direction | Layer | Trigger | Effect |
|---|---|---|---|
| Claude → human (attention) | dstack Slack webhook | Session events: Notification, Idle, push fail/success, manual ping | User gets a Slack ping with `[<repo>/<branch>/s<sid>]` prefix |
| GitHub → Claude (action) | metarelay daemon | GitHub webhook events: PR review, PR comment, check_run, workflow_run | Claude wakes via `claude -p '<prompt>'` and acts on the repo |

dstack provides the **handler templates** for the GitHub→Claude direction. dstack does NOT participate in metarelay's runtime path.

---

## 4. `templates/metarelay-handlers.yml` Rewrite

Four handlers using metarelay's real schema. Drop into the user's `~/.metarelay/config.yaml` under `handlers:`.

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

**Schema fields used:**

| Field | Meaning |
|---|---|
| `name` | Handler identifier. |
| `event_type` | Top-level GitHub event (`check_run`, `pull_request_review`, etc.). |
| `action` | GitHub event sub-action (`"completed"`, `"submitted"`, `"created"`). |
| `command` | Shell command. metarelay resolves `{{...}}` against the event payload, then runs it. |
| `filters` | Array of expressions; handler fires only if all evaluate truthy. |

**Notes:**

- The `{{...}}` paths assume metarelay's variable resolution mirrors GitHub webhook payload structure (`payload.review.user.login`, etc.). The implementer verifies against metarelay's docs (or a live daemon) before merging.
- `filters:` only used where the GitHub event fires for both success and failure (check_run, workflow_run). PR review submissions and PR comment creations don't need filtering.
- Each command is a single `claude -p` invocation with a brief, directive prompt. Claude figures out the rest from repo context.

---

## 5. `cli.ts` Trim

### 5.1 What goes

Delete entirely:

- `runMetarelayStatus` function
- `runMetarelayToggle` function
- The two corresponding dispatcher branches (`if (subcommand === 'metarelay-status')`, `if (subcommand === 'metarelay-toggle')`)

These exist purely to display dstack-parsed metarelay config and toggle a flag that itself is being deleted (§6).

### 5.2 What stays

- `runMetarelayHandlers` function — keep. Reads `templates/metarelay-handlers.yml` (resolves both `src/` and `hooks/dist/` cli locations), writes to stdout. ~15 lines.
- The `'metarelay-handlers'` dispatcher branch — keep.

### 5.3 `runShipNotifySubcommand` nudge logic — simplify

Plan 4b's ship-notify reads `metarelay.compose` from project config, calls `decideMetarelayCompose(detection, compose)`, branches on the result. With `metarelay.compose` deleted (§6) and the metarelay adapter deleted (§5.1), the nudge logic shrinks to:

```ts
// BEFORE (Plan 4b)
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

```ts
// AFTER (Plan 4c)
const metarelayConfigured = existsSync(
  join(inputs.homeDir, '.metarelay', 'config.yaml'),
);
let nudge: string | null = null;
if (!metarelayConfigured && !readNudgeShown(inputs.homeDir, ctx.fullSid)) {
  nudge = METARELAY_NUDGE;
  markNudgeShown(inputs.homeDir, ctx.fullSid);
}
```

`readNudgeShown` and `markNudgeShown` (in `src/adapters/slack.ts`) stay — those are dstack-internal nudge state, not metarelay-aware.

`existsSync` is honest: "config file present" approximates "user has metarelay set up." If the file is malformed, the nudge still suppresses (matches the old "invalid-config" branch's behavior, which also didn't show the nudge). Good enough.

### 5.4 Tests

- `metarelay-status subcommand` describe block (5+ tests): **delete**.
- `metarelay-toggle subcommand` describe block (4 tests): **delete**.
- `metarelay-handlers subcommand` describe block (1 test): **keep**.
- `ship-notify subcommand` nudge tests (3 tests on nudge first-call/suppress-second/suppress-when-configured): **keep**, but simplify fixtures — no `metarelay.compose` field needed in `.dstack.yml`; "configured" case just creates `~/.metarelay/config.yaml` in the test homeDir.
- Imports for `runMetarelayStatus`/`runMetarelayToggle`: **delete**.

Net cli test reduction: ~13 fewer tests but tighter, more focused.

---

## 6. `metarelay.compose` Schema Field — Delete

### 6.1 `src/config/project.ts`

Delete the entire `metarelay:` block from `ProjectConfigSchema`:

```ts
// DELETE
metarelay: z
  .object({
    compose: z.enum(['auto', 'always', 'never']).default('auto'),
  })
  .default({ compose: 'auto' }),
```

### 6.2 `src/config/project.test.ts`

Delete the `describe('metarelay schema', …)` block (4 tests).

### 6.3 `.dstack.yml` (this repo)

Delete the lines:

```yaml
metarelay:
  compose: auto
```

### 6.4 No migration concerns

The plugin is nascent and `metarelay.compose` is fresh from Plan 4b. If any downstream user has it set, the strict schema will reject the YAML on parse — which we want, so the user knows it's gone. The KNOWN-FOLLOWUPS entry will note this.

---

## 7. `DetectionReport` Trim

### 7.1 `src/init/infer.ts`

Delete:

```ts
// DELETE from DetectionReport interface
metarelay: 'configured' | 'not-configured' | 'invalid';
```

Delete the metarelay detection call inside `inferFromRepo`:

```ts
// DELETE
const detection = detectMetarelay(home);
const metarelayState: 'configured' | 'not-configured' | 'invalid' =
  detection.kind === 'configured'
    ? 'configured'
    : detection.kind === 'invalid'
      ? 'invalid'
      : 'not-configured';
```

The `InferOptions` interface with optional `homeDir` stays — it was added for testability and is harmless without metarelay detection. (Or it can be removed if nothing else uses it. Implementer's call.)

The draft `ProjectConfig` no longer includes `metarelay` (since the schema field is deleted in §6).

### 7.2 `src/init/infer.test.ts`

Delete the `describe('inferFromRepo metarelay detection', …)` block (3 tests).

### 7.3 `commands/init.md`

Delete the metarelay line from Step 2's detection report. The other detected items (stacks, sonarqube, coderabbit, metaswarm) stay.

---

## 8. `commands/metarelay.md` Trim

Delete the `status`, `enable`, `disable` branches. Keep `install` and `add-handlers`. Update the argument-hint frontmatter.

The `unknown` branch stays — it now lists the two valid subcommands ("Valid: install, add-handlers").

---

## 9. `CLAUDE.md` "Composition with metarelay" Rewrite

Replace the current section with:

```markdown
## Composition with metarelay

dstack works standalone. When [metarelay](https://github.com/dsifry/metarelay) is also installed, dstack ships handler templates that wake Claude on GitHub events.

| Direction | Layer | Effect |
|---|---|---|
| Claude → human (attention) | dstack Slack webhook | Slack ping on session events (Notification, Idle, push fail/success, manual ping) |
| GitHub → Claude (action) | metarelay handler firing `claude -p` | Claude wakes on `pull_request_review`, `pull_request_review_comment`, `check_run` failures, `workflow_run` failures and acts via `claude -p` |

Run `/dstack:metarelay add-handlers` to get dstack's handler templates. Run `/dstack:metarelay install` for the metarelay setup walkthrough.
```

Half the length of the current section. Honest about what dstack contributes.

---

## 10. `KNOWN-FOLLOWUPS.md` Updates

Reorganize. The "Deferred to Plan 4b (metarelay)" and "Deferred to Plan 4c" sections both mention bidirectional Slack reply — consolidate into a single "Deferred indefinitely (structural blocker)" entry with the honest description:

```markdown
### Bidirectional Slack reply via metarelay or RemoteTrigger
- **What:** When a user replies to a dstack Slack thread, the reply should land back in the originating Claude Code session (or trigger a new task on the user's behalf).
- **Why deferred indefinitely:** metarelay's published schema (per its README) supports GitHub webhook events only — no Slack inbound. Realizing this feature requires one of:
  1. An upstream metarelay change to accept Slack Events API webhooks.
  2. A new dstack-side Slack listener (substantial new daemon component, public URL or tunnel required).
  3. A different architecture (e.g., RemoteTrigger / claude.ai routines, which is a separate product surface).
- **Pick up:** When one of those three paths becomes the right next step. Each is a separate plan.

### `metarelay.compose: always|never` schema field
- **What:** Plan 4b introduced a `metarelay: { compose: auto|always|never }` field. Plan 4c removed it after recognizing its only consumer (`ship-notify` nudge gating) didn't earn the schema surface area.
- **Why deferred:** Not deferred — deleted. If we later want a per-project metarelay opt-out, we'll re-add it with a clear consumer in mind.
- **Pick up:** Only if a real per-project use case appears.
```

---

## 11. Sequencing

Nine tasks, linear. Most are deletions or rewrites of small files. Estimated implementer time per task: 5–20 min.

| Task | Item | Why this slot |
|---|---|---|
| T1 | Templates rewrite (`templates/metarelay-handlers.yml`) | Independent; can land first. The single substantive change. |
| T2 | Delete `metarelay-status` + `metarelay-toggle` cli + tests | Independent of templates. |
| T3 | Delete `src/adapters/metarelay.ts` + tests | After T2 (since T2's cli code no longer imports from the adapter). |
| T4 | Delete `metarelay.compose` schema field + tests; migrate `.dstack.yml` | Independent. |
| T5 | Simplify `ship-notify` nudge to `existsSync` check; update tests | After T3 (no longer imports `detectMetarelay`) and T4 (no longer reads `metarelay.compose`). |
| T6 | Delete `metarelay` field from `DetectionReport`; update infer.ts and tests; remove init.md line | After T3 (no longer imports `detectMetarelay`). |
| T7 | Trim `commands/metarelay.md` to `install` + `add-handlers` only | Independent. |
| T8 | Rewrite `CLAUDE.md` "Composition with metarelay" section | Independent. |
| T9 | Update `KNOWN-FOLLOWUPS.md` | Last; references everything else. |
| T10 | Manual smoke + tag `v0.6.0-template-rescue` | User-run final. |

T1, T4, T7, T8, T9 are independent of each other and could parallelize. Sequencing as listed for predictability and to keep the pre-commit gate green at every step.

---

## 12. Manual Smoke Tests (Task 10)

Run after T1–T9 land, before tagging.

1. **Templates content** — Run `/dstack:metarelay add-handlers`. Expected: 4 `claude -p` handlers printed with correct schema (`event_type`, `action`, `command`, `filters` where applicable).
2. **add-handlers integration** — Copy-paste output into `~/.metarelay/config.yaml`. Run `metarelay status` (metarelay's own CLI, not dstack's). Expected: handlers parse without error.
3. **`/dstack:metarelay status`/`enable`/`disable` are gone** — Try `/dstack:metarelay status`. Expected: "Unknown subcommand: status. Valid: install, add-handlers."
4. **ship-notify nudge — not-configured** — Ensure `~/.metarelay/config.yaml` doesn't exist. Run `/dstack:ship` in a fresh session. Expected: Slack ping includes the metarelay nudge footer.
5. **ship-notify nudge — configured** — Create `~/.metarelay/config.yaml`. Run `/dstack:ship` in a fresh session. Expected: Slack ping has NO nudge footer.
6. **ship-notify nudge — once per session** — In a non-configured environment, run `/dstack:ship` twice in the same session. Expected: first ping has nudge, second does not.
7. **`/dstack:init` no metarelay line** — Run `/dstack:init` in a fresh repo. Expected: detection report does NOT mention metarelay.
8. **CLAUDE.md accuracy** — Read the trimmed "Composition with metarelay" section. Expected: short, accurate, two-direction table.
9. **KNOWN-FOLLOWUPS readability** — Read the consolidated "Bidirectional Slack reply" entry. Expected: explains the structural blocker honestly.

After all pass: tag `v0.6.0-template-rescue`.

---

## 13. Decisions Made During Brainstorming

| # | Decision | Rationale |
|---|---|---|
| 1 | Plan 4c rescoped from "bidirectional Slack reply" to "metarelay wrapper trim + template rescue" | Cross-checking metarelay's README revealed (a) Plan 4b shipped templates with fabricated schema and wrong intent, (b) bidirectional Slack reply isn't reachable through metarelay today. The trim+rescue ships in days; bidirectional reply is multi-week with unclear architecture. |
| 2 | Delete the metarelay adapter, status display, toggle, schema field, init detection — keep only templates + delivery | Audit revealed most of the wrapper was dstack-internal scaffolding. The genuine value-add is the handler templates. Wrapper code that exists "because we built an adapter" doesn't earn its keep. |
| 3 | dstack stays out of metarelay's runtime path | metarelay's design is "subprocess shell command per event." Templates use raw `claude -p` per metarelay's canonical pattern. dstack is a config-provider only. |
| 4 | Templates wake Claude (`claude -p`), not Slack-ping the user | metarelay's purpose is waking AI agents on events. Slack pings are dstack's webhook's job (session events). Two orthogonal directions, kept separate. |
| 5 | `ship-notify` nudge logic simplified to plain `existsSync` | The decision matrix from `decideMetarelayCompose` (3 detection states × 3 flag values = 9 cases) collapses to a binary "config file exists or not" once `metarelay.compose` is deleted. Two lines vs nine cases. |
| 6 | Bidirectional Slack reply moved to "Deferred indefinitely" | The blocker is structural: metarelay doesn't accept Slack inbound. Three paths to unblock, each its own plan. |
| 7 | Tag the trim release `v0.6.0-template-rescue` | Reflects the rescue scope. v0.5.0-metarelay (Plan 4b) is preserved as where the broken templates first landed. |

---

## 14. Out of Scope

- **Bidirectional Slack reply.** Deferred indefinitely — see §13.6.
- **Daemon liveness probing for metarelay.** Out of scope. metarelay has its own `metarelay status`.
- **Slack pings on GitHub events.** Different feature; dstack would need its own webhook receiver or curl-style metarelay handlers. Not part of the rescue.
- **`add-handlers` writing to `~/.metarelay/config.yaml` directly.** Stays as copy-paste flow per Plan 4b.
- **RemoteTrigger / claude.ai routines.** Separate product surface; not pursued.
- **Per-project metarelay opt-out.** Deleted with `metarelay.compose`. Re-add when a real use case appears.

---

## 15. Approval

This spec is ready for user review. After approval, the next step is invoking `superpowers:writing-plans` to produce the implementation plan at `docs/superpowers/plans/2026-05-07-dstack-metarelay-template-rescue.md`.

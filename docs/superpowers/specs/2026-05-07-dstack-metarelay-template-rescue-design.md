# dstack Plan 4c — Metarelay Template Rescue + Intent Realignment

**Date:** 2026-05-07
**Status:** Draft, pending user review
**Author:** Dominic O'Connor (with brainstorming assistance)

---

## 1. Executive Summary

Plan 4c rescues the metarelay integration shipped in Plan 4b. Two problems surfaced when we cross-checked against metarelay's actual README:

1. **Schema mismatch.** Plan 4b's `templates/metarelay-handlers.yml` uses fabricated field names (`event:`, `action: slack`, `message:`). Real metarelay handlers use `event_type:`, `action:` (a GitHub event sub-action like `"completed"` or `"submitted"`), `command:` (the shell command to run), and `filters:` (an array of expressions).
2. **Intent mismatch.** Plan 4b's templates send Slack pings on GitHub events. metarelay's actual purpose, per its README, is to **wake an AI agent** on repo events — its canonical handler is `command: claude -p '...investigate and push a fix...'`. Slack pings on GitHub events is a different feature entirely, and metarelay isn't the natural layer for it.

These two problems are entangled: fixing the schema while keeping the wrong intent would just produce schema-correct templates that still mis-use metarelay. We fix both at once.

The original Plan 4c goal — bidirectional Slack reply — is **deferred indefinitely**. metarelay does not accept Slack inbound (its README confirms only GitHub events: `check_run`, `check_suite`, `workflow_run`, `pull_request_review`, `pull_request_review_comment`). Realizing bidirectional Slack reply would require either an upstream metarelay capability or a new dstack-side daemon — both substantial new directions, neither anchored well enough today.

**Two orthogonal directions of attention** (clarified by this brainstorm):

- **dstack Slack webhook (already built):** Claude → human attention. Session events: Notification, Idle, push fail/success, manual ping.
- **metarelay (its actual purpose):** GitHub → Claude. Wake an AI agent on repo events.

Plan 4c keeps these clean: dstack stays out of metarelay's runtime path; metarelay stays out of the human-attention path.

**Goals:**

1. Correct `src/adapters/metarelay.ts` to parse metarelay's real schema (`event_type`, `action`, `command`, `filters`).
2. Rewrite `templates/metarelay-handlers.yml` with `claude -p` handlers that wake Claude on PR reviews, PR comments, CI failures, and workflow-run failures.
3. Update `cli.ts metarelay-status` output to display the corrected fields.
4. Realign user-facing docs (`CLAUDE.md`, `commands/metarelay.md`) around the correct intent.
5. Move bidirectional Slack reply to "deferred indefinitely" in `KNOWN-FOLLOWUPS.md` with an honest blocker description.

**Non-goals:**

- No new dstack runtime code. dstack does not insert itself between metarelay and the user's Slack — metarelay handlers are pure shell commands per metarelay's design.
- No bidirectional Slack reply. Deferred until either metarelay grows Slack inbound or dstack grows a daemon component. Either is a separate plan.
- No new `cli.ts` subcommands. Status/handlers/toggle from Plan 4b stay; the runtime stays out of metarelay's flow.
- No new dependencies.

**Constraints:**

- TypeScript strict (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`).
- Subprocess discipline: `execFile` only via `src/utils/run.ts` (unchanged — no new subprocess).
- Coverage thresholds (gates 85%, config 85%) maintained.
- Pre-commit gate runs lint + build + test on every commit.

**Success criteria:**

- `npm test` green.
- `npm run typecheck` clean.
- `npm run test:coverage` thresholds met.
- A user runs `/dstack:metarelay add-handlers`, copy-pastes the output into `~/.metarelay/config.yaml`, and metarelay parses it without error.
- `/dstack:metarelay status` shows handlers using their real schema fields.
- `CLAUDE.md`'s "Composition with metarelay" table accurately describes what dstack-shipped handlers do (wake Claude, not Slack-ping).

---

## 2. Scope

| # | Item | Files |
|---|---|---|
| 1 | Adapter parser uses real metarelay schema | `src/adapters/metarelay.ts`, `src/adapters/metarelay.test.ts` |
| 2 | `templates/metarelay-handlers.yml` rewritten with `claude -p` handlers | `templates/metarelay-handlers.yml` |
| 3 | `metarelay-status` output displays new fields | `src/cli.ts`, `src/cli.test.ts` |
| 4 | `commands/metarelay.md` add-handlers help text + install walkthrough updated for correct intent | `commands/metarelay.md` |
| 5 | `CLAUDE.md` "Composition with metarelay" table rewritten | `CLAUDE.md` |
| 6 | `KNOWN-FOLLOWUPS.md` honestly describes the Slack inbound blocker | `docs/KNOWN-FOLLOWUPS.md` |

---

## 3. Real Metarelay Schema

The README's canonical example:

```yaml
handlers:
  - name: "fix-ci-failure"
    event_type: "check_run"
    action: "completed"
    command: >-
      claude -p 'CI check "{{summary}}" failed on branch {{ref}}
      in {{repo}}. Conclusion: {{payload.conclusion}}.
      Investigate the failure and push a fix.'
    filters:
      - "payload.conclusion == 'failure'"
```

**Real fields:**

| Field | Type | Meaning |
|---|---|---|
| `name` | string | Handler identifier. |
| `event_type` | string | Top-level GitHub event (`check_run`, `check_suite`, `workflow_run`, `pull_request_review`, `pull_request_review_comment`). |
| `action` | string | GitHub event sub-action (e.g., `"completed"`, `"submitted"`, `"created"`). NOT a discriminator for `slack` vs `claude_p`. |
| `command` | string | Shell command. metarelay resolves `{{...}}` template variables against the event payload, then runs it. |
| `filters` | string[] | Array of expressions. Handler fires only if all filters evaluate truthy. |

**Plan 4b got each of these wrong.** The shipped templates used `event:`, `action: slack`, `message:` — none of which are real metarelay fields.

**Template variables:** metarelay resolves `{{repo}}`, `{{ref}}`, `{{summary}}`, `{{payload.X.Y}}` and others. The exact list is metarelay's contract; we use the variables shown in the README example (which lines up with how GitHub event payloads are structured).

---

## 4. Adapter Parser Changes (`src/adapters/metarelay.ts`)

### 4.1 New `MetarelayHandler` interface

Replace the current shape:

```ts
// BEFORE (Plan 4b — wrong)
export interface MetarelayHandler {
  name: string;
  event: string;
  action: 'slack' | 'claude_p' | 'unknown';
  raw: Record<string, unknown>;
}
```

with:

```ts
// AFTER
export interface MetarelayHandler {
  name: string;
  event_type: string;       // e.g., "check_run", "pull_request_review"
  action: string;           // e.g., "completed", "submitted", "created"
  command: string;          // shell command with {{...}} template variables
  filters: string[];        // optional, defaults to empty array
  raw: Record<string, unknown>;  // pass-through for fields we don't model
}
```

### 4.2 Parser logic update

`detectMetarelay` already validates that the YAML root is an object and `handlers` is an array. The per-handler parse changes to require `name`, `event_type`, `action`, `command` (all strings) — drop a handler that's missing any of these. `filters` is optional and defaults to `[]` if missing.

### 4.3 Tests

`src/adapters/metarelay.test.ts` is rewritten against the real schema. Test cases:

1. Missing `~/.metarelay/config.yaml` → `not-configured` (unchanged).
2. Valid handlers → `configured` with parsed fields. Fixture uses real-schema YAML.
3. Malformed YAML → `invalid` (unchanged).
4. Empty handlers array → `configured` with `handlers: []`.
5. Handler missing required field (e.g., no `command`) → handler dropped from `handlers[]`, no error.
6. Handler with `filters: ["payload.conclusion == 'failure'"]` → preserved as `filters: [...]`.
7. Unknown top-level fields preserved in `raw` for forward compatibility.
8. Existing T1 hardening cases (handlers as string, root as array, etc.) still pass.

### 4.4 `decideMetarelayCompose` unchanged

The compose decision helper takes a `MetarelayDetection` opaquely — no schema knowledge. Unchanged.

---

## 5. `templates/metarelay-handlers.yml` Rewrite

Four handlers. All use `claude -p` to wake Claude. Templates use metarelay's `{{...}}` variable substitution against the GitHub event payload. Drop into the user's `~/.metarelay/config.yaml` under `handlers:`.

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

**Notes on the templates:**

- The exact `{{...}}` paths reflect GitHub webhook payload structure (`payload.review.user.login`, `payload.pull_request.number`, etc.). If metarelay's variable resolution differs, the implementer adjusts during the templates task — the implementer should verify against `metarelay`'s docs (or by running the daemon) before merging.
- `filters:` only used where the GitHub event fires for both success and failure (check_run, workflow_run). PR review submissions and PR comment creations don't need filtering — every event is interesting.
- Each command is a single `claude -p` invocation with a brief, directive prompt. Claude figures out the rest based on context.

---

## 6. `cli.ts metarelay-status` Output

The current status output displays handler entries like:

```
- dstack-pr-review-ping (event: pull_request.review.submitted, action: slack)
```

After Plan 4c:

```
- dstack-pr-review-respond (event_type: pull_request_review, action: submitted)
    → claude -p 'A PR review was submitted on {{repo}} PR #...'
```

The second line shows the first ~80 chars of `command:` so the user sees what each handler will do. Filters, when present, append a third line:

```
- dstack-ci-failure-fix (event_type: check_run, action: completed)
    → claude -p 'CI check "{{summary}}" failed on branch {{ref}}...'
    Filters: payload.conclusion == 'failure'
```

Rationale: under the new schema, `action` is opaque (a GitHub sub-action string) so it's not informative on its own — the user wants to see what command will run.

Test changes:
- Existing `metarelay-status subcommand` tests use real-schema fixtures.
- Assertions check for the new field names and the truncated command line.

---

## 7. Docs Updates

### 7.1 `commands/metarelay.md`

Two changes:

1. **`install` walkthrough:** the YAML example currently shows `# Add handlers here. Run /dstack:metarelay add-handlers for dstack defaults.` — keep this, no change. The walkthrough is general.
2. **`add-handlers` instruction text:** today says "Add this YAML under the `handlers:` key in `~/.metarelay/config.yaml`:" — keep, but add a sentence: "These handlers wake Claude (`claude -p`) on GitHub events so Claude can act automatically (address reviews, investigate CI failures, etc.). They do not send Slack notifications — that's what dstack's session-event Slack pings are for."

### 7.2 `CLAUDE.md` "Composition with metarelay" table

Current table claims metarelay adds Slack pings for PR reviews, PR comments, CI failures, etc. **That's the wrong intent.** Replace the table:

```markdown
| Direction | Without metarelay | With metarelay |
|---|---|---|
| Claude → human (session events) | Slack ping | Slack ping (same — dstack's webhook is independent of metarelay) |
| GitHub → Claude (repo events) | None | Claude wakes on `pull_request_review`, `pull_request_review_comment`, `check_run` failures, `workflow_run` failures and acts via `claude -p` |
```

The intro paragraph also needs an edit to reflect the corrected intent: emphasize that metarelay routes GitHub events to a local Claude session, not that it adds Slack pings.

### 7.3 `commands/init.md`

The `metarelay: <state>` line in the detection report (added in Plan 4b T9) is unchanged — it just reports config presence. No edit needed.

---

## 8. `KNOWN-FOLLOWUPS.md` Updates

Move the "Bidirectional Slack reply" entry from "Deferred to Plan 4c" to **"Deferred indefinitely (real-world blocker)"** with an honest description:

```markdown
### Bidirectional Slack reply via metarelay or RemoteTrigger
- **What:** When a user replies to a dstack Slack thread, the reply should land back in the originating Claude Code session (or trigger a new task).
- **Why deferred indefinitely:** metarelay's published schema (per its README) supports GitHub webhook events only — no Slack inbound. Realizing this feature requires either:
  1. An upstream metarelay change to accept Slack Events API webhooks, OR
  2. A new dstack-side Slack listener (substantial new daemon component, public URL or tunnel required), OR
  3. A different architecture entirely (e.g., RemoteTrigger / claude.ai routines, which is a separate product surface).
- **Pick up:** When one of those three paths becomes the right next step. Each is a separate plan in scope.
```

Remove the "Deferred to Plan 4c" entry for "Daemon liveness probing" — that was paired with bidirectional Slack reply and isn't relevant in isolation. Move the conceptual text into a new entry under "Deferred indefinitely":

```markdown
### Daemon liveness probing for metarelay
- **What:** v1 metarelay detection in dstack is filesystem-only; we don't probe whether the daemon is actually running.
- **Why deferred indefinitely:** metarelay's CLI status command exists (`metarelay status`) but adding a subprocess shell-out for a "configured ≠ running" reality check has not produced a real user need. Filesystem detection is honest about its limit.
- **Pick up:** If users hit confusion about "metarelay configured but not running."
```

---

## 9. Sequencing

Six tasks. Linear, no parallelism warranted at this scope.

| Task | Item | Why this slot |
|---|---|---|
| T1 | Adapter parser (real schema) + tests | Foundation — every later task references the new field names |
| T2 | `templates/metarelay-handlers.yml` rewrite | Independent file; can land anytime after T1 |
| T3 | `cli.ts metarelay-status` output update + tests | Consumes T1's new `MetarelayHandler` shape |
| T4 | `commands/metarelay.md` text updates | Independent of T1-T3 |
| T5 | `CLAUDE.md` "Composition with metarelay" table rewrite | Independent of T1-T4 |
| T6 | `KNOWN-FOLLOWUPS.md` updates | Independent; last so it can reference what shipped |
| T7 | Manual smoke + tag `v0.6.0-template-rescue` | User-run final |

Tasks T1–T6 run sequentially via subagent-driven development. Each gets implementer + spec compliance review + code quality review.

---

## 10. Manual Smoke Tests (Task 7)

Run after T1–T6 land, before tagging.

1. **Schema parsing** — Create `~/.metarelay/config.yaml` with one real-schema handler (e.g., the `dstack-ci-failure-fix` example). Run `/dstack:metarelay status`. Expected: handler shown with `event_type`, `action`, command preview, filter.
2. **Schema rejection** — Replace handler with old-schema entry (`event:`, `action: slack`). Run `/dstack:metarelay status`. Expected: handler dropped (missing required `command` field), shown count is 0.
3. **add-handlers content** — Run `/dstack:metarelay add-handlers`. Expected: 4 `claude -p` handlers printed, each with `event_type`, `action`, `command`, optionally `filters`.
4. **add-handlers integration** — Copy-paste the output into `~/.metarelay/config.yaml`. Run `/dstack:metarelay status`. Expected: 4 handlers parsed and displayed correctly.
5. **CLAUDE.md accuracy** — Read the "Composition with metarelay" section. Confirm the table accurately describes what dstack-shipped handlers do (wake Claude, not Slack-ping).
6. **KNOWN-FOLLOWUPS readability** — Read the "Bidirectional Slack reply" entry. Confirm it explains the blocker honestly without overstating.

After all pass: tag `v0.6.0-template-rescue`.

---

## 11. Decisions Made During Brainstorming

| # | Decision | Rationale |
|---|---|---|
| 1 | Plan 4c rescoped from "bidirectional Slack reply" to "metarelay templates rescue" | Cross-checking metarelay's README revealed two foundational issues with Plan 4b's templates AND that bidirectional Slack reply isn't reachable through metarelay today. The rescue is high-value and ships in days; bidirectional reply is a multi-week effort with unclear architecture. |
| 2 | dstack stays out of metarelay's runtime path | metarelay's design is "subprocess shell command per event." Inserting a `cli.ts metarelay-slack-ping` subcommand would couple dstack to a runtime where it doesn't naturally belong. Templates use raw `claude -p` per metarelay's canonical pattern. |
| 3 | Templates wake Claude (`claude -p`), not Slack-ping the user | metarelay's README example is `claude -p '...investigate the failure and push a fix...'` — that IS metarelay's purpose. Slack pings are dstack's webhook's job (session events). The two flows are orthogonal: Claude→human via dstack Slack, GitHub→Claude via metarelay. |
| 4 | `MetarelayHandler` interface fields renamed to match real schema | `event_type`, `action`, `command`, `filters` — the actual metarelay schema. Plan 4b used fabricated names. |
| 5 | `metarelay-status` output displays the truncated `command` field | Under real schema, `action` is opaque (a GitHub sub-action string). The command is what the user wants to see — what will Claude be told to do? |
| 6 | No new dstack runtime code | Plan 4c is config + docs + parser. dstack is a config-provider, not a runtime participant in metarelay's flow. |
| 7 | Bidirectional Slack reply moved to "Deferred indefinitely" | The blocker is structural, not engineering effort. Either metarelay grows Slack inbound, or dstack grows a daemon, or we use a different architecture. Each is a separate plan. |
| 8 | Tag the rescue release `v0.6.0-template-rescue` | Reflects the rescue scope. Plan 4b's `v0.5.0-metarelay` is preserved as the release where the broken templates landed. |

---

## 12. Out of Scope (Deferred or Out of Plan)

- **Bidirectional Slack reply.** Deferred indefinitely — see §11.7.
- **Daemon liveness probing.** Deferred indefinitely — filesystem detection is honest.
- **Slack pings on GitHub events.** A different feature; dstack would need to either provide its own webhook receiver or add curl-style metarelay handlers. Not part of the rescue scope.
- **`add-handlers` writing to `~/.metarelay/config.yaml` directly.** Plan 4b kept this as a copy-paste flow; rescue doesn't touch the UX. Mutating user config remains a one-way risk.
- **RemoteTrigger / claude.ai routines.** A whole separate product surface; not pursued in this plan.

---

## 13. Approval

This spec is ready for user review. After approval, the next step is invoking `superpowers:writing-plans` to produce the implementation plan at `docs/superpowers/plans/2026-05-07-dstack-metarelay-template-rescue.md`.

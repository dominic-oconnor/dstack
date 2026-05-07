# dstack Plan 4b — Metarelay Foundation + Outbound Slack Richness

**Date:** 2026-05-07
**Status:** Draft, pending user review
**Author:** Dominic O'Connor (with brainstorming assistance)

---

## 1. Executive Summary

Plan 4b implements the metarelay-side scaffolding from the original spec §13 (detection, slash command, handler templates, init/CLAUDE.md docs), plus closes two Plan 3 follow-ups that share the "Slack message content" theme (`ship-notify` for postPushSuccess, Stop hook transcript parsing for "Last: \<truncated>"). Ships as `v0.5.0-metarelay`.

The bidirectional Slack reply path — the architecturally substantial piece that motivates metarelay's existence — is deferred to Plan 4c. 4b makes metarelay *visible* to dstack and adds the small remaining outbound Slack improvements; 4c makes Slack a real conversation surface.

**Goals:**

1. Make metarelay's presence visible to dstack: `/dstack:metarelay status` reports config state; `/dstack:init` mentions it in its detection report; users see a "with vs without" comparison in `CLAUDE.md`.
2. Remove friction for users composing dstack with metarelay: `/dstack:metarelay install` walks them through the install path; `/dstack:metarelay add-handlers` prints copy-pasteable handler YAML; `/dstack:metarelay enable|disable` lets users override auto-detection per project.
3. Close the postPushSuccess Slack ping Plan 3 deferred: `/dstack:ship` ends with a Slack ping including the PR URL.
4. Close the "Last: \<truncated>" Stop hook detail Plan 3 deferred: idle pings include a snippet of Claude's last message when the transcript is parseable, falling back gracefully when not.
5. Subtly nudge unconfigured users toward metarelay via a one-per-session ship footer.

**Non-goals (Plan 4c or later):**

- Bidirectional Slack reply via `RemoteTrigger`. Session-ID round-tripping, Slack-event flow, and `claude -p` invocation belong in their own design conversation.
- Daemon liveness probing. v1 metarelay detection is filesystem-only; "configured" ≠ "running." `/dstack:metarelay status` is honest about this.
- Interactive subprocess install. dstack never runs `pip install` itself.
- Per-handler gating in dstack — that's metarelay's concern.
- Slack Block Kit — plain mrkdwn forever for now.

**Constraints:**

- Plugin continues to work standalone — no gate depends on metarelay.
- Subprocess discipline: `execFile` only via `src/utils/run.ts`.
- TypeScript strict (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`).
- Coverage thresholds (gates 85%, config 85%) maintained.
- No Slack Block Kit — plain mrkdwn only.

**Success criteria:**

- `npm test` green.
- `npm run typecheck` clean.
- `npm run test:coverage` thresholds met.
- `/dstack:metarelay status` produces accurate output for both "configured" and "not configured" states.
- `/dstack:ship` posts `[<prefix>] Pushed. PR: <url>` to Slack on success.
- Stop event Slack message reads `[<prefix>] Idle. Last: "<truncated>"` when transcript parses, `[<prefix>] Idle. Awaiting input.` when not.
- `~/.metarelay/config.yaml` is never auto-mutated by dstack.

---

## 2. Scope

| # | Item | Files |
|---|---|---|
| 1 | `metarelay.ts` adapter (detection + parser + compose decision) | `src/adapters/metarelay.ts`, tests |
| 2 | `metarelay.compose` config field | `src/config/project.ts`, tests, this repo's `.dstack.yml` |
| 3 | `cli.ts` subcommands: `metarelay-status`, `metarelay-handlers`, `metarelay-toggle` | `src/cli.ts`, tests |
| 4 | `/dstack:metarelay` slash command + handler templates | `commands/metarelay.md`, `templates/metarelay-handlers.yml` |
| 5 | Stop hook transcript parsing helper | `src/notify/transcript.ts`, tests |
| 6 | Stop handler integration + format change | `src/cli.ts`, `src/notify/format.ts`, tests |
| 7 | `cli.ts ship-notify` subcommand | `src/cli.ts`, tests |
| 8 | `/dstack:ship` Step 6 wires ship-notify | `commands/ship.md` |
| 9 | `/dstack:init` metarelay detection line | `commands/init.md`, `src/init/infer.ts`, tests |
| 10 | `CLAUDE.md` "Composition with metarelay" section | `CLAUDE.md` (root) |
| 11 | Delete `HookInput.tool_name?` carryover | `src/cli.ts` |

---

## 3. Metarelay Adapter

### 3.1 `src/adapters/metarelay.ts` contract

Pure detection + parsing. No subprocess. No mutation.

```ts
export interface MetarelayHandler {
  name: string;
  event: string;       // e.g., "pull_request.review.submitted"
  action: 'slack' | 'claude_p' | 'unknown';
  raw: Record<string, unknown>;  // pass-through for fields we don't model
}

export type MetarelayDetection =
  | { kind: 'configured'; configPath: string; handlers: MetarelayHandler[] }
  | { kind: 'not-configured' }
  | { kind: 'invalid'; configPath: string; error: string };

export function detectMetarelay(homeDir: string): MetarelayDetection;
```

**Behavior:**

1. Check `<homeDir>/.metarelay/config.yaml` exists. If not: `{kind: 'not-configured'}`.
2. Read + parse YAML. On parse error: `{kind: 'invalid', configPath, error}`.
3. Iterate `handlers:` block (assumed array). For each, extract `name`, `event`, `action`. Unknown fields land in `raw`.
4. Return `{kind: 'configured', configPath, handlers}`.

**What we don't do in v1:**

- No daemon liveness probe.
- No validation of GitHub event names.
- No mutation of the config file.

The `raw` pass-through field future-proofs against metarelay schema evolution: we model `name`/`event`/`action` (the fields `/dstack:metarelay status` displays), and pass everything else through unaltered.

### 3.2 Compose decision helper

```ts
export type ComposeDecision =
  | { compose: true; reason: 'auto-detected' | 'forced-always'; configPath?: string; handlers?: MetarelayHandler[] }
  | { compose: false; reason: 'not-configured' | 'forced-never' | 'invalid-config'; details?: string };

export function decideMetarelayCompose(
  detection: MetarelayDetection,
  projectFlag: 'auto' | 'always' | 'never',
): ComposeDecision;
```

Truth table (3 detection states × 3 flag values = 9 cases):

- `flag === 'never'` → `{compose: false, reason: 'forced-never'}` (regardless of detection)
- `flag === 'always'` → `{compose: true, reason: 'forced-always'}` (regardless of detection)
- `flag === 'auto'`:
  - detection `configured` → `{compose: true, reason: 'auto-detected', configPath, handlers}`
  - detection `not-configured` → `{compose: false, reason: 'not-configured'}`
  - detection `invalid` → `{compose: false, reason: 'invalid-config', details}`

Consumers (`/dstack:metarelay status`, `/dstack:init`, ship nudge) all branch on this single decision.

### 3.3 Tests

- `metarelay.test.ts` — `detectMetarelay` against fixture configs in tmpdirs:
  - missing → `not-configured`
  - valid handlers → `configured` with parsed handlers
  - malformed YAML → `invalid` with error
  - empty handlers array → `configured` with `handlers: []`
  - handlers with unknown `action` value → `action: 'unknown'`, `raw` populated
- `metarelay.test.ts` — `decideMetarelayCompose` 9-case truth table.

---

## 4. Config Schema Additions

In `src/config/project.ts`, add a top-level `metarelay` block:

```ts
metarelay: z
  .object({
    compose: z.enum(['auto', 'always', 'never']).default('auto'),
  })
  .default({ compose: 'auto' }),
```

**Compose semantics:**

- `auto` (default): if `detectMetarelay()` returns `configured`, dstack composes. Otherwise dstack acts as if metarelay isn't installed.
- `always`: dstack treats metarelay as available regardless of detection (e.g., metarelay running on a different host).
- `never`: dstack ignores metarelay entirely on this project.

The `/dstack:metarelay enable|disable` subcommands flip between `always` and `never`. Setting back to `auto` requires manual `.dstack.yml` edit (KISS — most users leave it on `auto`).

**This repo's `.dstack.yml` migration:** add `metarelay: { compose: auto }` block. Schema default would handle absence, but explicit is friendlier.

**Tests:**

- Parse valid `metarelay: { compose: auto/always/never }` blocks.
- Reject invalid enum values.
- Default to `auto` when omitted.

---

## 5. CLI Subcommands

Three new subcommands on `src/cli.ts`. Each has one job; no shared dispatch logic. All wired into the existing argv dispatcher.

### 5.1 `metarelay-status`

```
node hooks/dist/cli.js metarelay-status
  exits:    0 always (status report; not a gate)
  stdout:   formatted status report (see below)
  stderr:   nothing
```

**Output (configured):**

```
metarelay: configured
  Config:    /Users/dom/.metarelay/config.yaml
  Compose:   auto
  Handlers:  3 found
    - dstack-pr-review-ping (event: pull_request.review.submitted, action: slack)
    - dstack-ci-failure-ping (event: workflow_run.completed, action: slack)
    - comment-claude (event: issue_comment.created, action: claude_p)

  Note: liveness not verified. Run `metarelay status` to confirm the daemon is running.
```

**Output (not configured):**

```
metarelay: not configured

  Run /dstack:metarelay install for setup instructions.
```

**Output (invalid):**

```
metarelay: invalid config at /Users/dom/.metarelay/config.yaml
  Error: <yaml-error-message>
  Run /dstack:metarelay install to start fresh.
```

**Output (forced via `compose: never`):**

```
metarelay: disabled by .dstack.yml (metarelay.compose: never)

  Run /dstack:metarelay enable to override.
```

Implementation: build `MetarelayDetection` and `ComposeDecision`, branch on `compose.reason`, format accordingly.

### 5.2 `metarelay-handlers`

```
node hooks/dist/cli.js metarelay-handlers
  exits:    0 always
  stdout:   contents of templates/metarelay-handlers.yml verbatim
  stderr:   nothing
```

The file is bundled in the plugin (`templates/metarelay-handlers.yml`). Subcommand reads it relative to the cli's location and writes to stdout. No transformation.

### 5.3 `metarelay-toggle <enable|disable>`

```
node hooks/dist/cli.js metarelay-toggle enable    # sets metarelay.compose: always
node hooks/dist/cli.js metarelay-toggle disable   # sets metarelay.compose: never
  exits:    0 on success, 1 on argv or file error
  stdout:   "Set metarelay.compose: <value> in .dstack.yml" on success
  stderr:   error on missing/malformed .dstack.yml
```

**Behavior:**

1. Find `.dstack.yml` from `process.cwd()` upward (use existing repo-root logic).
2. Read + parse. If missing or invalid: stderr error, exit 1.
3. Set `metarelay.compose`. Use the `yaml` library's roundtrip support if available; otherwise reformat (acceptable since dstack manages this file).
4. Atomic write (temp + rename).
5. Stdout confirmation.

### 5.4 Tests

- `cli.test.ts` — `metarelay-status` produces expected output for each detection × compose combination.
- `cli.test.ts` — `metarelay-handlers` reads the template file and writes it to stdout.
- `cli.test.ts` — `metarelay-toggle enable`/`disable` writes the field; missing `.dstack.yml` errors; argv validation.

---

## 6. `/dstack:metarelay` Slash Command

Single command file at `commands/metarelay.md`. Argument shape: `/dstack:metarelay [status|install|add-handlers|enable|disable]`. No args → `status`.

**Body** (paraphrased):

```
1. Determine subcommand from $ARGUMENTS. Default to "status".
2. Run `git rev-parse --show-toplevel` for repo context (abort if not a git repo).
3. Branch on subcommand:

   - status: Run `cli.js metarelay-status`. Print stdout to user.
   - install: Print the install walkthrough (hardcoded markdown in this command file). No subprocess.
   - add-handlers: Run `cli.js metarelay-handlers`. Print stdout with copy-paste instructions:
                   "Add this YAML under the `handlers:` key in ~/.metarelay/config.yaml:"
   - enable: Run `cli.js metarelay-toggle enable`. Print confirmation.
   - disable: Run `cli.js metarelay-toggle disable`. Print confirmation.
   - <other>: Print usage line.
```

**`install` walkthrough text** (hardcoded in `commands/metarelay.md`):

```markdown
## Installing metarelay

1. Install the package:

   ```bash
   pip install metarelay
   ```

2. Set up a Supabase project at https://supabase.com (free tier is fine). You'll need:
   - The project URL
   - The anon key (or service role key for server-side use)

3. Create your initial config at `~/.metarelay/config.yaml`:

   ```yaml
   supabase:
     url: <your-project-url>
     anon_key: <your-anon-key>

   handlers:
     # Add handlers here. Run /dstack:metarelay add-handlers for dstack defaults.
   ```

4. Start the daemon:

   ```bash
   metarelay start
   ```

5. Add dstack handlers: `/dstack:metarelay add-handlers`. Copy-paste the output into your config under the `handlers:` key.

6. Verify: `/dstack:metarelay status`.
```

---

## 7. `templates/metarelay-handlers.yml`

Single YAML file shipped in the plugin:

```yaml
# dstack handlers for metarelay
# Drop this under the `handlers:` key in ~/.metarelay/config.yaml.
# Customize event filters and Slack channels to match your setup.

- name: dstack-pr-review-ping
  event: pull_request.review.submitted
  action: slack
  message: "[{{repo.name}}/{{pr.head_ref}}] PR review by {{review.user.login}}: {{pr.html_url}}"

- name: dstack-pr-comment-ping
  event: issue_comment.created
  action: slack
  message: "[{{repo.name}}/{{issue.number}}] {{comment.user.login}} commented: {{comment.body | truncate(80) }}"

- name: dstack-ci-failure-ping
  event: workflow_run.completed
  filter: "{{workflow_run.conclusion}} == 'failure'"
  action: slack
  message: "[{{repo.name}}] CI failed on {{workflow_run.head_branch}}: {{workflow_run.html_url}}"
```

The exact metarelay template syntax (`{{...}}`, `filter:`, etc.) is best-effort based on spec §13's intent. The implementer subagent should verify against metarelay's actual handler schema during implementation. If syntax is wrong, the user hits metarelay's parser when they paste — failing fast at metarelay's layer is fine for v1.

---

## 8. Stop Hook Transcript Parsing

### 8.1 `src/notify/transcript.ts` helper

```ts
export interface TranscriptTail {
  lastAssistantText: string | null;
  truncatedAt: number;
}

export function readLastAssistantMessage(transcriptPath: string): TranscriptTail;
```

**Implementation strategy:**

1. Stat the file. If missing or > 1MB, read only last 1MB (`fs.openSync` + `fs.readSync` from the end). Otherwise read whole file.
2. Split on `\n`, iterate lines from end.
3. For each line: try `JSON.parse`. Skip parse failures.
4. Look for an object with `type === 'assistant'` (or `role === 'assistant'` — implementer verifies from a real Claude Code transcript).
5. Extract text from `message.content[].text` blocks (concatenate if multiple).
6. Truncate to 80 chars; append `…` if cut.
7. Return `{lastAssistantText, truncatedAt}`. Any failure → `{lastAssistantText: null, truncatedAt: 0}`.

**Graceful fallback:** Catch all errors. Never throw to caller.

### 8.2 `SlackEvent` change

```ts
| { type: 'stop'; lastText: string | null }
```

`formatMessage` for `stop`:

```ts
case 'stop':
  return event.lastText
    ? `${prefix} Idle. Last: "${event.lastText}"`
    : `${prefix} Idle. Awaiting input.`;
```

### 8.3 `HookInput` addition

```ts
transcript_path?: string;
```

### 8.4 `handleStop` integration

```ts
async function handleStop(input: HookInput): Promise<GateDecision> {
  let lastText: string | null = null;
  if (input.transcript_path && typeof input.transcript_path === 'string') {
    try {
      lastText = readLastAssistantMessage(input.transcript_path).lastAssistantText;
    } catch {
      // Fall through — Slack message uses default "Awaiting input."
    }
  }
  await fireSlackForHook(input, { type: 'stop', lastText }, /* throttle */ false);
  return { allow: true };
}
```

### 8.5 Tests

- `transcript.test.ts` — fixture transcripts in tmpdir:
  - simple assistant message → extracted text, truncated correctly
  - multi-line content blocks → concatenated
  - malformed JSONL line in middle → skip, find next valid
  - empty file → `null`
  - missing file → `null`
  - file without any assistant message → `null`
  - file > 1MB → tail-read works, finds message in last 1MB
- `cli.test.ts` — `handleStop` with valid transcript → `lastText` populated; without → `null`; malformed → `null`.
- `format.test.ts` — `stop` event with `lastText: 'foo'` → `Idle. Last: "foo"`; with `null` → `Idle. Awaiting input.`.

---

## 9. `cli.ts ship-notify` Subcommand

### 9.1 Contract

```ts
export interface ShipNotifyInputs {
  prUrl: string | null;
  cwd: string;
}

export async function runShipNotifySubcommand(inputs: ShipNotifyInputs): Promise<number>;
```

**Argv:** `node hooks/dist/cli.js ship-notify [--pr-url <url>]`. Flag optional; absence means "no PR yet."

**Behavior:**

1. Validate cwd is a git repo. Non-git → stderr `"dstack ship-notify: not in a git repo"`, exit 1.
2. Build session context.
3. Format `postPushSuccess` event with the optional PR URL (existing event in `notify/format.ts`).
4. **Compose with metarelay nudge:** if `decideMetarelayCompose` returns `{compose: false, reason: 'not-configured'}` AND nudge hasn't been shown this session, append the metarelay tip text and mark nudge as shown in the throttle file. Otherwise plain message.
5. POST to Slack via `sendSlack`. No throttle.
6. Slack failure → log + exit 0 (consistent with `ping` subcommand).

### 9.2 Slack message format

**With PR:**
```
[<prefix>] Pushed. PR: https://github.com/owner/repo/pull/123
```

**Without PR:**
```
[<prefix>] Pushed. (PR not yet created)
```

**With nudge appended (first time per session, metarelay not configured):**
```
[<prefix>] Pushed. PR: https://github.com/owner/repo/pull/123
💡 Tip: Add metarelay to ping you on PR reviews/comments. Run /dstack:metarelay install.
```

The `postPushSuccess` SlackEvent already has the right shape (`{ type: 'postPushSuccess'; prUrl: string | null }`). The format function adds the nudge as a second line when applicable. Consider adding a `nudge?: string` field to the event vs keeping nudge composition outside `formatMessage` — implementer can decide.

### 9.3 Nudge state

Piggybacks on existing `~/.dstack/throttle/<sid>.json` (Plan 3 throttle pattern). Add `metarelayNudgeShown?: boolean` field. Atomic write via temp+rename. Reset implicitly when session ends (file is per-`fullSid`).

### 9.4 Tests

- `cli.test.ts` — `ship-notify` happy path (PR URL); no PR URL; non-git cwd; Slack failure → exit 0.
- `cli.test.ts` — nudge shown on first `ship-notify` call when metarelay not configured.
- `cli.test.ts` — nudge suppressed on second call within same session.
- `cli.test.ts` — nudge suppressed when `decideMetarelayCompose.compose === true`.

---

## 10. `/dstack:ship` Step 6 Wiring

Replace current Step 6 (which prints "Slack ping deferred to Plan 4") with:

```markdown
## Step 6: Slack ping with PR URL

Capture the PR URL from Step 4 (set to empty string if no PR exists yet).

\`\`\`bash
node "${CLAUDE_PLUGIN_ROOT}/hooks/dist/cli.js" ship-notify --pr-url "<url-or-empty>"
\`\`\`

If exit 0: tell the user "Shipped. PR: <url>. State cleared."
If non-zero: relay stderr to the user.
```

The PR-URL-empty case is handled inside the cli subcommand. The metarelay nudge is composed inside `runShipNotifySubcommand`, not in ship.md.

---

## 11. `/dstack:init` Detection Report

`src/init/infer.ts`'s `DetectionReport` gains a `metarelay` field:

```ts
export interface DetectionReport {
  stacks: Stack[];
  sonarqube: boolean;
  coderabbit: boolean;
  metaswarm: boolean;
  gitignoreCovers: { dstack: boolean; worktrees: boolean };
  metarelay: 'configured' | 'not-configured' | 'invalid';  // NEW
}
```

`inferFromRepo` calls `detectMetarelay(homedir())` and maps the result.

`commands/init.md` Step 2 (the detection report display) gains one new line per branch:

- `metarelay: not configured (run /dstack:metarelay install for setup instructions)`
- `metarelay: configured ✓`
- `metarelay: invalid config (run /dstack:metarelay status for details)`

The draft `.dstack.yml` written by `/dstack:init` Step 4 includes `metarelay: { compose: auto }` (or omits it and relies on schema default — implementer's call).

**Tests:**

- `infer.test.ts` — `metarelay` field populated from `detectMetarelay` mock.
- Existing infer tests don't break (schema default).

---

## 12. `CLAUDE.md` "Composition with metarelay"

Add a new section to the project root `CLAUDE.md`:

```markdown
## Composition with metarelay

dstack works standalone and gets richer when [metarelay](https://github.com/dsifry/metarelay) is also installed. metarelay is a separate tool that routes GitHub webhook events into Slack pings or `claude -p` invocations.

| Event | Without metarelay | With metarelay |
|---|---|---|
| Permission needed | Slack ping | Slack ping (same) |
| Idle | Slack ping with last assistant message | Slack ping (same) |
| Pre-push gate fails | Slack ping with reason | Slack ping (same) |
| Push succeeds (PR) | Slack ping with PR URL | Slack ping (same) |
| Manual `/dstack:ping` | Slack ping | Slack ping (same) |
| **PR review submitted** | Silent | Slack ping with reviewer + URL |
| **PR comment created** | Silent | Slack ping with comment + author |
| **CI failure** | Silent | Slack ping with workflow URL |
| **Workflow-run failure** | Silent | Slack ping |

Run `/dstack:metarelay status` to see your config. Run `/dstack:metarelay install` for the install walkthrough.
```

If `CLAUDE.md` doesn't exist yet, create it with this section as the first content. (Verify during implementation.)

---

## 13. `HookInput.tool_name?` Cleanup

In `src/cli.ts:22`, delete the `tool_name?: string;` line from `HookInput`. T2 of Plan 4a removed all production reads; the field has been silent dead code for one plan. KNOWN-FOLLOWUPS.md flagged it.

If grep finds any remaining references in tests, update those (likely 0-2). Update `KNOWN-FOLLOWUPS.md` to remove the entry.

---

## 14. Sequencing

| Task | Item | Why this slot |
|---|---|---|
| T1 | `metarelay.ts` adapter + `decideMetarelayCompose` + tests | Foundation for everything else |
| T2 | `metarelay.compose` schema field + tests + this repo's `.dstack.yml` | Independent of T1 but needed before T3 |
| T3 | `cli.ts metarelay-status`, `metarelay-handlers`, `metarelay-toggle` + tests | Consumes T1 + T2 |
| T4 | `commands/metarelay.md` + `templates/metarelay-handlers.yml` | Consumes T3 |
| T5 | `transcript.ts` helper + tests | Independent of T1-T4 |
| T6 | `cli.ts` Stop handler integration + format change + tests | Consumes T5 |
| T7 | `cli.ts ship-notify` subcommand + tests | Independent (composes with T1 for nudge) |
| T8 | `commands/ship.md` Step 6 wire | Consumes T7 |
| T9 | `commands/init.md` + `src/init/infer.ts` metarelay line + tests | Consumes T1 |
| T10 | `CLAUDE.md` "Composition with metarelay" section | Independent |
| T11 | Delete `HookInput.tool_name?` carryover; update KNOWN-FOLLOWUPS.md | Independent (trivia, last) |
| T12 | Manual smoke + tag `v0.5.0-metarelay` | User-run final |

Tasks T1–T11 run sequentially via subagent-driven development. Implementer + spec compliance review + code quality review per task.

---

## 15. Manual Smoke Tests (Task 12)

Run after T1–T11 land, before tagging `v0.5.0-metarelay`.

1. **Detection (not configured)** — Ensure `~/.metarelay/config.yaml` doesn't exist. Run `/dstack:metarelay status`. Expected: "metarelay: not configured" output.
2. **Detection (configured)** — Create a minimal `~/.metarelay/config.yaml` with one handler. Run `/dstack:metarelay status`. Expected: "configured", config path shown, handler listed.
3. **Detection (invalid)** — Make `~/.metarelay/config.yaml` malformed YAML. Run `/dstack:metarelay status`. Expected: "invalid config", error shown.
4. **add-handlers** — Run `/dstack:metarelay add-handlers`. Expected: YAML printed with copy-paste instructions; no file mutation.
5. **enable / disable / restore** — Run `/dstack:metarelay disable`. Verify `.dstack.yml` has `metarelay.compose: never`. Run `/dstack:metarelay enable`. Verify `compose: always`. Manually edit back to `auto`.
6. **install walkthrough** — Run `/dstack:metarelay install`. Expected: 6-step instruction text printed.
7. **`/dstack:init` metarelay line** — Run `/dstack:init` in a fresh repo. Expected: detection report includes `metarelay: <state>` line.
8. **ship-notify** — Run `/dstack:ship` (in a real shippable task or via spoofed args). Expected: `[<prefix>] Pushed. PR: <url>` posted to Slack.
9. **ship-notify nudge** — In a config WITHOUT metarelay, run `/dstack:ship` twice in the same session. Expected: first ping includes 💡 tip footer; second does not.
10. **Stop transcript parsing** — Trigger a Stop event after a real assistant turn. Expected: Slack message reads `[<prefix>] Idle. Last: "<truncated last assistant text>"`. Verify truncation at ~80 chars.
11. **Stop transcript fallback** — Manually delete the transcript file mid-session, trigger Stop. Expected: Slack message reads `[<prefix>] Idle. Awaiting input.` (graceful fallback).
12. **Standalone behavior** — Set `metarelay.compose: never` in `.dstack.yml`. Verify `/dstack:metarelay status` reports "disabled by .dstack.yml". Verify `/dstack:ship` doesn't add the nudge (because compose is forced false, but reason isn't "not-configured" — implementation detail to confirm).

---

## 16. Decisions Made During Brainstorming

| # | Decision | Rationale |
|---|---|---|
| 1 | Plan 4 splits at 4b (foundation+outbound) and 4c (bidirectional reply) | Reply path is architecturally substantial; deserves its own design |
| 2 | Metarelay detection is filesystem-only in v1 | Honest output: "configured ≠ running"; layer in later when contract known |
| 3 | `/dstack:metarelay install` is documentation walkthrough only | Plugin doesn't run `pip install`; user controls their own python env |
| 4 | `/dstack:metarelay add-handlers` prints YAML to stdout, user copy-pastes | Mutating user config is one-way risk |
| 5 | Three new cli subcommands (`metarelay-status`, `metarelay-handlers`, `metarelay-toggle`) instead of one branching | Each has one job; independently testable |
| 6 | `.dstack.yml` schema gets `metarelay: { compose: auto\|always\|never }` | Mirrors `respect_metaswarm`; `enable`/`disable` flip between `always`/`never` |
| 7 | `ship-notify` takes `--pr-url` arg flag (not stdin) | Structured data, not user-typed text |
| 8 | Metarelay nudge appended inside `ship-notify` subcommand, not in ship.md | Slash command stays simple; throttle state managed in one place |
| 9 | Stop transcript parsing degrades silently to "Awaiting input." | Format is undocumented; can't break Plan 3 behavior |
| 10 | New `transcript.ts` helper module | Single responsibility; tail-parse logic isolated from cli.ts |
| 11 | Delete `HookInput.tool_name?` dead field | KNOWN-FOLLOWUPS sweep |

---

## 17. Out of Scope (Deferred to Plan 4c or later)

- **Bidirectional Slack reply via `RemoteTrigger`** — session-ID round-tripping, RemoteTrigger handler design, Slack-event flow. Plan 4c.
- **Daemon liveness probing** — when metarelay's status contract is known.
- **Interactive `pip install metarelay`** — only if a user explicitly asks.
- **Per-handler gating in dstack** — handler config is metarelay's concern.
- **Slack Block Kit** — plain mrkdwn forever for now.

---

## 18. Approval

This spec is ready for user review. After approval, the next step is invoking `superpowers:writing-plans` to produce the implementation plan at `docs/superpowers/plans/2026-05-07-dstack-metarelay.md`.

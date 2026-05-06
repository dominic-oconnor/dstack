# dstack Claude Code Plugin — Design Spec

**Date:** 2026-05-06
**Status:** Draft, pending user review
**Author:** Dominic O'Connor (with brainstorming assistance)

---

## 1. Executive Summary

`dstack` is a personal Claude Code plugin that standardizes the "idea → shipped" workflow across four client engagements. It addresses two top pain points:

1. **Workflow fragmentation.** Each project has its own ad-hoc choreography. Result: Claude jumps into code without a spec, ships PRs without review/lint/build verification, and the user constantly has to remember per-project conventions. dstack enforces a uniform set of gates — entry (spec required), pre-commit (lint/build/test), pre-push (code-review + conditional sonarqube/coderabbit + PR readiness via `gtg`).
2. **Cross-session attention routing.** With 2–5 concurrent Claude sessions, the user can't tell which one needs attention. dstack pings Slack on key session events (permission needed, idle, push blocked, push succeeded, manual ping) with a session ID prefix so the right session is identifiable.

**Constraints:**
- Must coexist additively with `metaswarm` on one project (project-level opt-out flag).
- Must work standalone (no required external services), with richer behavior when `metarelay` (a friend's webhook-relay tool) is present.
- Defers to `superpowers` skills for brainstorming, plan-writing, worktrees.
- Composes with `goodtogo` (`gtg`) for deterministic PR readiness.

**Architectural posture:** Lean plugin, opinionated gates, composable with the surrounding ecosystem. TypeScript runtime for testability; bash shims for Claude Code hook compatibility.

---

## 2. Architecture (Three Layers)

### Layer 1 — Claude Code plugin surface

The plugin manifest declares:

- `agents/code-reviewer.md` — invoked by pre-push gate
- `skills/workflow/SKILL.md` — teaches Claude the idea→ship flow + when to invoke each command
- `commands/{init,start-task,brainstorm,plan,set-spec,ship,ping,metarelay}.md` — `/dstack:*` slash commands
- `hooks/*.sh` — thin bash shims (3 lines each), registered in `plugin.json`, that defer to Layer 2

### Layer 2 — TypeScript runtime

Source in `src/`, compiled to `hooks/dist/` (checked in so consumers don't need to build).

- `cli.ts` — single dispatcher the bash shims call. Reads stdin, identifies which hook fired, routes.
- `gates/{entry,pre-commit,pre-push}.ts` — pure-ish: take context, return `{ allow: boolean, reason?: string }`.
- `notify/slack.ts` — outbound webhook poster, message templates.
- `config/{project,global}.ts` — zod-validated loaders.
- `adapters/{git,gtg,metarelay,changeset,project-detect,slack}.ts` — every external call lives behind a stub-able adapter.

**Subprocess discipline:** all shell-outs from adapters use Node's `execFile` (with explicit argument arrays), never `exec` with string interpolation. This is non-negotiable: config-file inputs flow into adapter calls, and `execFile` eliminates the shell-injection class of bugs by construction.

### Layer 3 — External tools (consumed as CLIs, never imported)

- `gtg` for PR readiness in pre-push gate
- `metarelay` (when present) for routing GitHub events into local handlers
- `git` for branch/diff metadata
- `curl` (or Node `fetch`) for Slack outbound
- Project-specific: `npm`/`pnpm`/`pytest`/etc. (auto-detected for pre-commit gate)

**Composition principle:** Plugin works **standalone** (gates + Slack outbound). It works **better with metarelay** (GH events route into your sessions). It defers to **superpowers** for brainstorming/spec/plans/worktrees.

---

## 3. Repo Layout

```
dstack/
├── .claude-plugin/
│   ├── plugin.json
│   └── marketplace.json
├── agents/
│   └── code-reviewer.md
├── skills/
│   └── workflow/SKILL.md
├── commands/
│   ├── init.md            # /dstack:init (per-project bootstrap)
│   ├── start-task.md      # /dstack:start-task
│   ├── brainstorm.md      # /dstack:brainstorm (wraps superpowers, sets pointer)
│   ├── plan.md            # /dstack:plan (wraps writing-plans, sets pointer)
│   ├── set-spec.md        # /dstack:set-spec (manual override)
│   ├── ship.md            # /dstack:ship
│   ├── ping.md            # /dstack:ping (manual Slack message)
│   └── metarelay.md       # /dstack:metarelay (status/install/handlers)
├── hooks/
│   ├── pre-edit.sh        # PreToolUse: Edit/Write/NotebookEdit
│   ├── pre-bash.sh        # PreToolUse: Bash (intercepts git commit/push)
│   ├── on-stop.sh         # Stop event
│   ├── on-notification.sh # Notification event
│   └── dist/              # compiled TS, checked in
├── src/
│   ├── cli.ts
│   ├── gates/
│   │   ├── entry.ts
│   │   ├── pre-commit.ts
│   │   └── pre-push.ts
│   ├── notify/slack.ts
│   ├── config/{project,global}.ts
│   ├── utils/run.ts          # execFile-based safe subprocess helper
│   └── adapters/{git,gtg,metarelay,changeset,project-detect,slack}.ts
├── tests/                 # vitest
├── templates/
│   ├── dstack.yml.example
│   ├── metarelay-handlers.yml
│   └── gitignore-additions.txt
├── docs/superpowers/specs/   # this design lives here
├── package.json              # ESM, Node ≥20, tsc, vitest, zod, yaml
├── tsconfig.json
├── CLAUDE.md
└── README.md
```

---

## 4. Workflow State Model

Three pieces of state per worktree, all under `<worktree-root>/.dstack/` (gitignored):

| File | Purpose | Set by | Cleared by |
|---|---|---|---|
| `current-spec` | Path to active spec | `/dstack:brainstorm` or `/dstack:set-spec` | successful `/dstack:ship` |
| `current-plan` | Path to active plan | `/dstack:plan` | successful `/dstack:ship` |
| `task-meta.json` | `{name, sessionId, branch, startedAt}` | `/dstack:start-task` | successful `/dstack:ship` |

**Worktrees**: created per-task at `<repo-root>/.worktrees/<branch-slug>/` (matches superpowers `using-git-worktrees` convention). Each worktree has its own `.dstack/` directory, so parallel sessions never collide on state.

### Lifecycle

1. `/dstack:start-task "fix login bug"` → creates worktree (native `EnterWorktree` first, falls back to `git worktree add .worktrees/<slug> -b <slug>`), writes `task-meta.json`, drops session into the new worktree.
2. `/dstack:brainstorm` → wraps `superpowers:brainstorming`. After spec is written under `docs/superpowers/specs/`, command writes `.dstack/current-spec` pointing at it.
3. **Edit/Write are now unblocked** (entry gate sees the pointer + verifies the file exists).
4. `/dstack:plan` → wraps `superpowers:writing-plans`. Sets `.dstack/current-plan`.
5. Implementation. `git commit` → pre-commit gate (lint/build/test).
6. `/dstack:ship` → pre-push gate → push → `gh pr create` if no PR exists → Slack ping with PR URL → clears state files.

**Naked `git push` still works** — same gate runs (PreToolUse hook is the source of truth). `/dstack:ship` adds polish (spec-derived PR description, Slack ping, state cleanup).

**Edge case (handling direct `superpowers:brainstorming` invocation):** if the user invokes the skill directly, `.dstack/current-spec` is not auto-set. The recovery path is `/dstack:set-spec <path>`. We deliberately avoid auto-detection magic (e.g., "newest spec in last 5 min wins") to keep behavior explicit.

---

## 5. Entry Gate (PreToolUse: Edit / Write / NotebookEdit)

**Decision logic:**

1. Compute worktree root from the target file path (`git rev-parse --show-toplevel`, falling back to walking up the tree).
2. **Outside any git repo** → allow.
3. Load `.dstack.yml` for the repo. If `respect_metaswarm: true` → allow.
4. Read `<root>/.dstack/current-spec`. Missing → **BLOCK** with message:
   > *"No spec for this task. Run `/dstack:start-task` to begin a new task, or `/dstack:brainstorm` to spec one in this worktree. To point at an existing spec: `/dstack:set-spec <path>`."*
5. Verify the file at the pointer path exists. Missing → **BLOCK** (broken-pointer message).
6. Allow.

**Edge cases:**

- Editing the spec file itself → **allow** (refining the spec is good).
- Editing CLAUDE.md / README.md / `docs/` → **gated** (doc work needs a spec; explicit `/dstack:set-spec` is the escape hatch).
- Editing files in a sibling `.worktrees/<other>/` from this session → **gated by that worktree's pointer** (root computed from file path, not cwd).

---

## 6. Pre-Commit Gate (PreToolUse: Bash, command matches `git commit`)

The hook parses the Bash command. **Matches**: `git commit`, `git commit -m ...`, `git commit --amend`, anything in a `&&` chain. **Doesn't match**: `git commit-tree` (plumbing), commits inside `git rebase` (those have their own rules — left alone).

**Decision logic** (sequential, fail-fast):

1. Load `.dstack.yml`. If `respect_metaswarm: true` → allow.
2. Resolve commands for: lint, build, test (config wins; auto-detect fills gaps).
3. Run `lint` via the safe-subprocess helper → block on non-zero with the tool's stderr.
4. Run `build` → same.
5. Run `test` → same.
6. Allow.

**Auto-detection table** (used when `.dstack.yml` doesn't specify):

| Stack signal | lint | build | test |
|---|---|---|---|
| `package.json` | `npm run lint` if defined, else `eslint .` | `npm run build` if defined, else skip | `npm test` |
| `pyproject.toml` | `ruff check .` | `mypy .` if mypy installed, else skip | `pytest` |
| `Cargo.toml` | `cargo clippy` | `cargo build` | `cargo test` |
| `go.mod` | `go vet ./...` | `go build ./...` | `go test ./...` |

---

## 7. Pre-Push Gate (PreToolUse: Bash, command matches `git push` or `gh pr create`)

**Decision logic:**

1. Load `.dstack.yml`. If `respect_metaswarm: true` → allow.
2. **Bypass checks** — if any apply, allow:
   - Env var `DSTACK_SKIP_PRE_PUSH=1` set.
   - Latest commit message contains `[skip-gate]`.
   - Changeset (vs. `git.baseBranch`) is **< `bypassMinDiffLines` lines** total (default 10).
3. **Always:** invoke `code-reviewer` agent on the diff vs. base branch. Block on `severity: blocker` issues.
4. **Conditionally** (per `.dstack.yml`, gated by per-check `minDiffLines`):
   - SonarQube CLI scan → block on critical issues.
   - CodeRabbit (request review or check existing) → block per its severity model.
5. **If a PR exists for this branch:** run `gtg <pr-number>`. If `ACTION_REQUIRED` → block, surface action items.
6. Allow → push happens → post-push Slack notification with PR URL (if discoverable).

**Rationale for bypasses:** The 10-line auto-skip handles typo-fix commits without a 4-minute SonarQube wait. The `[skip-gate]` marker handles intentional bypass-this-commit cases. The env var handles "I know what I'm doing right now." Three escape valves at three different ergonomic points.

---

## 8. Slack Notification Model

**Global config** at `~/.dstack/config.json`:

```json
{
  "slack": {
    "webhookUrl": "https://hooks.slack.com/services/...",
    "throttleNotificationSeconds": 60
  }
}
```

**Events → messages:**

| Trigger | Message format (Slack mrkdwn) |
|---|---|
| `Notification` hook (Claude waiting on user >N sec) | `[<repo>/<branch>/s<sid>] Permission needed: <tool>` |
| `Stop` hook (session turn ended) | `[<repo>/<branch>/s<sid>] Idle. Last: "<truncated 80 char>"` |
| Pre-push gate FAIL | `[<repo>/<branch>/s<sid>] Push blocked: <reason>` |
| Post-push success | `[<repo>/<branch>/s<sid>] Pushed. PR: <url-or-"no PR yet">` |
| `/dstack:ping` | `[<repo>/<branch>/s<sid>] <message-from-claude>` |

**Session ID format:** `<repo>/<branch>/s<short-sid>` where short-sid = first 6 chars of `$CLAUDE_SESSION_ID` (Claude Code exposes this to hooks via env). Example: `[acmecorp/feat-auth/s2af31]`.

**Throttling:** `Notification` capped at one ping per session per 60 seconds (configurable). Other events unthrottled — they're discrete.

**Failure mode:** Slack outbound errors **must not** block the gate or session. On failure → append to `~/.dstack/logs/slack.log` and continue silently.

**Bonus path (out of scope for v1):** Bidirectional reply needs Slack interactivity → metarelay → `RemoteTrigger`. We design the message format to **bake the session ID** into every outbound message, so when we add the bonus later, the round-trip target is already encoded.

---

## 9. `/dstack:init` (Per-Project Bootstrap)

**Two-pass flow: infer first, ask only about gaps.**

### Pass 1 — Silent inference scan

Aggregates findings from a parallel scan:

| Signal | Inferred config |
|---|---|
| Stack(s): `package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `Gemfile` | Lint/build/test commands from auto-detect table |
| Lint script: `package.json scripts.lint`, `ruff.toml`, `.eslintrc*`, `clippy.toml` | Concrete command |
| Build script: `package.json scripts.build`, `tsconfig.json`, `Cargo.toml` | Concrete command |
| Test script: `package.json scripts.test`, `pytest.ini`, `vitest.config.*` | Concrete command |
| **SonarQube**: `sonar-project.properties` exists | `sonarqube.enabled: true`, threshold default 200 LoC |
| **CodeRabbit**: `.coderabbit.yaml`/`.yml` present, OR `.github/` references it | `coderabbit.enabled: true`, threshold default 200 LoC |
| **gtg**: `gtg --version` exits 0 OR `pip show gtg` succeeds | `gtg.enabled: true`. If absent → flag for install prompt. |
| **metarelay**: `~/.metarelay/config.yaml` exists OR `metarelay --version` works | `metarelay.detected: true`, offer to drop handler templates via `/dstack:metarelay add-handlers` |
| **metaswarm**: `.claude/settings.json` references metaswarm OR plugin dir has `metaswarm` | `respect_metaswarm: true` |
| **superpowers**: skill availability check | Note spec/plan paths to use |
| Base branch: `git symbolic-ref refs/remotes/origin/HEAD` | `git.baseBranch: main` (or whatever) |
| `.gitignore` state: excludes `.dstack/` / `.worktrees/`? | Flag for amendment |

### Pass 2 — Q&A only for gaps

Worst-case (greenfield): ~5 questions. Best-case (well-configured): zero — just "looks right? y/n". Likely questions:

- "I couldn't find a Slack webhook in `~/.dstack/config.json`. Paste one now, or skip?"
- "SonarQube detected — confirm changeset threshold (default 200 LoC)?"
- "Add `.dstack/` and `.worktrees/` to `.gitignore`? (y/n, default y)"
- "Bootstrap `gtg`? Not installed. (`pip install gtg`)"
- (If metarelay detected): "metarelay detected — run `/dstack:metarelay add-handlers` after init to wire up dstack handlers?"

### Outputs

- Writes `.dstack.yml` at repo root.
- Modifies `.gitignore` (with confirmation).
- Optionally writes/updates `~/.dstack/config.json` (Slack webhook).
- Optionally `pip install gtg`.
- **Stages, but doesn't commit** — user reviews `git diff` and commits themselves.

---

## 10. Config Schemas

### `.dstack.yml` (per-project, committed)

```yaml
version: 1
respect_metaswarm: false        # if true, all gates no-op

git:
  baseBranch: main              # diff comparison target

gates:
  entry:
    enabled: true
  preCommit:
    enabled: true
    lint: "npm run lint"        # null|omit = skip; "auto" = detect
    build: "npm run build"
    test: "npm test"
  prePush:
    enabled: true
    bypassMinDiffLines: 10
    codeReviewer:
      enabled: true
    sonarqube:
      enabled: false
      minDiffLines: 200
      command: "sonar-scanner"
    coderabbit:
      enabled: false
      minDiffLines: 200
    gtg:
      enabled: true             # consult gtg when PR exists

notifications:
  slack:
    enabled: true
    events: [notification, stop, prePushFail, postPushSuccess, ping]
```

### `~/.dstack/config.json` (global, never committed)

```json
{
  "slack": {
    "webhookUrl": "https://hooks.slack.com/services/...",
    "throttleNotificationSeconds": 60
  },
  "metarelay": {
    "configPath": "~/.metarelay/config.yaml"
  }
}
```

Both **zod-validated**. Loader returns `{ ok: true, config } | { ok: false, errors }`. **On invalid config, gates fail open with a loud Slack/stderr warning** — better than blocking all work because of a YAML typo. Same principle as Slack-outbound failures not blocking sessions: the gates are an aid, not a kill switch.

---

## 11. Commands

| Command | Steps when invoked |
|---|---|
| `/dstack:init` | 1. Run `node hooks/dist/cli.js init --infer`. 2. Present draft `.dstack.yml`. 3. Ask 0–5 gap questions. 4. Write files (staged). 5. Print `git diff` for user. |
| `/dstack:start-task <name>` | 1. Verify on default branch + clean tree. 2. Slugify → branch. 3. Create worktree (native `EnterWorktree` first; fallback `git worktree add .worktrees/<slug> -b <slug>`). 4. Write `.dstack/task-meta.json`. 5. Hand off to `/dstack:brainstorm`. |
| `/dstack:brainstorm` | 1. Invoke `superpowers:brainstorming`. 2. After completion, locate newest spec under `docs/superpowers/specs/<today>-*.md`. 3. Write its path to `.dstack/current-spec`. 4. Confirm. |
| `/dstack:plan` | Same shape, wraps `superpowers:writing-plans`, writes `.dstack/current-plan`. |
| `/dstack:set-spec <path>` | Manual override. Verify file exists. Write pointer. |
| `/dstack:ship` | 1. Manually run pre-push gate. 2. On pass: `git push -u origin HEAD`. 3. If no PR exists: `gh pr create` with body derived from `current-spec`. 4. Slack ping with PR URL. 5. Clear `.dstack/{current-spec,current-plan,task-meta.json}`. |
| `/dstack:ping <message>` | POST to Slack webhook with the standard `[repo/branch/sid]` prefix. |
| `/dstack:metarelay [status\|install\|add-handlers\|enable\|disable]` | See §13. |

---

## 12. Metaswarm Coexistence

**Mechanism:** single config flag, `respect_metaswarm: true` in `.dstack.yml`.

**Effects when true:**
- All three gates → check this flag first; if true, return allow immediately.
- Notification hooks → still fire (Slack outbound is universal — value-add even on metaswarm projects).
- Commands → all still available; user opts in piecemeal.

**Auto-detection** (drives the `init` default):
- `.claude/settings.json` references metaswarm anywhere
- `~/.claude/plugins/.../metaswarm/` exists
- Any project file references `metaswarm:*` skills

The plugin makes **zero attempt** to interleave with metaswarm's pr-shepherd or its workflow. If the user later wants gates active on the metaswarm project, they flip the flag manually.

---

## 13. Metarelay Integration

**Core principle: never enforce, aggressively inform.** Metarelay is opt-in. Plugin works fine without it; the user always knows what they're missing.

### Without metarelay (default)

Slack pings for **session-local events only** (Notification, Stop, push gate fail/success, manual ping).

### With metarelay configured

All of the above, **plus** GitHub-event-driven pings on watched repos:

| Event | Without metarelay | With metarelay |
|---|---|---|
| PR review submitted | Silent | Slack ping + can auto-invoke `claude -p` handler |
| PR comment created | Silent | Slack ping (with comment text) + handler option |
| CI failure | Silent | Slack ping + can auto-invoke fix workflow |
| Workflow-run failure | Silent | Slack ping |

### How dstack contributes when metarelay is present

`templates/metarelay-handlers.yml` ships dstack-flavored handler defaults using our session-id-prefixed Slack format. `/dstack:metarelay add-handlers` merges them into `~/.metarelay/config.yaml` (with diff preview).

### `/dstack:metarelay` subcommands

| Subcommand | Action |
|---|---|
| `status` (default) | Reports: daemon running? Supabase configured? handlers installed for this repo? recent events flowing? |
| `install` | Walks through `pip install metarelay` → Supabase setup link → initial `~/.metarelay/config.yaml` scaffold |
| `add-handlers` | Appends dstack handler templates to `~/.metarelay/config.yaml` (with diff preview) |
| `enable` / `disable` | Force the `.dstack.yml` toggle, overriding auto-detection |

### Informing user about metarelay

1. **At `/dstack:init`** — detection report + offer to install/configure.
2. **Dedicated `/dstack:metarelay` command** — one place to ask "what am I missing?"
3. **In `CLAUDE.md` docs** — explicit "with vs without metarelay" feature table.
4. **Subtle in-band nudge** — `/dstack:ship` Slack message footer (once per session, then suppressed): `💡 Add metarelay to ping you on PR reviews/comments: /dstack:metarelay install`.

### What the plugin never does

- Block any gate or command on metarelay's absence.
- Auto-install metarelay (always prompted).
- Silently rewrite `~/.metarelay/config.yaml` (diff preview always shown).

---

## 14. Testing Strategy

| Layer | What's tested | How |
|---|---|---|
| Gate decision functions | Input → `{allow, reason}` | vitest, stub adapters, ≥85% coverage |
| Adapters | Subprocess invocation behavior | vitest with mocked subprocess helper; real fixtures for parser logic |
| Config loaders | zod schemas, error messages | valid + 5 malformed fixtures per schema, ≥85% coverage |
| CLI dispatcher | Hook-name routing | vitest with stdin fixtures |
| Bash shims | "execs node, passes stdin" | shellcheck + one integration test per shim |
| End-to-end | Plugin loaded by Claude Code, gate fires correctly | **Manual smoke-test recipe** in CLAUDE.md |

**CI** (GitHub Actions): `npm run lint && npm run build && npm test` on every PR. Plus a check that `hooks/dist/` is in sync with `src/` (so we don't ship stale compiled output).

**Recursion check:** the plugin's own repo runs the plugin's own gates on itself once we dogfood. Spec-required-to-edit applies to us too.

**Coverage target:** ≥85% on `src/gates/` and `src/config/`. Adapters are best-effort — they're thin shells around external CLIs.

---

## 15. Out of Scope for v1

| Deferred | Why | When to revisit |
|---|---|---|
| Bidirectional Slack reply | Needs metarelay handler + RemoteTrigger plumbing | After v1 proves outbound model |
| MCP server for cross-repo dstack queries | No clear use case yet | If "what specs are open across all my repos?" becomes a question |
| Per-client plugin variants | YAGNI — `.dstack.yml` handles variance | If two clients diverge past single-plugin tolerance |
| Auto-commit on init | Friction is intentional | After 5+ inits dogfooded |
| Subagent-stop pings (`SubagentStop`) | Too granular — visible in active session | If subagent visibility becomes a pain |
| Pre-commit fail Slack pings | Too noisy — user sees in terminal | If long silent pre-commits become a thing |
| Statusline integration | Nice-to-have, not core | After daily use says what to surface |
| Time tracking across clients | Different concern | Future `dstack-time` plugin if it grows up to want this |

---

## 16. Open Questions / Decisions Pending Implementation

These are deliberate "decide-during-plan" items, not blockers for spec approval:

1. **Hook event names exact mapping.** Claude Code hook event names should be verified against current docs at plan-writing time (e.g., `PreToolUse` matchers, `Stop` vs `SubagentStop` semantics, `Notification` payload shape).
2. **How the pre-push gate invokes the code-reviewer.** Two viable shapes: (a) hook spawns `claude -p "@dstack:code-reviewer ..."` as a subprocess and parses its output (richer review, costs Claude API credits per push); (b) hook calls a TypeScript-side reviewer function with rule-based heuristics (deterministic, cheap, less smart). v1 default is likely (a) with config to disable. Decision deferred to plan.
3. **Detecting `git commit` inside `git rebase`.** Hook should skip the pre-commit gate when `GIT_REBASE_*` env vars are set or `.git/rebase-merge/` exists. Mechanism to be specified at plan time.
4. **Code-reviewer agent prompt.** The agent's markdown prompt content will be drafted during implementation, informed by the user's review preferences.
5. **`gh pr create` body template.** Format for deriving PR body from `current-spec` — will need a small Mustache-like substitution scheme.
6. **Slack message rich formatting.** Initial design uses plain mrkdwn; might add Block Kit later for richer affordances (e.g., inline "approve permission" buttons in the bidirectional bonus phase).
7. **Multi-machine sync of `~/.dstack/config.json`.** Out of scope for v1 (user has one primary machine), but if it becomes an issue: 1Password CLI integration or a `~/.dstack/config.json.gpg` pattern.
8. **Tie-breaking when `/dstack:brainstorm` finds multiple specs from today.** Use mtime; tie-break by lexicographic path. Edge case is rare but should be deterministic.

---

## 17. Approval

This spec was developed via brainstorming dialogue on 2026-05-06. All major design decisions are explicitly captured above. On user approval of this document, the next step is `superpowers:writing-plans` to produce an executable implementation plan.

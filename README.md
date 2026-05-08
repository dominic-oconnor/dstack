# dstack

<!-- TODO: add CI badge once the workflow is published publicly. -->

A personal Claude Code plugin that standardizes the idea→shipped workflow across multiple client repos and routes session-attention events to Slack.

## What it is

dstack solves two pain points that show up when you run Claude Code across several engagements at once.

The first is **workflow fragmentation**: every repo has slightly different lint/build/test commands, slightly different review tooling, slightly different "is this ready to ship" checks. dstack installs three gates as Claude Code hooks — entry, pre-commit, pre-push — that read a per-repo `.dstack.yml` and enforce the same shape of pipeline everywhere. The same `/dstack:start-task` → `/dstack:brainstorm` → `/dstack:plan` → `/dstack:ship` arc works regardless of which client you're in.

The second is **cross-session attention routing**: with two-to-five concurrent Claude Code sessions, you don't notice when one is blocked on a permission prompt or has gone idle waiting for input. dstack pings Slack with a `[<repo>/<branch>/s<short-sid>]` prefix on the events that actually require a human, so you can stay in flow on the active session and still pick up the others when they need you.

## Quick install

In Claude Code:

```
/plugin marketplace add dominicoconnor/dstack
/plugin install dstack
/reload-plugins
```

Then in any repo where you want it active:

```
/dstack:init
```

That writes `.dstack.yml` (per-repo, committed) and prompts once for a global Slack webhook URL stored in `~/.dstack/config.json`.

## What you get

**Three gates**, each fired as a Claude Code `PreToolUse` hook:

- `entry` — blocks `Edit`/`Write` until the repo has a `.dstack/current-spec` pointer. Forces spec-first work.
- `preCommit` — runs `lint`, `build`, `test` from `.dstack.yml` before any `git commit`. Blocks on failure.
- `prePush` — runs code review, optional SonarQube/CodeRabbit (size-gated), and `gtg` before any `git push`.

**Five Slack event types**, each individually toggleable in `.dstack.yml`:

- `notification` — Claude is waiting on a permission prompt
- `stop` — session went idle (includes a snippet of the last assistant message when the transcript parses)
- `prePushFail` — the pre-push gate blocked a push
- `postPushSuccess` — push went through, with the PR URL when `/dstack:ship` opened one
- `manual-ping` — `/dstack:ping <message>` (single-quoted heredoc, immune to shell injection)

**Eight slash commands**:

| Command | Purpose |
|---|---|
| `/dstack:init` | Bootstrap `.dstack.yml` for a repo |
| `/dstack:start-task <name>` | Create a worktree + branch and seed task metadata |
| `/dstack:brainstorm` | Wrap `superpowers:brainstorming`, then point `.dstack/current-spec` at the result |
| `/dstack:plan` | Wrap `superpowers:writing-plans`, then point `.dstack/current-plan` at the result |
| `/dstack:ship` | Run pre-push, push, open the PR, post the success ping |
| `/dstack:ping <msg>` | Manual Slack ping mid-task |
| `/dstack:set-spec <path>` | Manually set the spec pointer (recovery escape hatch) |
| `/dstack:metarelay [install\|add-handlers]` | Compose with [metarelay](https://github.com/dsifry/metarelay) |

## Composition

dstack stays narrow on purpose. It owns config + gates + outbound Slack and defers everything else to the surrounding ecosystem.

| Direction | Layer | Effect |
|---|---|---|
| Claude → human (attention) | dstack Slack webhook | Slack ping on session events (Notification, Idle, push fail/success, manual ping) |
| GitHub → Claude (action) | metarelay handler firing `claude -p` | Claude wakes on `pull_request_review`, `pull_request_review_comment`, `check_run` failures, `workflow_run` failures and acts via `claude -p` |

Other plugins dstack composes with rather than reinvents:

- [`superpowers`](https://github.com/obra/superpowers) — `brainstorming`, `writing-plans`, `using-git-worktrees`. dstack's slash commands are thin wrappers that record what was produced.
- [`pr-review-toolkit`](https://github.com/pr-review-toolkit) — pre-push gate calls `review-pr` rather than running its own review logic.
- [`metaswarm`](https://github.com/sissiefly/metaswarm) — projects with `respect_metaswarm: true` in `.dstack.yml` cause dstack gates to no-op so the two don't fight.
- [`metarelay`](https://github.com/dsifry/metarelay) — dstack ships handler templates (`templates/metarelay-handlers.yml`); metarelay runs them. dstack is config-provider, not runtime participant.
- `goodtogo` / `gtg` — pre-push gate's PR-readiness check.

What dstack is **not**: a CI replacement, a project-management tool, a metarelay wrapper.

## Configuration

Two files:

**`.dstack.yml`** — per-repo, committed. Written by `/dstack:init`. Minimal example:

```yaml
version: 1
respect_metaswarm: false

git:
  baseBranch: main

gates:
  entry:
    enabled: true
  preCommit:
    enabled: true
    lint:  ["npm", "run", "lint"]
    build: ["npm", "run", "build"]
    test:  ["npm", "test"]
  prePush:
    enabled: true
    bypassMinDiffLines: 10
    codeReviewer:
      enabled: true
    sonarqube:
      enabled: false
    coderabbit:
      enabled: false
    gtg:
      enabled: true

notifications:
  slack:
    enabled: true
    events: [notification, stop, prePushFail, postPushSuccess, manual-ping]
```

Command fields (`lint`, `build`, `test`, `sonarqube.command`) are argv arrays — no shell strings, no interpolation. Set any of them to `null` to skip that step.

**`~/.dstack/config.json`** — global, not committed. Holds the Slack webhook URL and any credentials shared across repos. Created on first `/dstack:init` if missing.

## Architecture

Three layers: bash hook shims (`hooks/*.sh`) → TypeScript runtime (`src/`) → external CLI tools. The shims call `node hooks/dist/cli.js`; the dist output is checked in so consumers don't need a build step. Every subprocess invocation goes through `src/utils/run.ts` which uses Node `execFile` — never `exec` with string interpolation — so config-file inputs cannot reach a shell. TypeScript is strict, with `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`.

## Status

Current milestone: **`v0.6.0-template-rescue`**.

This is a personal plugin used across multiple client engagements; the public surface is small but the internals will keep evolving. Treat minor versions as potentially breaking until things settle.

## Why a personal plugin?

dstack is built for one user (me, Dominic) standardizing his own workflow across client work. It's published openly so anyone can copy patterns, fork it, or compose with it — but it's not aiming for thousands of users, and its priorities reflect that. If you're looking for a turnkey workflow tool, this probably isn't it. If you want a small, opinionated reference for stitching gates + Slack + a marketplace plugin together, take what's useful.

## License

MIT (LICENSE file forthcoming).

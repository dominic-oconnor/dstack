---
name: dstack-workflow
description: Use when working on a project that has dstack installed (look for .dstack.yml in the repo root). Codifies the idea→ship lifecycle and tells you which /dstack:* command to invoke at each stage.
---

# dstack workflow

dstack standardizes the "idea → shipped" workflow with three quality gates and Slack-routed cross-session attention. When you are working in a repo that has a `.dstack.yml` at its root, follow this lifecycle.

## The lifecycle

```
/dstack:start-task → /dstack:brainstorm → /dstack:plan → (implement) → /dstack:ship
                                  ↓                              ↓
                            entry gate                    pre-commit + pre-push gates
```

## When to invoke each command

| Trigger | Command | What it does |
|---|---|---|
| Starting a new task ("I want to fix X" / "let's add Y") | `/dstack:start-task "<short description>"` | Creates a worktree at `.worktrees/<slug>`, drops you into a new session, hands off to brainstorm |
| Active task needs a spec | `/dstack:brainstorm` | Wraps superpowers:brainstorming, sets `.dstack/current-spec` pointer (unblocks the entry gate) |
| Spec exists, ready to plan | `/dstack:plan` | Wraps superpowers:writing-plans, sets `.dstack/current-plan` pointer |
| Spec exists somewhere else (or you're refining without re-brainstorming) | `/dstack:set-spec <path>` | Manually points at a spec file |
| Implementation done, ready to merge | `/dstack:ship` | Runs pre-push gate → push → opens PR → clears state → pings Slack |
| Need user attention mid-task | `/dstack:ping <message>` | Posts a Slack message so the user knows to come back |

## What the gates do

- **Entry gate** (Edit/Write blocked unless `.dstack/current-spec` is set): forces you to spec before coding.
- **Pre-commit gate** (`git commit` triggers): runs lint → build → test sequentially. Blocks commit on first failure.
- **Pre-push gate** (`git push` or `gh pr create` triggers): runs `pr-review-toolkit:review-pr` (multi-agent code review), conditional sonarqube/coderabbit (gated by changeset size), and `gtg` PR readiness if a PR exists.

## Bypass mechanisms (for the pre-push gate only)

If you need to push despite the gate, you have three options:
- `DSTACK_SKIP_PRE_PUSH=1 git push` — env var bypass (one-shot).
- Include `[skip-gate]` in the latest commit message.
- Tiny diffs (default <10 lines) auto-bypass.

## When NOT to invoke dstack commands

- The repo doesn't have a `.dstack.yml` (no init done) → use plain git commands.
- The repo has `respect_metaswarm: true` in its `.dstack.yml` → metaswarm owns the workflow; dstack gates are no-ops.
- You're in a `git rebase` (the pre-commit gate auto-bypasses these to let you resolve conflicts).

---
description: Start a new task — creates a worktree, writes task metadata, hands off to /dstack:brainstorm.
argument-hint: "<task-name>"
---

# /dstack:start-task

You are starting a new task named: $ARGUMENTS

Follow these steps EXACTLY. Do not skip ahead.

## Step 1: Sanity checks

1. Run `git status --porcelain`. If output is non-empty, abort with: "Working tree is dirty. Commit or stash before starting a task." Do NOT proceed.
2. Run `git rev-parse --abbrev-ref HEAD`. If not on the default branch (usually `main` or `master`), tell the user and ask whether to proceed anyway. Default to abort.

## Step 2: Slugify the task name

Convert the task name to a branch slug:
- Lowercase
- Replace whitespace and non-alphanumeric chars with `-`
- Collapse repeated `-`
- Trim leading/trailing `-`
- Cap at 50 chars

Example: "Fix the Login Bug!" → `fix-the-login-bug`

Prefix with `dstack/` to namespace: `dstack/fix-the-login-bug`.

## Step 3: Create the worktree

Prefer the native `EnterWorktree` tool if available (it handles cleanup and harness integration automatically). If not available, fall back to:

```bash
git worktree add .worktrees/<slug> -b dstack/<slug>
```

Where `<slug>` is the slug from Step 2 (without the `dstack/` prefix).

Confirm the worktree was created. If creation fails, abort with the error.

## Step 4: Write task metadata

Inside the new worktree, create `.dstack/task-meta.json`:

```json
{
  "name": "$ARGUMENTS",
  "sessionId": "<value of $CLAUDE_SESSION_ID env var or 'unknown'>",
  "branch": "dstack/<slug>",
  "startedAt": "<current ISO 8601 timestamp>"
}
```

Use the `Write` tool to create the file. The directory `.dstack/` may need to be created first.

> NOTE: At this point Edit/Write should be unblocked because the entry gate is not yet active for this worktree (no .dstack.yml? if .dstack.yml inherits from the main checkout, the entry gate WILL fire — handle that case by writing task-meta.json BEFORE moving into the worktree, or by running `/dstack:set-spec` against the main checkout's spec for now). The cleanest path: the brainstorm step (next) sets the spec pointer, after which all is well.

## Step 5: Hand off to /dstack:brainstorm

Tell the user: "Worktree ready at `<path>`. Now invoking `/dstack:brainstorm` to spec the task."

Then invoke `/dstack:brainstorm` (use the SlashCommand tool, or instruct the user to run it).

---
description: Wrap superpowers:writing-plans, then set the .dstack/current-plan pointer.
---

# /dstack:plan

Same shape as `/dstack:brainstorm` but for plan-writing.

## Step 1: Capture the pre-plan state

Note today's date and list existing files in `docs/superpowers/plans/`.

## Step 2: Invoke the planning skill

Use the Skill tool to invoke `superpowers:writing-plans`. Reference the active spec from `.dstack/current-spec` (read the pointer, then pass the spec path as context).

## Step 3: Identify the new plan

After the skill returns, find the new plan file in `docs/superpowers/plans/` (today's date, latest mtime).

## Step 4: Set the dstack pointer

Determine the worktree root and write the plan's repo-relative path to `<root>/.dstack/current-plan`.

## Step 5: Confirm

Tell the user: "Plan set: `<path>`. Ready to execute."

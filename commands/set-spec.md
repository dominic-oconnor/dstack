---
description: Manually set .dstack/current-spec to a specific path. Use to recover from edge cases.
argument-hint: "<spec-file-path>"
---

# /dstack:set-spec

You are pointing the dstack entry gate at a specific spec file.

## Step 1: Verify the file exists

The argument is: $ARGUMENTS

Use the Read tool to read the file. If it doesn't exist, abort with: "File not found: $ARGUMENTS". Do NOT create it.

## Step 2: Resolve the worktree root

Run `git rev-parse --show-toplevel`. Capture the result as `<root>`.

## Step 3: Write the pointer

Make the spec path repo-relative if possible (strip `<root>/` prefix). Write it to `<root>/.dstack/current-spec` (creating `.dstack/` if needed).

## Step 4: Confirm

Tell the user: "Spec pointer set to `<path>`."

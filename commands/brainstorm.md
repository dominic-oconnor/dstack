---
description: Wrap superpowers:brainstorming, then set the .dstack/current-spec pointer.
---

# /dstack:brainstorm

You are running a brainstorming session that produces a spec, AND you must update the dstack pointer when finished.

## Step 1: Capture the pre-brainstorm state

Note the current ISO date (YYYY-MM-DD) and list existing files in `docs/superpowers/specs/`. You'll use this to identify the new spec.

## Step 2: Invoke the brainstorming skill

Use the Skill tool to invoke `superpowers:brainstorming`. Pass the user's original prompt verbatim as the args.

The brainstorming skill will write a spec to `docs/superpowers/specs/<YYYY-MM-DD>-<topic>-design.md` and commit it.

## Step 3: Identify the new spec

After the skill returns, list `docs/superpowers/specs/` again. Find the file that:
- Did NOT exist before Step 1
- Has today's date prefix
- If multiple match, pick the one with the latest mtime; tie-break lexicographically.

## Step 4: Set the dstack pointer

Determine the worktree root (`git rev-parse --show-toplevel`). Write the spec's repo-relative path to `<root>/.dstack/current-spec`. Create `.dstack/` if it doesn't exist.

## Step 5: Confirm

Tell the user: "Spec set: `<path>`. Entry gate is now satisfied. Run `/dstack:plan` next."

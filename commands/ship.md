---
description: Ship the current task — runs pre-push gate, pushes, opens PR if needed, clears dstack state.
---

# /dstack:ship

You are shipping the current dstack task. Follow these steps EXACTLY.

## Step 1: Sanity checks

1. Run `git rev-parse --show-toplevel` → `<root>`.
2. Read `<root>/.dstack/current-spec`. If missing, abort: "No active task — `/dstack:start-task` first."
3. Run `git status --porcelain`. If non-empty, abort: "Working tree dirty. Commit your changes first."
4. Run `git branch --show-current` → `<branch>`. If `main` or `master`, abort.

## Step 2: Run the pre-push gate manually

```bash
node ${CLAUDE_PLUGIN_ROOT}/hooks/dist/cli.js pre-bash <<EOF
{"hook_event_name":"PreToolUse","tool_name":"Bash","tool_input":{"command":"git push"},"cwd":"$(pwd)"}
EOF
```

If stdout contains `{"decision":"block","reason":"..."}`, STOP and surface the reason. Do NOT proceed.

If exit 0 with no stdout, proceed.

## Step 3: Push

```bash
git push -u origin HEAD
```

## Step 4: Open PR if none exists

```bash
gh pr view "$(git branch --show-current)" --json number,url 2>/dev/null
```

If exit 0, capture URL and skip to Step 5. Else create:

```bash
spec_path=$(cat .dstack/current-spec)
spec_content=$(cat "$spec_path")
gh pr create \
  --title "$(head -n 1 "$spec_path" | sed 's/^# *//')" \
  --body "$(printf 'Implements spec at \`%s\`.\n\n## Spec excerpt\n\n%s' "$spec_path" "$(echo "$spec_content" | head -50)")"
```

## Step 5: Clear state

```bash
rm -f .dstack/current-spec .dstack/current-plan .dstack/task-meta.json
```

## Step 6: Slack ping with PR URL

Capture the PR URL (may be empty if no PR was created in Step 4):

```bash
pr_url=$(gh pr view "$(git branch --show-current)" --json url --jq '.url' 2>/dev/null || echo "")
```

Fire the Slack ping:

```bash
node "${CLAUDE_PLUGIN_ROOT}/hooks/dist/cli.js" ship-notify --pr-url "$pr_url"
```

If exit 0: tell the user "Shipped. PR: $pr_url. State cleared."
If non-zero: relay stderr to the user.

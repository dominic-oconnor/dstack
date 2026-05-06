---
description: Post a manual Slack message via the dstack webhook. Useful for "I need attention" mid-task.
argument-hint: "<message>"
---

# /dstack:ping

You are posting a manual Slack message to the user's dstack notification webhook.

The message: $ARGUMENTS

## Steps

1. Determine the worktree root: `git rev-parse --show-toplevel` → `<root>`. If not in a git repo, abort: "/dstack:ping must be run inside a git repo."
2. Fire the ping by piping a synthetic Notification-shaped payload to the dispatcher:

```bash
node ${CLAUDE_PLUGIN_ROOT}/hooks/dist/cli.js on-notification <<EOF
{"hook_event_name":"Notification","tool_name":"PING:$ARGUMENTS","cwd":"$(pwd)"}
EOF
```

(NOTE: this approach reuses the on-notification handler's Slack plumbing. The `tool_name` field carries the message text, prefixed with `PING:` so the user can recognize it as a manual ping in Slack.)

A cleaner future version of `/dstack:ping` will go through a dedicated `cli.ts` subcommand (`node hooks/dist/cli.js ping "<message>"`). For now, reusing the on-notification path keeps the command working without expanding the dispatcher.

3. Confirm to the user: "Pinged Slack: $ARGUMENTS"

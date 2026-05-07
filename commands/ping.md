---
description: Post a manual Slack message via the dstack webhook. Useful for "I need attention" mid-task.
argument-hint: "<message>"
---

# /dstack:ping

You are posting a manual Slack message to the user's dstack notification webhook.

The message: $ARGUMENTS

## Steps

1. Determine the worktree root: `git rev-parse --show-toplevel`. If not in a git repo, abort with: "/dstack:ping must be run inside a git repo."

2. Pipe the message into the dedicated `ping` subcommand. The single-quoted `'EOF'` heredoc disables bash's expansion of the body — anything the user typed (including `$(...)`, backticks, `$VAR`) is preserved literally:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/hooks/dist/cli.js" ping <<'EOF'
   $ARGUMENTS
   EOF
   ```

3. If the exit code is 0: tell the user "Pinged Slack: $ARGUMENTS". If non-zero: relay the stderr to the user.

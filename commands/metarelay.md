---
description: Manage metarelay integration — install walkthrough or fetch dstack handler templates.
argument-hint: "[install|add-handlers]"
---

# /dstack:metarelay

You are running the dstack metarelay integration command.

Argument: $ARGUMENTS (default: install)

## Steps

1. Determine the subcommand from `$ARGUMENTS`. If empty, default to `install`. Trim whitespace.

2. Run `git rev-parse --show-toplevel`. If not in a git repo, abort: "/dstack:metarelay must be run inside a git repo."

3. Branch on subcommand:

### install

Print the install walkthrough to the user. **No subprocess.** Verbatim text:

> ## Installing metarelay
>
> 1. Install the package:
>
>    ```
>    pip install metarelay
>    ```
>
> 2. Set up a Supabase project at https://supabase.com (free tier is fine). You'll need:
>    - The project URL
>    - The anon key
>
> 3. Create your initial config at `~/.metarelay/config.yaml`:
>
>    ```yaml
>    supabase:
>      url: <your-project-url>
>      anon_key: <your-anon-key>
>
>    handlers:
>      # Add handlers here. Run /dstack:metarelay add-handlers for dstack defaults.
>    ```
>
> 4. Start the daemon:
>
>    ```
>    metarelay start
>    ```
>
> 5. Add dstack handlers: `/dstack:metarelay add-handlers`. Copy-paste the output into your config under the `handlers:` key.
>
> 6. Verify: `metarelay status` (metarelay's own CLI).

### add-handlers

Run:

```bash
node "${CLAUDE_PLUGIN_ROOT}/hooks/dist/cli.js" metarelay-handlers
```

Tell the user: "Add this YAML under the `handlers:` key in `~/.metarelay/config.yaml`. These handlers wake Claude (`claude -p`) on GitHub events so Claude can act on the event automatically (read review, address comment, investigate CI failure, etc.)." Then print the stdout from the subcommand verbatim.

### unknown

If the subcommand is anything else, tell the user: "Unknown subcommand: $ARGUMENTS. Valid: install, add-handlers."

---
description: Manage metarelay integration — status, install, add-handlers, enable/disable.
argument-hint: "[status|install|add-handlers|enable|disable]"
---

# /dstack:metarelay

You are running the dstack metarelay integration command.

Argument: $ARGUMENTS (default: status)

## Steps

1. Determine the subcommand from `$ARGUMENTS`. If empty, default to `status`. Trim whitespace.

2. Run `git rev-parse --show-toplevel`. If not in a git repo, abort: "/dstack:metarelay must be run inside a git repo."

3. Branch on subcommand:

### status

Run:

```bash
node "${CLAUDE_PLUGIN_ROOT}/hooks/dist/cli.js" metarelay-status
```

Print the stdout to the user verbatim.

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
> 6. Verify: `/dstack:metarelay status`.

### add-handlers

Run:

```bash
node "${CLAUDE_PLUGIN_ROOT}/hooks/dist/cli.js" metarelay-handlers
```

Tell the user: "Add this YAML under the `handlers:` key in `~/.metarelay/config.yaml`:" then print the stdout from the subcommand verbatim.

### enable

Run:

```bash
node "${CLAUDE_PLUGIN_ROOT}/hooks/dist/cli.js" metarelay-toggle enable
```

Print the stdout (confirmation message) to the user.

### disable

Run:

```bash
node "${CLAUDE_PLUGIN_ROOT}/hooks/dist/cli.js" metarelay-toggle disable
```

Print the stdout to the user.

### unknown

If the subcommand is anything else, tell the user: "Unknown subcommand: $ARGUMENTS. Valid: status, install, add-handlers, enable, disable."

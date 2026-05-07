# Working on dstack itself

This is the dstack plugin's own repo. The plugin dogfoods itself — `/dstack:init` should be run on this repo, and from then on the entry gate applies to your edits here too.

## Repo layout

- `src/` — TypeScript runtime (gates, adapters, config)
- `hooks/dist/` — compiled output, **checked in** (so consumers don't need a build step)
- `hooks/*.sh` — bash shims that call `node hooks/dist/cli.js`
- `commands/*.md` — `/dstack:*` slash commands
- `agents/`, `skills/` — agent/skill definitions (added in later plans)
- `.claude-plugin/{plugin,marketplace}.json` — plugin manifest

## Development workflow

1. Make changes in `src/`
2. Run `npm test` (TDD)
3. Run `npm run build` — this compiles AND copies into `hooks/dist/`
4. Commit both `src/` and `hooks/dist/` together (CI verifies they're in sync)

## Subprocess discipline (non-negotiable)

All shell-outs use `execFile` (via `src/utils/run.ts`), never `exec` with string interpolation. Config-file inputs flow into adapter calls; `execFile` eliminates the shell-injection bug class by construction.

## Testing

- `vitest run` — full test suite
- `vitest` — watch mode
- Coverage target: ≥85% on `src/gates/` and `src/config/`

---

## Composition with metarelay

dstack works standalone and gets richer when [metarelay](https://github.com/dsifry/metarelay) is also installed. metarelay is a separate tool that routes GitHub webhook events into Slack pings or `claude -p` invocations.

| Event | Without metarelay | With metarelay |
|---|---|---|
| Permission needed | Slack ping | Slack ping (same) |
| Idle | Slack ping with last assistant message | Slack ping (same) |
| Pre-push gate fails | Slack ping with reason | Slack ping (same) |
| Push succeeds (PR) | Slack ping with PR URL | Slack ping (same) |
| Manual `/dstack:ping` | Slack ping | Slack ping (same) |
| **PR review submitted** | Silent | Slack ping with reviewer + URL |
| **PR comment created** | Silent | Slack ping with comment + author |
| **CI failure** | Silent | Slack ping with workflow URL |
| **Workflow-run failure** | Silent | Slack ping |

Run `/dstack:metarelay status` to see your config. Run `/dstack:metarelay install` for the install walkthrough.

# dstack

Personal Claude Code plugin. Standardizes the idea→ship workflow across projects with three gates (entry, pre-commit, pre-push) and routes session-attention events to Slack.

**Status:** v0.1 — Foundation + Entry Gate (other gates in follow-up versions).

## Quick install

```bash
# In Claude Code
/plugin marketplace add dominicoconnor/dstack
/plugin install dstack
```

Then in any project:

```bash
/dstack:init        # bootstraps .dstack.yml from inference + Q&A
/dstack:start-task "describe your task"
```

## Design

See [docs/superpowers/specs/2026-05-06-dstack-plugin-design.md](docs/superpowers/specs/2026-05-06-dstack-plugin-design.md) for the full design spec.

## Development

```bash
npm install
npm test           # vitest
npm run lint       # eslint
npm run typecheck  # tsc --noEmit
npm run build      # compiles src/ → dist/ → hooks/dist/
```

## License

MIT

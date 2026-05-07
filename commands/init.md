---
description: Bootstrap dstack for this repo — infers config from the project, asks about gaps, writes .dstack.yml.
---

# /dstack:init

You are bootstrapping dstack for the current repository. Follow these steps exactly:

## Step 1: Run inference

Run this command and capture its JSON output:

```bash
node ${CLAUDE_PLUGIN_ROOT}/hooks/dist/init-cli.js infer
```

This returns a JSON object with `detected` (what we found) and `draftConfig` (the proposed `.dstack.yml`).

The detection report includes:
- `stacks`: array of detected stacks (node, python, rust, go, ruby)
- `sonarqube`: boolean (sonar-project.properties present)
- `coderabbit`: boolean (.coderabbit.yaml/.yml present)
- `metaswarm`: boolean (metaswarm referenced in .claude/settings.json)
- `gitignoreCovers`: { dstack: boolean, worktrees: boolean }
- `metarelay`: `'configured' | 'not-configured' | 'invalid'` (state of `~/.metarelay/config.yaml`)

## Step 2: Show the user the detection report

Format it as a short bulleted summary, e.g.:
- Stack: Node (package.json with `lint`, `build`, `test` scripts)
- SonarQube: detected
- CodeRabbit: not detected
- Metaswarm: not detected → `respect_metaswarm` will be `false`
- `.gitignore`: does not yet exclude `.dstack/` or `.worktrees/`
- Metarelay: render based on `detected.metarelay`:
  - `configured` → "configured (handlers loaded from `~/.metarelay/config.yaml`)"
  - `not-configured` → "not configured (run `/dstack:metarelay install` for setup instructions)"
  - `invalid` → "invalid config (run `/dstack:metarelay status` for details)"

## Step 3: Ask about gaps (only what we couldn't infer)

For each of these, ask the user **one question at a time** in this order. Skip any that don't apply.

1. **Slack webhook** (only if `~/.dstack/config.json` does not exist or has no webhookUrl):
   > "I don't see a Slack webhook in `~/.dstack/config.json`. Paste one now (`https://hooks.slack.com/services/...`) or type `skip`."

2. **SonarQube threshold** (only if sonarqube detected):
   > "SonarQube detected. Use the default 200-line changeset threshold? (y/n; if n, what threshold?)"

3. **CodeRabbit threshold** (only if coderabbit detected):
   > "CodeRabbit detected. Use the default 200-line changeset threshold? (y/n; if n, what threshold?)"

4. **gitignore amendments** (only if either is false):
   > "Add `.dstack/` and `.worktrees/` to `.gitignore`? (y/n, default y)"

5. **gtg install** (only if `gtg --version` fails):
   > "`gtg` is not installed. Install it now with `pip install gtg`? (y/n, default y)"

## Step 4: Write the files

- Write `.dstack.yml` at the repo root with the (possibly user-modified) config.
- If user agreed in (4), append the gitignore additions.
- If user provided a Slack webhook in (1), write `~/.dstack/config.json` with `{"slack":{"webhookUrl":"..."}}`.
- If user agreed in (5), run `pip install gtg`.

## Step 5: Stage but DO NOT commit

```bash
git add .dstack.yml .gitignore
git status
```

Tell the user: "Files staged. Review with `git diff --cached` and commit when ready."

## Important constraints

- Never auto-commit.
- Never write to `~/.metarelay/config.yaml` from this command. (The `/dstack:metarelay add-handlers` command handles that, in a later plan version.)
- If anything fails, stop and tell the user clearly. Do not partially apply changes.

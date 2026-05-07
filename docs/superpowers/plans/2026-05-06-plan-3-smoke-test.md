# Plan 3 Smoke Test (resume tomorrow)

**Status:** Plan 3 implementation complete (8 of 9 tasks). Last commit `06894e3` on `main`. 131 tests passing. Awaiting this manual smoke before tagging `v0.3.0-slack`.

## Three known UX quirks — read first

1. **Notification pings will say `"Permission needed: unknown"`.** Claude Code's Notification event payload uses `message`, not `tool_name` like the plan assumed. The handler reads `tool_name` and falls back to `"unknown"`. *Functional, just ugly.* Plan 4 cleans up.

2. **`/dstack:ping` is throttled (60s window).** Because it routes through the `on-notification` hook, it inherits the Notification throttle. Two pings within 60s → second one silently dropped. Wait between test pings. Plan 4 adds a real `cli.ts ping` subcommand that bypasses.

3. **`/dstack:ping` doesn't escape `$ARGUMENTS`.** Avoid `"`, backticks, `$()` in test pings — they'll cause malformed JSON or shell expansion. Worst case the ping just doesn't fire (fail open).

---

## Setup

In Claude Code in the dstack repo:

```
/plugin marketplace remove dominicoconnor
/plugin marketplace add /Users/dominicoconnor/projects/dstack
/plugin install dstack
```

**Restart Claude Code** (exit and re-launch) so the new hooks load.

Edit `~/.dstack/config.json` and add (or confirm) the Slack webhook:

```json
{
  "slack": {
    "webhookUrl": "https://hooks.slack.com/services/YOUR/WEBHOOK/URL",
    "throttleNotificationSeconds": 60
  }
}
```

(Get a webhook URL from your Slack workspace's Incoming Webhooks app.)

---

## Test 1 — Stop event

In any dstack-init'd repo (the dstack repo itself works), ask Claude something trivial:

> what's the date?

When Claude finishes its turn, the Stop hook fires.

**Expected Slack ping:** `[<repo>/<branch>/s<sid>] Idle. Awaiting input.`

---

## Test 2 — Notification event + throttle

Ask Claude to do something that requires permission:

> create a file at /tmp/dstack-notif-test with the word "ok"

When the permission prompt appears, the Notification hook fires.

**Expected Slack ping:** `[<repo>/<branch>/s<sid>] Permission needed: unknown` (the "unknown" is known issue #1 above).

Try a second permission within 60s — should NOT produce another ping (throttled).

---

## Test 3 — Pre-push failure ping

In a test repo with a deliberately failing lint script (`"scripts": {"lint": "false"}` in `package.json`) and a >10-line change, ask Claude to commit and push.

Pre-push gate blocks.

**Expected Slack ping:** `[<repo>/<branch>/s<sid>] Push blocked: <reason>`

---

## Test 4 — `/dstack:ping`

In Claude Code:

```
/dstack:ping help me with auth
```

**Expected Slack ping:** `[<repo>/<branch>/s<sid>] Permission needed: PING:help me with auth` (ugly format from issue #2 — Plan 4 cleans this up).

---

## Test 5 — Failure logging

Edit `~/.dstack/config.json` and break the webhook URL (e.g., replace with `https://hooks.slack.com/services/INVALID`). Trigger any event (e.g., ask Claude something trivial so the Stop hook fires).

**Expected:**
- Session continues normally (no block, no error to the user).
- `~/.dstack/logs/slack.log` has a new line with timestamp + error message.

```bash
tail -3 ~/.dstack/logs/slack.log
```

Restore the real webhook URL after.

---

## If all tests pass: tag the milestone

```bash
cd /Users/dominicoconnor/projects/dstack
git tag -a v0.3.0-slack -m "Plan 3 complete: Slack outbound notifications (3 known UX quirks deferred to Plan 4)"
git tag --list   # should show v0.1.0-foundation, v0.2.0-gates, v0.3.0-slack
```

Then we're on to Plan 4.

---

## State to verify cold (run these to orient yourself if you forget where things are)

```bash
cd /Users/dominicoconnor/projects/dstack
git log --oneline -5              # most recent commits — top should be 06894e3 ship.md TODO note
git tag --list                     # v0.1.0-foundation, v0.2.0-gates so far
npm test 2>&1 | tail -5            # should show 131 passing
cat ~/.dstack/config.json          # confirm webhook is set
```

## What's next after smoke (Plan 4 scope)

- adapters: `metarelay.ts` (detection of daemon/config, status query)
- commands: `/dstack:metarelay {status|install|add-handlers|enable|disable}`
- templates: `metarelay-handlers.yml`
- cli.ts: add `ship-notify` subcommand (closes Plan 3 follow-up — postPushSuccess Slack wiring)
- cli.ts: add `ping` subcommand (closes Plan 3 quirks #2 and #3)
- cli.ts: fix Notification handler to read `message` field (closes Plan 3 quirk #1)
- Bidirectional Slack reply via metarelay → `RemoteTrigger`
- Roll in carryover follow-ups: `pr-review` regex broadening, `runCommand` quoting, `init-cli.js` wiring, gitkeep cleanup

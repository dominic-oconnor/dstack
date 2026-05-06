# dstack Plugin — Slack Notifications Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Wire up cross-session Slack attention routing per spec §8. After this plan, dstack pings a Slack webhook on five events: `Notification` (Claude waiting on user), `Stop` (session idle), pre-push gate failure, post-push success (from `/dstack:ship`), and manual `/dstack:ping`. Each message is prefixed `[<repo>/<branch>/s<short-sid>]` so 2–5 concurrent sessions are distinguishable.

**Architecture:** Continues the layered pattern. New Layer 2 modules: `notify/format.ts` (pure message templates) and `adapters/slack.ts` (webhook poster with throttle + log-on-fail, never throws). The cli.ts dispatcher's `on-stop` and `on-notification` branches become real, and the pre-push gate's failure path is retrofitted to fire a Slack ping. New Layer 1: two hook shims, one new command (`/dstack:ping`), one new skill (`workflow/SKILL.md`), and three new entries in `hooks/hooks.json` (Stop, Notification, plus a PostToolUse on Bash for the post-push success ping path is **not** added here — the post-push success ping fires from `/dstack:ship` itself, see below).

**Tech Stack:** Same as Plans 1+2 (TypeScript ESM, vitest, zod, Node ≥20). Plan 3 uses Node 20+'s **native `fetch`** for the webhook POST — no subprocess, no curl, easier to mock in tests.

**Source spec:** `docs/superpowers/specs/2026-05-06-dstack-plugin-design.md` (commit `8e466bb`).
**Plan 1+2 baseline:** tag `v0.2.0-gates` (after Plan 2's smoke test).

## Controller decisions

These resolve §8 and refine the integration points:

1. **Slack outbound mechanism:** native `fetch()` (Node 20+), not `curl` subprocess. Cleaner, testable via `vi.spyOn(globalThis, 'fetch')`, and no extra runtime dependency.

2. **Throttle persistence:** per-session JSON file at `~/.dstack/throttle/<sid>.json` containing `{lastNotificationAt: <iso8601>}`. Atomic write via temp file + rename. Keyed by `CLAUDE_SESSION_ID` (full, not short — short-sid collisions across users would corrupt state). Throttle applies ONLY to `Notification` events per spec; other events are unthrottled.

3. **Failure logging:** append to `~/.dstack/logs/slack.log` (one line per failure, ISO timestamp + error). Rotation explicitly out of scope — log small enough to ignore.

4. **Session ID format:** `repo/branch/s<short-sid>` where `short-sid` = first 6 chars of `$CLAUDE_SESSION_ID`. Falls back to `"anon"` when env var missing (e.g., when invoking `/dstack:ping` outside a Claude Code session). The full sid is only used internally for throttle keying.

5. **Stop event "Last: ..." truncation:** the spec calls for `[<sid>] Idle. Last: "<truncated 80c>"`. Computing this requires parsing the transcript JSONL at `transcript_path` (provided in Stop hook input) and finding the most recent assistant message. **For v1 we ship without the "Last: ..." part** — message reads `[<sid>] Idle. Awaiting input.` Adding transcript parsing later is a minor follow-up; not blocking.

6. **Post-push success ping fires from `/dstack:ship`, NOT from the pre-push gate hook.** Reasoning: the hook runs BEFORE the actual `git push`. It can't know whether the push succeeded or what the PR URL is. Firing from `/dstack:ship` (which orchestrates push → PR creation) gives accurate "Pushed. PR: <url>" semantics. The hook fires Slack ONLY on failure.

7. **Per-event opt-in via `.dstack.yml`:** `notifications.slack.events` array (already in schema) gates each event type. Gates check both: (a) `notifications.slack.enabled` and (b) `events` array contains the relevant kind. If either says no → silent skip.

8. **Bidirectional Slack reply:** explicitly OUT OF SCOPE (Plan 4 metarelay handlers). Plan 3 ships outbound only.

## Out of scope for THIS plan

- Bidirectional Slack reply via metarelay + `RemoteTrigger` (Plan 4)
- Block Kit / rich Slack formatting (mrkdwn only for now)
- Stop hook transcript parsing for "Last: ..." (deferred — see decision #5)
- `SubagentStop` pings (deferred per spec §15: "too granular")
- Pre-commit fail Slack pings (deferred per spec §15: "too noisy — user sees in terminal")

---

## File Structure (this plan creates or modifies)

```
dstack/
├── src/
│   ├── notify/
│   │   ├── format.ts              [Task 1]   message templates (pure)
│   │   └── format.test.ts         [Task 1]
│   ├── adapters/
│   │   ├── slack.ts               [Task 2]   webhook poster + throttle + log
│   │   └── slack.test.ts          [Task 2]
│   ├── cli.ts                     [Task 3]   modify: handleStop, handleNotification, retrofit pre-push fail path
│   └── cli.test.ts                [Task 3]   extend: cover new handlers
├── hooks/
│   ├── on-stop.sh                 [Task 4]   new shim
│   ├── on-notification.sh         [Task 4]   new shim
│   └── hooks.json                 [Task 5]   modify: add Stop + Notification entries
├── commands/
│   └── ping.md                    [Task 6]   new /dstack:ping command
├── skills/
│   └── workflow/
│       └── SKILL.md               [Task 7]   new workflow skill
└── docs/superpowers/plans/
    └── 2026-05-06-dstack-plugin-slack-notifications.md  [this file]
```

(Note: `commands/ship.md` is modified in Task 8 to fire post-push success Slack ping.)

---

## Phase A: Format + Slack adapter (Tasks 1–2)

### Task 1: `src/notify/format.ts` — message templates + session context

**Files:** `src/notify/format.ts`, `src/notify/format.test.ts`.

Pure functions: build the session prefix, format each event type's message. No I/O.

- [ ] **Step 1: Write the failing tests**

```typescript
// src/notify/format.test.ts
import { describe, it, expect } from 'vitest';
import { buildSessionContext, formatPrefix, formatMessage } from './format.js';

describe('buildSessionContext', () => {
  it('uses first 6 chars of CLAUDE_SESSION_ID', () => {
    const ctx = buildSessionContext({
      repoRoot: '/Users/x/projects/acme',
      branch: 'feat/auth',
      env: { CLAUDE_SESSION_ID: 'a1b2c3d4-deadbeef' },
    });
    expect(ctx.repo).toBe('acme');
    expect(ctx.branch).toBe('feat/auth');
    expect(ctx.shortSid).toBe('a1b2c3');
    expect(ctx.fullSid).toBe('a1b2c3d4-deadbeef');
  });

  it('falls back to "anon" when CLAUDE_SESSION_ID is missing', () => {
    const ctx = buildSessionContext({
      repoRoot: '/Users/x/projects/acme',
      branch: 'main',
      env: {},
    });
    expect(ctx.shortSid).toBe('anon');
    expect(ctx.fullSid).toBe('anon');
  });

  it('uses repoRoot basename as repo name', () => {
    const ctx = buildSessionContext({
      repoRoot: '/some/long/path/to/my-cool-repo',
      branch: 'main',
      env: {},
    });
    expect(ctx.repo).toBe('my-cool-repo');
  });
});

describe('formatPrefix', () => {
  it('produces [repo/branch/s<short>] form', () => {
    const prefix = formatPrefix({
      repo: 'acme',
      branch: 'feat/auth',
      shortSid: '2af31e',
      fullSid: '2af31e0a-...',
    });
    expect(prefix).toBe('[acme/feat/auth/s2af31e]');
  });
});

describe('formatMessage', () => {
  const ctx = {
    repo: 'acme',
    branch: 'feat/auth',
    shortSid: '2af31e',
    fullSid: '2af31e0a-...',
  };

  it('formats notification with the tool name', () => {
    const msg = formatMessage({ type: 'notification', tool: 'Bash' }, ctx);
    expect(msg).toBe('[acme/feat/auth/s2af31e] Permission needed: Bash');
  });

  it('formats stop with idle prompt', () => {
    const msg = formatMessage({ type: 'stop' }, ctx);
    expect(msg).toBe('[acme/feat/auth/s2af31e] Idle. Awaiting input.');
  });

  it('formats prePushFail with the reason', () => {
    const msg = formatMessage({ type: 'prePushFail', reason: 'lint failed' }, ctx);
    expect(msg).toBe('[acme/feat/auth/s2af31e] Push blocked: lint failed');
  });

  it('formats postPushSuccess with the PR URL', () => {
    const msg = formatMessage(
      { type: 'postPushSuccess', prUrl: 'https://github.com/x/y/pull/42' },
      ctx,
    );
    expect(msg).toBe('[acme/feat/auth/s2af31e] Pushed. PR: https://github.com/x/y/pull/42');
  });

  it('formats postPushSuccess with "no PR yet" when prUrl is null', () => {
    const msg = formatMessage({ type: 'postPushSuccess', prUrl: null }, ctx);
    expect(msg).toBe('[acme/feat/auth/s2af31e] Pushed. PR: no PR yet');
  });

  it('formats ping with the user message', () => {
    const msg = formatMessage({ type: 'ping', message: 'stuck on x' }, ctx);
    expect(msg).toBe('[acme/feat/auth/s2af31e] stuck on x');
  });
});
```

- [ ] **Step 2: Run tests, expect FAIL**

```bash
cd /Users/dominicoconnor/projects/dstack
npm test -- src/notify/format.test.ts
```

Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/notify/format.ts`**

```typescript
// src/notify/format.ts
// Pure functions: session-context construction and message formatting.
// No I/O. Caller handles env reads, git lookups, and disk.

import { basename } from 'node:path';

export interface SessionContext {
  /** Basename of the worktree root (the "repo name" for ping purposes). */
  repo: string;
  /** Current git branch (or "HEAD" if detached). */
  branch: string;
  /** First 6 chars of CLAUDE_SESSION_ID; "anon" when env var missing. */
  shortSid: string;
  /** Full CLAUDE_SESSION_ID (used internally for throttle keying); "anon" when missing. */
  fullSid: string;
}

export interface SessionInputs {
  repoRoot: string;
  branch: string;
  env: Record<string, string | undefined>;
}

export function buildSessionContext(inputs: SessionInputs): SessionContext {
  const repo = basename(inputs.repoRoot);
  const fullSid = inputs.env.CLAUDE_SESSION_ID ?? 'anon';
  const shortSid = fullSid === 'anon' ? 'anon' : fullSid.slice(0, 6);
  return {
    repo,
    branch: inputs.branch,
    shortSid,
    fullSid,
  };
}

export function formatPrefix(ctx: SessionContext): string {
  return `[${ctx.repo}/${ctx.branch}/s${ctx.shortSid}]`;
}

export type SlackEvent =
  | { type: 'notification'; tool: string }
  | { type: 'stop' }
  | { type: 'prePushFail'; reason: string }
  | { type: 'postPushSuccess'; prUrl: string | null }
  | { type: 'ping'; message: string };

export function formatMessage(event: SlackEvent, ctx: SessionContext): string {
  const prefix = formatPrefix(ctx);
  switch (event.type) {
    case 'notification':
      return `${prefix} Permission needed: ${event.tool}`;
    case 'stop':
      return `${prefix} Idle. Awaiting input.`;
    case 'prePushFail':
      return `${prefix} Push blocked: ${event.reason}`;
    case 'postPushSuccess':
      return `${prefix} Pushed. PR: ${event.prUrl ?? 'no PR yet'}`;
    case 'ping':
      return `${prefix} ${event.message}`;
  }
}
```

- [ ] **Step 4: Run tests, expect PASS** — 10 passed.

- [ ] **Step 5: Lint + typecheck.**

- [ ] **Step 6: Commit**

```bash
git add src/notify/format.ts src/notify/format.test.ts
git commit -m "feat(notify): format — session context + per-event message templates"
```

---

### Task 2: `src/adapters/slack.ts` — webhook poster

**Files:** `src/adapters/slack.ts`, `src/adapters/slack.test.ts`.

Posts to a Slack webhook via native `fetch`. Optional throttle: keyed by full session ID, persisted to `~/.dstack/throttle/<sid>.json`. Logs failures to `~/.dstack/logs/slack.log`. **Never throws.**

- [ ] **Step 1: Write the failing tests**

```typescript
// src/adapters/slack.test.ts
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { sendSlack } from './slack.js';

describe('sendSlack', () => {
  let homeDir: string;
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    homeDir = mkdtempSync(join(tmpdir(), 'dstack-slack-'));
    originalFetch = globalThis.fetch;
  });

  afterEach(() => {
    rmSync(homeDir, { recursive: true, force: true });
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('returns kind=no-config when webhookUrl is null', async () => {
    const result = await sendSlack({
      webhookUrl: null,
      message: 'hi',
      fullSid: 'sid-1',
      homeDir,
    });
    expect(result.kind).toBe('no-config');
  });

  it('POSTs to webhook on happy path', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('ok', { status: 200 }));
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;
    const result = await sendSlack({
      webhookUrl: 'https://hooks.slack.com/services/x/y/z',
      message: 'hi',
      fullSid: 'sid-1',
      homeDir,
    });
    expect(result.kind).toBe('sent');
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://hooks.slack.com/services/x/y/z');
    expect((init as RequestInit).method).toBe('POST');
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({ text: 'hi' });
  });

  it('returns kind=error and logs to file when fetch rejects', async () => {
    globalThis.fetch = vi
      .fn()
      .mockRejectedValue(new Error('network unreachable')) as unknown as typeof globalThis.fetch;
    const result = await sendSlack({
      webhookUrl: 'https://hooks.slack.com/services/x/y/z',
      message: 'hi',
      fullSid: 'sid-1',
      homeDir,
    });
    expect(result.kind).toBe('error');
    const logPath = join(homeDir, '.dstack', 'logs', 'slack.log');
    expect(existsSync(logPath)).toBe(true);
    const log = readFileSync(logPath, 'utf8');
    expect(log).toContain('network unreachable');
  });

  it('returns kind=error and logs when webhook returns non-2xx', async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(new Response('rate limited', { status: 429 })) as unknown as typeof globalThis.fetch;
    const result = await sendSlack({
      webhookUrl: 'https://hooks.slack.com/services/x/y/z',
      message: 'hi',
      fullSid: 'sid-1',
      homeDir,
    });
    expect(result.kind).toBe('error');
    const log = readFileSync(join(homeDir, '.dstack', 'logs', 'slack.log'), 'utf8');
    expect(log).toMatch(/429/);
  });

  it('returns kind=throttled when within throttle window', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('ok', { status: 200 }));
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;

    const first = await sendSlack({
      webhookUrl: 'https://hooks.slack.com/services/x/y/z',
      message: 'first',
      fullSid: 'sid-1',
      homeDir,
      throttleWindowSeconds: 60,
    });
    expect(first.kind).toBe('sent');

    const second = await sendSlack({
      webhookUrl: 'https://hooks.slack.com/services/x/y/z',
      message: 'second',
      fullSid: 'sid-1',
      homeDir,
      throttleWindowSeconds: 60,
    });
    expect(second.kind).toBe('throttled');
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('does not throttle different session IDs', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('ok', { status: 200 }));
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;

    await sendSlack({
      webhookUrl: 'https://hooks.slack.com/services/x/y/z',
      message: 'a',
      fullSid: 'sid-A',
      homeDir,
      throttleWindowSeconds: 60,
    });
    await sendSlack({
      webhookUrl: 'https://hooks.slack.com/services/x/y/z',
      message: 'b',
      fullSid: 'sid-B',
      homeDir,
      throttleWindowSeconds: 60,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not throttle when throttleWindowSeconds is omitted', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('ok', { status: 200 }));
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;

    await sendSlack({
      webhookUrl: 'https://hooks.slack.com/services/x/y/z',
      message: '1',
      fullSid: 'sid-1',
      homeDir,
    });
    await sendSlack({
      webhookUrl: 'https://hooks.slack.com/services/x/y/z',
      message: '2',
      fullSid: 'sid-1',
      homeDir,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
```

- [ ] **Step 2: Run tests, expect FAIL.**

- [ ] **Step 3: Implement `src/adapters/slack.ts`**

```typescript
// src/adapters/slack.ts
// Posts to a Slack incoming webhook via native fetch (Node 20+).
// - Never throws. Returns a discriminated union.
// - Optional throttle: keyed by full session ID, persisted on disk.
// - Logs failures to ~/.dstack/logs/slack.log.

import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';

export interface SendSlackInput {
  /** Webhook URL from global config; null when unconfigured. */
  webhookUrl: string | null;
  /** Pre-formatted message body (already contains the [<sid>] prefix). */
  message: string;
  /** Full session ID for throttle keying. Use 'anon' if missing. */
  fullSid: string;
  /** Home directory for throttle/log paths. Allows test injection of tmp dirs. */
  homeDir: string;
  /** When set, suppress sends within this window for the same fullSid. */
  throttleWindowSeconds?: number;
}

export type SendSlackResult =
  | { kind: 'sent' }
  | { kind: 'throttled' }
  | { kind: 'no-config' }
  | { kind: 'error'; message: string };

export async function sendSlack(input: SendSlackInput): Promise<SendSlackResult> {
  if (input.webhookUrl === null) return { kind: 'no-config' };

  // Throttle check
  if (typeof input.throttleWindowSeconds === 'number') {
    const last = readThrottleStamp(input.homeDir, input.fullSid);
    if (last !== null) {
      const ageSeconds = (Date.now() - last) / 1000;
      if (ageSeconds < input.throttleWindowSeconds) {
        return { kind: 'throttled' };
      }
    }
  }

  // POST
  let response: Response;
  try {
    response = await fetch(input.webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: input.message }),
    });
  } catch (e) {
    const msg = (e as Error).message;
    appendFailureLog(input.homeDir, `fetch error: ${msg}`);
    return { kind: 'error', message: msg };
  }

  if (!response.ok) {
    const msg = `webhook returned ${response.status}`;
    appendFailureLog(input.homeDir, msg);
    return { kind: 'error', message: msg };
  }

  // On success, update throttle stamp (only when throttle is in use)
  if (typeof input.throttleWindowSeconds === 'number') {
    writeThrottleStamp(input.homeDir, input.fullSid);
  }

  return { kind: 'sent' };
}

function throttlePath(homeDir: string, fullSid: string): string {
  return join(homeDir, '.dstack', 'throttle', `${fullSid}.json`);
}

function readThrottleStamp(homeDir: string, fullSid: string): number | null {
  const path = throttlePath(homeDir, fullSid);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { lastNotificationAt?: unknown };
    if (typeof parsed.lastNotificationAt !== 'string') return null;
    const time = Date.parse(parsed.lastNotificationAt);
    return Number.isNaN(time) ? null : time;
  } catch {
    return null;
  }
}

function writeThrottleStamp(homeDir: string, fullSid: string): void {
  const dir = join(homeDir, '.dstack', 'throttle');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const path = throttlePath(homeDir, fullSid);
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify({ lastNotificationAt: new Date().toISOString() }));
  renameSync(tmp, path); // atomic
}

function appendFailureLog(homeDir: string, message: string): void {
  const dir = join(homeDir, '.dstack', 'logs');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const line = `${new Date().toISOString()} ${message}\n`;
  appendFileSync(join(dir, 'slack.log'), line);
}
```

- [ ] **Step 4: Run tests, expect PASS** — 7 passed.

- [ ] **Step 5: Lint + typecheck.**

- [ ] **Step 6: Commit**

```bash
git add src/adapters/slack.ts src/adapters/slack.test.ts
git commit -m "feat(adapter): slack — webhook poster with throttle and log-on-fail"
```

---

## Phase B: CLI Integration (Task 3)

### Task 3: `src/cli.ts` — wire on-stop, on-notification, retrofit pre-push fail

**Files:**
- Modify: `src/cli.ts`
- Modify: `src/cli.test.ts` — extend with new handler tests

The two new hook branches and the pre-push retrofit. Important: since the `homeDir` is a runtime concern, the new helpers in cli.ts read it from `os.homedir()`. For tests we'll inject via the routeHook's stubs (the existing test file pattern) — actual disk operations stay in the adapter (already tested).

- [ ] **Step 1: Extend `src/cli.test.ts` with handler-routing checks for the new hooks**

The existing `routeHook` test already covers `on-stop` and `on-notification` routing — they were stubbed to allow in Plan 1. We don't need new routing tests; the existing 4 tests still cover the contract. The behavior of the new handlers is harder to unit-test from cli.ts (they read env, configs, home dir) — we lean on the adapter tests + smoke tests for that. Add ONE assertion to confirm Stop returns allow even when its work fails internally:

```typescript
// Add to src/cli.test.ts — append to the existing describe('routeHook') block:

  it('returns allow even when stop handler is invoked with empty input', async () => {
    // The real handleStop reads env + configs; with stubs we just confirm the contract.
    const result = await routeHook('on-stop', {}, stubs);
    expect(result.allow).toBe(true);
  });
```

(This is a marginal addition; the existing tests already cover `on-stop` routing. Skip if the engineer prefers not to add.)

- [ ] **Step 2: Modify `src/cli.ts`**

Replace the `handleStop`, `handleNotification`, and `handlePreBash` functions. Add helper imports.

**Imports to add at the top of cli.ts (alongside existing imports):**

```typescript
import { homedir } from 'node:os';
import { sendSlack } from './adapters/slack.js';
import { buildSessionContext, formatMessage, type SlackEvent } from './notify/format.js';
import { loadGlobalConfigFromDisk } from './config/load.js';
```

**Replace `handleStop`:**

```typescript
async function handleStop(input: HookInput): Promise<GateDecision> {
  await fireSlackForHook(input, { type: 'stop' }, /* throttle */ false);
  return { allow: true };
}
```

**Replace `handleNotification`:**

```typescript
async function handleNotification(input: HookInput): Promise<GateDecision> {
  // The hook input may include `tool_name` (the tool Claude is requesting). Default 'unknown'.
  const tool = input.tool_name ?? 'unknown';
  await fireSlackForHook(input, { type: 'notification', tool }, /* throttle */ true);
  return { allow: true };
}
```

**Add helper `fireSlackForHook` (place near the bottom of cli.ts, before `dispatch`):**

```typescript
/**
 * Compute session context, check config gates, and fire a Slack ping.
 * Always returns success/failure silently — Slack is informational and must
 * never block a session.
 */
async function fireSlackForHook(
  input: HookInput,
  event: SlackEvent,
  throttle: boolean,
): Promise<void> {
  const cwd = input.cwd ?? process.cwd();
  const wt = await getWorktreeRoot(cwd);
  if (wt.kind !== 'inRepo') return;

  // Check project config: is the event opted-in?
  const projectCfgRes = loadProjectConfigFromDisk(wt.path);
  if (projectCfgRes.kind !== 'ok') return;
  const slackCfg = projectCfgRes.config.notifications.slack;
  if (!slackCfg.enabled) return;
  if (!slackCfg.events.includes(event.type)) return;

  // Load global config for the webhook URL + throttle window.
  const home = homedir();
  const globalCfgRes = loadGlobalConfigFromDisk(home);
  const webhookUrl =
    globalCfgRes.kind === 'ok' && globalCfgRes.config.slack
      ? globalCfgRes.config.slack.webhookUrl
      : null;
  const throttleWindow =
    globalCfgRes.kind === 'ok' && globalCfgRes.config.slack
      ? globalCfgRes.config.slack.throttleNotificationSeconds
      : 60;

  // Build session context.
  const branch =
    (await run('git', ['branch', '--show-current'], { cwd: wt.path })).stdout.trim() || 'HEAD';
  const ctx = buildSessionContext({ repoRoot: wt.path, branch, env: process.env });

  const message = formatMessage(event, ctx);

  // Send (throttled or not). Result is intentionally discarded — the failure
  // is logged inside sendSlack; we don't need to surface it to the hook caller.
  await sendSlack({
    webhookUrl,
    message,
    fullSid: ctx.fullSid,
    homeDir: home,
    ...(throttle ? { throttleWindowSeconds: throttleWindow } : {}),
  });
}
```

**Modify `handlePreBash` to fire Slack on pre-push failure.** Find this section at the end of `handlePreBash`:

```typescript
  if (hasPushOrPR && projectConfig !== null) {
    // ... existing code that builds context and calls decidePrePushGate ...
    if (!decision.allow) return decision;
  }

  return { allow: true };
}
```

Change the `if (!decision.allow)` block to:

```typescript
    if (!decision.allow) {
      // Fire Slack on pre-push failure (per spec §8 prePushFail event).
      await fireSlackForHook(
        input,
        { type: 'prePushFail', reason: decision.reason ?? 'unknown' },
        /* throttle */ false,
      );
      return decision;
    }
```

(post-push success ping fires from `/dstack:ship` Step 6, NOT here — see controller decision #6.)

- [ ] **Step 3: Build + smoke**

```bash
npm run build
echo '{"hook_event_name":"Stop","cwd":"/tmp"}' | node hooks/dist/cli.js on-stop
echo "exit: $?"  # expect 0 (no fetch happens because /tmp isn't a git repo)

echo '{"hook_event_name":"Notification","tool_name":"Bash","cwd":"/tmp"}' | node hooks/dist/cli.js on-notification
echo "exit: $?"  # expect 0
```

- [ ] **Step 4: Run all tests**

```bash
npm test
```

Expected: 113 (Plan 1+2 baseline) + 10 (Task 1 new) + 7 (Task 2 new) + 1 (Task 3 small addition) = 131 passing. Existing routing tests for Stop/Notification still pass because they use stubs.

- [ ] **Step 5: Lint + typecheck.**

- [ ] **Step 6: Commit**

```bash
git add src/cli.ts src/cli.test.ts hooks/dist/
git commit -m "feat(cli): wire on-stop + on-notification, fire Slack on pre-push fail"
```

---

## Phase C: Hook Shims + Manifest (Tasks 4–5)

### Task 4: Bash hook shims `hooks/on-stop.sh`, `hooks/on-notification.sh`

**Files:**
- Create: `hooks/on-stop.sh`
- Create: `hooks/on-notification.sh`

Two trivial 3-line shims.

- [ ] **Step 1: Create `hooks/on-stop.sh`**

```bash
#!/usr/bin/env bash
# dstack on-stop hook shim. Forwards stdin to the TS dispatcher.
exec node "$(dirname "$0")/dist/cli.js" on-stop
```

- [ ] **Step 2: Create `hooks/on-notification.sh`**

```bash
#!/usr/bin/env bash
# dstack on-notification hook shim. Forwards stdin to the TS dispatcher.
exec node "$(dirname "$0")/dist/cli.js" on-notification
```

- [ ] **Step 3: Make both executable + smoke test**

```bash
chmod +x hooks/on-stop.sh hooks/on-notification.sh
echo '{"hook_event_name":"Stop","cwd":"/tmp"}' | hooks/on-stop.sh
echo "exit: $?"  # expect 0
echo '{"hook_event_name":"Notification","tool_name":"Bash","cwd":"/tmp"}' | hooks/on-notification.sh
echo "exit: $?"  # expect 0
```

- [ ] **Step 4: shellcheck**

```bash
shellcheck hooks/on-stop.sh hooks/on-notification.sh
```

Expected: no output.

- [ ] **Step 5: Commit**

```bash
git add hooks/on-stop.sh hooks/on-notification.sh
git commit -m "feat(hooks): add on-stop.sh and on-notification.sh shims"
```

---

### Task 5: Update `hooks/hooks.json` to register Stop and Notification matchers

**Files:**
- Modify: `hooks/hooks.json`

- [ ] **Step 1: Replace `hooks/hooks.json` content**

```json
{
  "description": "dstack: entry gate (Edit/Write), pre-commit + pre-push gates (Bash), Slack notifications (Stop, Notification).",
  "hooks": {
    "PreToolUse": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "${CLAUDE_PLUGIN_ROOT}/hooks/pre-edit.sh"
          }
        ],
        "matcher": "Edit|Write|NotebookEdit"
      },
      {
        "hooks": [
          {
            "type": "command",
            "command": "${CLAUDE_PLUGIN_ROOT}/hooks/pre-bash.sh"
          }
        ],
        "matcher": "Bash"
      }
    ],
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "${CLAUDE_PLUGIN_ROOT}/hooks/on-stop.sh"
          }
        ]
      }
    ],
    "Notification": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "${CLAUDE_PLUGIN_ROOT}/hooks/on-notification.sh"
          }
        ]
      }
    ]
  }
}
```

> Note: `Stop` and `Notification` events don't have `matcher` fields — they fire unconditionally on the event type (not specific to a tool). The matcher field is a `PreToolUse` concept.

- [ ] **Step 2: Validate JSON**

```bash
node -e "JSON.parse(require('fs').readFileSync('hooks/hooks.json'))" && echo valid
```

- [ ] **Step 3: Commit**

```bash
git add hooks/hooks.json
git commit -m "plugin: register Stop and Notification hooks in hooks.json"
```

---

## Phase D: Commands + Skill (Tasks 6–7)

### Task 6: `/dstack:ping` command `commands/ping.md`

**Files:**
- Create: `commands/ping.md`

A minimal command that lets Claude post a manual Slack message mid-task.

- [ ] **Step 1: Create the command file**

```markdown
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
```

- [ ] **Step 2: Commit**

```bash
git add commands/ping.md
git commit -m "feat(commands): /dstack:ping"
```

---

### Task 7: `skills/workflow/SKILL.md` — workflow skill

**Files:**
- Create: `skills/workflow/SKILL.md`

A short skill that teaches Claude when to invoke each `/dstack:*` command. Loaded by Claude Code as part of the plugin.

- [ ] **Step 1: Create `skills/workflow/SKILL.md`**

```markdown
---
name: dstack-workflow
description: Use when working on a project that has dstack installed (look for .dstack.yml in the repo root). Codifies the idea→ship lifecycle and tells you which /dstack:* command to invoke at each stage.
---

# dstack workflow

dstack standardizes the "idea → shipped" workflow with three quality gates and Slack-routed cross-session attention. When you are working in a repo that has a `.dstack.yml` at its root, follow this lifecycle.

## The lifecycle

```
/dstack:start-task → /dstack:brainstorm → /dstack:plan → (implement) → /dstack:ship
                                  ↓                              ↓
                            entry gate                    pre-commit + pre-push gates
```

## When to invoke each command

| Trigger | Command | What it does |
|---|---|---|
| Starting a new task ("I want to fix X" / "let's add Y") | `/dstack:start-task "<short description>"` | Creates a worktree at `.worktrees/<slug>`, drops you into a new session, hands off to brainstorm |
| Active task needs a spec | `/dstack:brainstorm` | Wraps superpowers:brainstorming, sets `.dstack/current-spec` pointer (unblocks the entry gate) |
| Spec exists, ready to plan | `/dstack:plan` | Wraps superpowers:writing-plans, sets `.dstack/current-plan` pointer |
| Spec exists somewhere else (or you're refining without re-brainstorming) | `/dstack:set-spec <path>` | Manually points at a spec file |
| Implementation done, ready to merge | `/dstack:ship` | Runs pre-push gate → push → opens PR → clears state → pings Slack |
| Need user attention mid-task | `/dstack:ping <message>` | Posts a Slack message so the user knows to come back |

## What the gates do

- **Entry gate** (Edit/Write blocked unless `.dstack/current-spec` is set): forces you to spec before coding.
- **Pre-commit gate** (`git commit` triggers): runs lint → build → test sequentially. Blocks commit on first failure.
- **Pre-push gate** (`git push` or `gh pr create` triggers): runs `pr-review-toolkit:review-pr` (multi-agent code review), conditional sonarqube/coderabbit (gated by changeset size), and `gtg` PR readiness if a PR exists.

## Bypass mechanisms (for the pre-push gate only)

If you need to push despite the gate, you have three options:
- `DSTACK_SKIP_PRE_PUSH=1 git push` — env var bypass (one-shot).
- Include `[skip-gate]` in the latest commit message.
- Tiny diffs (default <10 lines) auto-bypass.

## When NOT to invoke dstack commands

- The repo doesn't have a `.dstack.yml` (no init done) → use plain git commands.
- The repo has `respect_metaswarm: true` in its `.dstack.yml` → metaswarm owns the workflow; dstack gates are no-ops.
- You're in a `git rebase` (the pre-commit gate auto-bypasses these to let you resolve conflicts).
```

- [ ] **Step 2: Commit**

```bash
git add skills/workflow/SKILL.md
git commit -m "feat(skills): add dstack-workflow skill"
```

---

## Phase E: Retrofit ship + Manual Smoke (Tasks 8–9)

### Task 8: Retrofit `commands/ship.md` Step 6 to fire Slack ping

**Files:**
- Modify: `commands/ship.md`

The post-push success ping fires from `/dstack:ship` (per controller decision #6) because only `/dstack:ship` knows the PR URL after push.

- [ ] **Step 1: Modify Step 6 in `commands/ship.md`**

Replace the existing Step 6 block (currently: "Tell the user: 'Shipped. PR: <url>. State cleared.'") with:

```markdown
## Step 6: Slack ping + confirm

Fire a Slack ping with the PR URL (or "no PR yet" if PR creation was skipped):

```bash
# Reuse the on-notification dispatcher with a postPushSuccess-shaped payload.
# The format.ts module knows how to render it as "Pushed. PR: <url>".
node ${CLAUDE_PLUGIN_ROOT}/hooks/dist/cli.js ship-notify <<EOF
{"hook_event_name":"PostShip","prUrl":"<url-from-step-4-or-empty-string>","cwd":"$(pwd)"}
EOF
```

> NOTE: Plan 3 ships a stub for the `ship-notify` cli subcommand. If the dispatcher doesn't recognize it, the command exits cleanly and the script continues. The cleaner future version will add a `cli.ts ship-notify` subcommand that constructs a `postPushSuccess` event and routes through `fireSlackForHook` directly.

> **Implementer note:** for THIS plan, since the cli doesn't yet have a `ship-notify` subcommand, you have two options:
> (a) Skip the Slack ping for now in `commands/ship.md` (note as Plan-4 follow-up): just tell the user "Shipped. PR: <url>. State cleared." (the original behavior).
> (b) Add a small `ship-notify` branch to cli.ts that takes the prUrl from stdin payload and calls `fireSlackForHook(input, {type:'postPushSuccess', prUrl}, false)`.
>
> Pick (a) for Plan 3. (b) is a small additional task that's natural to do in Plan 4 alongside the metarelay command additions, where we'll be touching cli.ts again.

So for Plan 3, replace Step 6 in `commands/ship.md` with this simpler content:

```markdown
## Step 6: Confirm (Slack ping deferred to Plan 4)

Tell the user: "Shipped. PR: <url>. State cleared. (TODO Plan 4: post Slack ping with PR URL.)"
```

Yes, this leaves a TODO in the user-facing output. That's intentional and gives a visible reminder that the bonus path is incomplete.
```

- [ ] **Step 2: Commit**

```bash
git add commands/ship.md
git commit -m "docs(commands): note Slack ping deferred to Plan 4 in ship Step 6"
```

> **Important note on this task's content:** The plan above includes some "implementer's choice" prose. To make it actionable, the implementer should: **read the existing `commands/ship.md` Step 6**, **replace it with the "Slack ping deferred to Plan 4" version above**, and commit. No `cli.ts` changes are needed in this task. The actual postPushSuccess Slack wiring lands in Plan 4 alongside the metarelay/cli.ts touches.

---

### Task 9: End-to-end smoke test (manual — user runs)

**Files:** none

- [ ] **Step 1: Build, commit dist, reinstall**

```bash
cd /Users/dominicoconnor/projects/dstack
npm run build
git add hooks/dist
git commit -m "build: refresh hooks/dist for Plan 3" || echo "nothing to commit"
```

In Claude Code: `/plugin marketplace remove dominicoconnor && /plugin marketplace add /Users/dominicoconnor/projects/dstack && /plugin install dstack`. Restart Claude Code.

- [ ] **Step 2: Configure Slack webhook**

Edit `~/.dstack/config.json`:

```json
{
  "slack": {
    "webhookUrl": "https://hooks.slack.com/services/YOUR/WEBHOOK/URL",
    "throttleNotificationSeconds": 60
  }
}
```

(Get a webhook URL from your Slack workspace's "Incoming Webhooks" app.)

- [ ] **Step 3: Test Stop event**

In Claude Code in any dstack-init'd repo, ask Claude to do something trivial ("what's the date?"). When it finishes its turn, the Stop hook fires.

Expected: a Slack message arrives within ~1 second: `[<repo>/<branch>/s<sid>] Idle. Awaiting input.`

- [ ] **Step 4: Test Notification event (and throttle)**

Ask Claude to do something that requires permission (e.g., "delete /tmp/some-test-file"). When the permission prompt appears, the Notification hook fires.

Expected: Slack ping `[<repo>/<branch>/s<sid>] Permission needed: Bash`.

Try a second permission within 60 seconds — should NOT produce another ping (throttled).

- [ ] **Step 5: Test pre-push failure ping**

In a test repo with a deliberately failing lint script and a >10-line change, ask Claude to commit and push. The pre-push gate blocks.

Expected: Slack ping `[<repo>/<branch>/s<sid>] Push blocked: <reason>`.

- [ ] **Step 6: Test `/dstack:ping`**

In Claude Code: `/dstack:ping I need help with the auth bug`.

Expected: Slack message `[<repo>/<branch>/s<sid>] Permission needed: PING:I need help with the auth bug` (the prefix is awkward — see follow-ups; a cleaner ping path will land in Plan 4 with cli.ts updates).

- [ ] **Step 7: Verify failure logging**

Set `webhookUrl` to an invalid URL (e.g., `https://hooks.slack.com/services/INVALID`). Trigger any event. Confirm:
- Session continues (allow returned, no block).
- `~/.dstack/logs/slack.log` contains a new line with the timestamp + error.

Restore the real webhookUrl after testing.

- [ ] **Step 8: Tag the milestone**

```bash
cd /Users/dominicoconnor/projects/dstack
git tag -a v0.3.0-slack -m "Plan 3 complete: Slack notifications (outbound only; bidirectional reply in Plan 4)"
```

---

## Self-Review

**Spec coverage:**
- §8 events (b1, b2, b4, b5, b7) — Notification (Task 3 handleNotification + 6 ping); Stop (Task 3 handleStop); pre-push fail (Task 3 retrofit); post-push success (Task 8 — deferred to Plan 4 with note); ping (Task 6).
- §8 throttle — Task 2 adapter + Task 3 handler wiring.
- §8 failure mode (must not block) — Task 2's never-throws contract + Task 3's discarded sendSlack result.
- §8 session ID format — Task 1's buildSessionContext + formatPrefix.
- §3 repo layout — `notify/format.ts`, `adapters/slack.ts`, `hooks/on-stop.sh`, `hooks/on-notification.sh`, `commands/ping.md`, `skills/workflow/SKILL.md`.

**Placeholder scan:** None found. The Plan 3 deferral of postPushSuccess (Task 8) is documented as a known gap, not a placeholder.

**Type consistency:** `SessionContext` and `SlackEvent` defined in `notify/format.ts` and consumed by `cli.ts`'s `fireSlackForHook`. `SendSlackInput` / `SendSlackResult` in `adapters/slack.ts` — `cli.ts` calls `sendSlack` and ignores the result. `GateDecision` from `gates/entry.ts` — handlers return `{ allow: true }` always (Slack is informational).

---

## Follow-Ups Carried From Plans 1+2 (still open)

| # | Issue | Status |
|---|---|---|
| 1 | `pr-review` regex fragility | Still open — Plan 4 candidate fix |
| 2 | `cli.ts runCommand` naive split breaks on quoted args | Still open |
| 3 | `commands/ship.md` Step 4 PR URL not captured | Still open (touched in Task 8 Step 6 but not fixed) |
| 4 | Bash matcher false negative on `git -c x=y push` | Still open |
| 5 | Coverage thresholds advertised but not enforced | Still open |
| 6 | `commands/init.md` references nonexistent `init-cli.js` | Still open |
| 7 | Stale `.gitkeep` files | Still open |

---

## Plan 3 → Plan 4 handoff

Plan 4 covers:
- adapters: `metarelay.ts` (detection of daemon/config, status query)
- commands: `/dstack:metarelay {status|install|add-handlers|enable|disable}`
- templates: `metarelay-handlers.yml` (the dstack-flavored handler defaults)
- cli.ts: add `ship-notify` subcommand (closes Plan 3 follow-up #3 — postPushSuccess Slack ping wiring)
- Bidirectional Slack reply: relay receives Slack interactivity → calls Claude Code's `RemoteTrigger` → routes back into the right session by `fullSid`
- Update `/dstack:init` to call `/dstack:metarelay add-handlers` when metarelay detected

Plan 4 also rolls in the still-open follow-ups from Plans 1+2 (pr-review regex, runCommand quoting, `init-cli.js`, gitkeep cleanup) — all small, all natural to do in the same touch.

---

## Execution Handoff

**Plan complete and saved to `docs/superpowers/plans/2026-05-06-dstack-plugin-slack-notifications.md`. Two execution options:**

**1. Subagent-Driven (recommended)** — Same pattern as Plans 1+2.

**2. Inline Execution** — Batch with checkpoints.

**Which approach?**

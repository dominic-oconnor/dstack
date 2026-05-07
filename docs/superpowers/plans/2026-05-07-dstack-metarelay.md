# dstack Plugin — Plan 4b Metarelay Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make metarelay's presence visible to dstack — adapter, slash command, handler templates, init/CLAUDE.md docs — and close two Plan 3 follow-ups (postPushSuccess Slack ping via `ship-notify`, Stop hook transcript "Last: \<truncated>"). Bidirectional Slack reply via `RemoteTrigger` is deferred to Plan 4c.

**Architecture:** Continues the layered pattern. New adapter `src/adapters/metarelay.ts` does filesystem-only detection (parses `~/.metarelay/config.yaml`, no daemon probe in v1). Three new `cli.ts` subcommands (`metarelay-status`, `metarelay-handlers`, `metarelay-toggle`) each do one job. New transcript helper `src/notify/transcript.ts` tail-parses Claude Code's transcript JSONL with graceful fallback. `cli.ts ship-notify` is a fourth new subcommand that fires the postPushSuccess Slack ping and composes the metarelay nudge for unconfigured users. The plugin continues to work standalone — every metarelay touch-point degrades gracefully when metarelay isn't installed.

**Tech Stack:** Same as Plans 1-4a (TypeScript ESM, vitest, zod, Node ≥20, native fetch). No new dependencies.

**Source spec:** `docs/superpowers/specs/2026-05-07-dstack-metarelay-design.md` (commit `7eb40b9`).
**Plan 4a baseline:** tag `v0.4.0-cleanup`.

---

## Controller decisions

These resolve cross-task ambiguities surfaced during plan-writing:

1. **Metarelay schema fields modeled by the adapter:** `name`, `event`, `action` (string, with `'slack' | 'claude_p' | 'unknown'` discrimination). All other fields land in `raw: Record<string, unknown>` for pass-through display.

2. **Compose decision return type uses `details?: string`:** when `compose: false; reason: 'invalid-config'`, `details` carries the YAML parse error message. Other reasons leave `details` unset.

3. **`metarelay-toggle` writes `.dstack.yml` via the YAML library's roundtrip support.** Config files commonly have comments. The `yaml` library's `parseDocument()` API preserves them. If we use `parse()` (lossy), we'd strip comments — unacceptable for a user-facing config.

4. **Slack throttle file gains `metarelayNudgeShown: boolean`:** the existing throttle JSON at `~/.dstack/throttle/<fullSid>.json` (Plan 3) currently has `lastNotificationAt: <iso>`. We add the field; existing files without it default to `false` (nudge fires).

5. **Nudge composition lives in `src/notify/format.ts`, not `cli.ts`:** `formatMessage` for `postPushSuccess` accepts an optional `nudge: string | null` field that, when set, becomes a second-line append. Keeps formatting logic in one module.

6. **Stop transcript reads tail bytes only:** files >1MB get only the last 1MB read. Most transcripts are small but a long session could legitimately exceed that. We accept the rare case of a 1MB+ file with the assistant message above the cutoff producing `null` (graceful fallback to "Awaiting input.").

7. **`HookInput.transcript_path` is plumbed through `fireSlackForHook`:** the existing helper takes `(input, event, throttle)`. We thread `transcript_path` through by reading it inside `handleStop` BEFORE the `fireSlackForHook` call and embedding the `lastText` in the `event` argument.

8. **CLAUDE.md additions go AFTER the existing content:** the current root CLAUDE.md is project-instructional ("how to work on dstack"). The "Composition with metarelay" section is feature documentation — distinct concern. Append, don't merge.

---

## Out of scope for THIS plan

- Bidirectional Slack reply via `RemoteTrigger` (Plan 4c)
- Daemon liveness probing for metarelay (Plan 4c+ when the contract is known)
- Interactive `pip install metarelay` from dstack (deferred indefinitely)
- Slack Block Kit / rich formatting (mrkdwn forever for now)
- Per-handler enable/disable from dstack — that's metarelay's concern

---

## File Structure (this plan creates or modifies)

```
dstack/
├── src/
│   ├── adapters/
│   │   ├── metarelay.ts            [Task 1] CREATE — detection + compose decision
│   │   └── metarelay.test.ts       [Task 1] CREATE
│   ├── config/
│   │   ├── project.ts              [Task 2] MODIFY — add metarelay block
│   │   └── project.test.ts         [Task 2] MODIFY
│   ├── cli.ts                      [Tasks 3, 6, 7, 11] MODIFY — 4 subcommands + Stop integration + dead field cleanup
│   ├── cli.test.ts                 [Tasks 3, 6, 7] MODIFY
│   ├── notify/
│   │   ├── format.ts               [Task 6] MODIFY — Stop event lastText + nudge field
│   │   ├── format.test.ts          [Task 6] MODIFY
│   │   ├── transcript.ts           [Task 5] CREATE — JSONL tail parser
│   │   └── transcript.test.ts      [Task 5] CREATE
│   ├── init/
│   │   ├── infer.ts                [Task 9] MODIFY — DetectionReport gains metarelay field
│   │   └── infer.test.ts           [Task 9] MODIFY
│   └── (existing files untouched)
├── commands/
│   ├── metarelay.md                [Task 4] CREATE — slash command with subcommands
│   ├── ship.md                     [Task 8] MODIFY — Step 6 wires ship-notify
│   └── init.md                     [Task 9] MODIFY — display metarelay line
├── templates/
│   └── metarelay-handlers.yml      [Task 4] CREATE — dstack-flavored handler defaults
├── docs/
│   └── KNOWN-FOLLOWUPS.md          [Task 11] MODIFY — remove HookInput.tool_name entry
├── CLAUDE.md                       [Task 10] MODIFY — add "Composition with metarelay" section
└── .dstack.yml                     [Task 2] MODIFY — add metarelay.compose: auto block
```

---

## Phase A: Metarelay Foundation (Tasks 1–2)

### Task 1: `src/adapters/metarelay.ts` — detection + compose decision

**Files:**
- Create: `src/adapters/metarelay.ts`
- Create: `src/adapters/metarelay.test.ts`

- [ ] **Step 1: Write failing tests for `detectMetarelay`**

Create `src/adapters/metarelay.test.ts`:

```ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { detectMetarelay, decideMetarelayCompose } from './metarelay.js';

describe('detectMetarelay', () => {
  let homeDir: string;

  beforeEach(() => {
    homeDir = realpathSync(mkdtempSync(join(tmpdir(), 'dstack-metarelay-')));
  });

  afterEach(() => {
    rmSync(homeDir, { recursive: true, force: true });
  });

  it('returns not-configured when ~/.metarelay/config.yaml is missing', () => {
    const result = detectMetarelay(homeDir);
    expect(result.kind).toBe('not-configured');
  });

  it('returns configured with parsed handlers when valid', () => {
    mkdirSync(join(homeDir, '.metarelay'));
    writeFileSync(
      join(homeDir, '.metarelay', 'config.yaml'),
      `handlers:
  - name: pr-review-ping
    event: pull_request.review.submitted
    action: slack
    message: foo
  - name: comment-claude
    event: issue_comment.created
    action: claude_p
    extra_field: should-pass-through
`,
    );
    const result = detectMetarelay(homeDir);
    expect(result.kind).toBe('configured');
    if (result.kind !== 'configured') return;
    expect(result.handlers).toHaveLength(2);
    expect(result.handlers[0]).toMatchObject({
      name: 'pr-review-ping',
      event: 'pull_request.review.submitted',
      action: 'slack',
    });
    expect(result.handlers[1]).toMatchObject({
      name: 'comment-claude',
      action: 'claude_p',
    });
    expect(result.handlers[1]?.raw).toHaveProperty('extra_field', 'should-pass-through');
  });

  it('returns invalid when YAML is malformed', () => {
    mkdirSync(join(homeDir, '.metarelay'));
    writeFileSync(join(homeDir, '.metarelay', 'config.yaml'), 'handlers:\n  - this is: : not: valid');
    const result = detectMetarelay(homeDir);
    expect(result.kind).toBe('invalid');
    if (result.kind !== 'invalid') return;
    expect(result.error.length).toBeGreaterThan(0);
  });

  it('returns configured with empty handlers when handlers array is empty', () => {
    mkdirSync(join(homeDir, '.metarelay'));
    writeFileSync(join(homeDir, '.metarelay', 'config.yaml'), 'handlers: []\n');
    const result = detectMetarelay(homeDir);
    expect(result.kind).toBe('configured');
    if (result.kind !== 'configured') return;
    expect(result.handlers).toEqual([]);
  });

  it('marks unknown actions as "unknown"', () => {
    mkdirSync(join(homeDir, '.metarelay'));
    writeFileSync(
      join(homeDir, '.metarelay', 'config.yaml'),
      `handlers:
  - name: weird
    event: some.event
    action: webhook_something_we_dont_model
`,
    );
    const result = detectMetarelay(homeDir);
    expect(result.kind).toBe('configured');
    if (result.kind !== 'configured') return;
    expect(result.handlers[0]?.action).toBe('unknown');
  });
});

describe('decideMetarelayCompose', () => {
  const handlers = [
    { name: 'h1', event: 'e1', action: 'slack' as const, raw: {} },
  ];

  it('forces never regardless of detection', () => {
    expect(
      decideMetarelayCompose({ kind: 'configured', configPath: '/x', handlers }, 'never'),
    ).toEqual({ compose: false, reason: 'forced-never' });
    expect(
      decideMetarelayCompose({ kind: 'not-configured' }, 'never'),
    ).toEqual({ compose: false, reason: 'forced-never' });
    expect(
      decideMetarelayCompose({ kind: 'invalid', configPath: '/x', error: 'bad' }, 'never'),
    ).toEqual({ compose: false, reason: 'forced-never' });
  });

  it('forces always regardless of detection', () => {
    const r = decideMetarelayCompose({ kind: 'not-configured' }, 'always');
    expect(r.compose).toBe(true);
    if (!r.compose) return;
    expect(r.reason).toBe('forced-always');
  });

  it('auto + configured -> compose true with handlers', () => {
    const r = decideMetarelayCompose(
      { kind: 'configured', configPath: '/x', handlers },
      'auto',
    );
    expect(r.compose).toBe(true);
    if (!r.compose) return;
    expect(r.reason).toBe('auto-detected');
    expect(r.configPath).toBe('/x');
    expect(r.handlers).toEqual(handlers);
  });

  it('auto + not-configured -> compose false', () => {
    expect(decideMetarelayCompose({ kind: 'not-configured' }, 'auto')).toEqual({
      compose: false,
      reason: 'not-configured',
    });
  });

  it('auto + invalid -> compose false with details', () => {
    const r = decideMetarelayCompose(
      { kind: 'invalid', configPath: '/x', error: 'parse failed' },
      'auto',
    );
    expect(r.compose).toBe(false);
    if (r.compose) return;
    expect(r.reason).toBe('invalid-config');
    expect(r.details).toBe('parse failed');
  });
});
```

- [ ] **Step 2: Run tests, verify they fail**

Run: `npx vitest run src/adapters/metarelay.test.ts`
Expected: tests fail because `metarelay.ts` doesn't exist.

- [ ] **Step 3: Create `src/adapters/metarelay.ts`**

```ts
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';

export interface MetarelayHandler {
  name: string;
  event: string;
  action: 'slack' | 'claude_p' | 'unknown';
  raw: Record<string, unknown>;
}

export type MetarelayDetection =
  | { kind: 'configured'; configPath: string; handlers: MetarelayHandler[] }
  | { kind: 'not-configured' }
  | { kind: 'invalid'; configPath: string; error: string };

export type ComposeDecision =
  | { compose: true; reason: 'auto-detected' | 'forced-always'; configPath?: string; handlers?: MetarelayHandler[] }
  | { compose: false; reason: 'not-configured' | 'forced-never' | 'invalid-config'; details?: string };

const KNOWN_ACTIONS = new Set(['slack', 'claude_p']);

function classifyAction(action: unknown): MetarelayHandler['action'] {
  return typeof action === 'string' && KNOWN_ACTIONS.has(action)
    ? (action as 'slack' | 'claude_p')
    : 'unknown';
}

function parseHandler(raw: unknown): MetarelayHandler | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name : null;
  const event = typeof obj.event === 'string' ? obj.event : null;
  if (!name || !event) return null;
  return {
    name,
    event,
    action: classifyAction(obj.action),
    raw: obj,
  };
}

export function detectMetarelay(homeDir: string): MetarelayDetection {
  const configPath = join(homeDir, '.metarelay', 'config.yaml');
  if (!existsSync(configPath)) {
    return { kind: 'not-configured' };
  }
  let parsed: unknown;
  try {
    const text = readFileSync(configPath, 'utf8');
    parsed = parseYaml(text);
  } catch (err) {
    return {
      kind: 'invalid',
      configPath,
      error: err instanceof Error ? err.message : String(err),
    };
  }
  if (parsed === null || typeof parsed !== 'object') {
    return { kind: 'configured', configPath, handlers: [] };
  }
  const root = parsed as Record<string, unknown>;
  const rawHandlers = Array.isArray(root.handlers) ? root.handlers : [];
  const handlers = rawHandlers
    .map(parseHandler)
    .filter((h): h is MetarelayHandler => h !== null);
  return { kind: 'configured', configPath, handlers };
}

export function decideMetarelayCompose(
  detection: MetarelayDetection,
  projectFlag: 'auto' | 'always' | 'never',
): ComposeDecision {
  if (projectFlag === 'never') {
    return { compose: false, reason: 'forced-never' };
  }
  if (projectFlag === 'always') {
    return { compose: true, reason: 'forced-always' };
  }
  // auto
  if (detection.kind === 'configured') {
    return {
      compose: true,
      reason: 'auto-detected',
      configPath: detection.configPath,
      handlers: detection.handlers,
    };
  }
  if (detection.kind === 'not-configured') {
    return { compose: false, reason: 'not-configured' };
  }
  // invalid
  return { compose: false, reason: 'invalid-config', details: detection.error };
}
```

- [ ] **Step 4: Run tests, verify pass**

Run: `npx vitest run src/adapters/metarelay.test.ts`
Expected: all 10 tests pass (5 detection + 5 compose).

- [ ] **Step 5: Run typecheck and full suite**

Run: `npm run typecheck` (0 errors)
Run: `npm test` (existing 153 + 10 new = 163 passing)

- [ ] **Step 6: Build**

Run: `npm run build`

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat(adapter): metarelay detection + compose decision"
```

- [ ] **Step 8: Spec compliance review** — subagent verifies §3.1 (`MetarelayHandler`, `MetarelayDetection`, `detectMetarelay`), §3.2 (`ComposeDecision`, `decideMetarelayCompose` 9-case truth table), §3.3 (test cases). No daemon probe. No file mutation.

- [ ] **Step 9: Code quality review** — subagent verifies single-responsibility module, naming, test cleanup of tmpdirs, no leaked subprocess calls.

---

### Task 2: `metarelay.compose` config schema

**Files:**
- Modify: `src/config/project.ts` (add metarelay block to schema)
- Modify: `src/config/project.test.ts`
- Modify: `.dstack.yml` (add explicit `metarelay: { compose: auto }`)

- [ ] **Step 1: Write failing schema tests**

In `src/config/project.test.ts`, add a new describe block:

```ts
describe('metarelay schema', () => {
  it('accepts auto/always/never values', () => {
    for (const value of ['auto', 'always', 'never'] as const) {
      const yaml = buildYaml(`  preCommit:
    enabled: true
  prePush:
    enabled: false
metarelay:
  compose: ${value}`);
      const result = parseProjectConfig(yaml);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.config.metarelay.compose).toBe(value);
    }
  });

  it('rejects unknown compose values', () => {
    const yaml = buildYaml(`  preCommit:
    enabled: true
  prePush:
    enabled: false
metarelay:
  compose: maybe`);
    const result = parseProjectConfig(yaml);
    expect(result.ok).toBe(false);
  });

  it('defaults to auto when metarelay block omitted', () => {
    const yaml = buildYaml(`  preCommit:
    enabled: true
  prePush:
    enabled: false`);
    const result = parseProjectConfig(yaml);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.metarelay.compose).toBe('auto');
  });

  it('defaults to auto when metarelay block is empty', () => {
    const yaml = buildYaml(`  preCommit:
    enabled: true
  prePush:
    enabled: false
metarelay: {}`);
    const result = parseProjectConfig(yaml);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.metarelay.compose).toBe('auto');
  });
});
```

- [ ] **Step 2: Run, verify failure**

Run: `npx vitest run src/config/project.test.ts`
Expected: 4 new tests fail (schema doesn't have `metarelay` field).

- [ ] **Step 3: Update `src/config/project.ts` schema**

Add the metarelay block. Find the `ProjectConfigSchema` definition (around line 13). After the `notifications` block, add:

```ts
metarelay: z
  .object({
    compose: z.enum(['auto', 'always', 'never']).default('auto'),
  })
  .default({ compose: 'auto' }),
```

The full top-level shape becomes (showing context):

```ts
export const ProjectConfigSchema = z
  .object({
    version: z.literal(1),
    respect_metaswarm: z.boolean().default(false),
    git: z.object({ baseBranch: z.string().min(1) }),
    gates: z.object({
      // ... unchanged
    }),
    notifications: z.object({
      slack: z.object({
        enabled: z.boolean(),
        events: z.array(SlackEventSchema).default([]),
      }),
    }),
    metarelay: z
      .object({
        compose: z.enum(['auto', 'always', 'never']).default('auto'),
      })
      .default({ compose: 'auto' }),
  })
  .strict();
```

- [ ] **Step 4: Run, verify pass**

Run: `npx vitest run src/config/project.test.ts`
Expected: all 4 new tests pass.

- [ ] **Step 5: Migrate this repo's `.dstack.yml`**

Add to `.dstack.yml` (after the `notifications:` block):

```yaml
metarelay:
  compose: auto
```

- [ ] **Step 6: Run full test suite + typecheck**

Run: `npm test` (163 + 4 = 167 passing)
Run: `npm run typecheck` (0 errors)

- [ ] **Step 7: Build**

Run: `npm run build`

- [ ] **Step 8: Commit**

```bash
git add -A
git commit -m "feat(config): add metarelay.compose schema field"
```

- [ ] **Step 9: Spec compliance review** — subagent verifies §4 of spec: `compose` is `'auto' | 'always' | 'never'` enum with `auto` default; schema rejects other values; this repo's `.dstack.yml` migrated.

- [ ] **Step 10: Code quality review** — subagent verifies the schema additions are minimal, the default propagates correctly, and no unrelated schema changes snuck in.

---

## Phase B: Metarelay CLI Surface (Tasks 3–4)

### Task 3: `cli.ts` subcommands — status, handlers, toggle

**Files:**
- Modify: `src/cli.ts` (add 3 new subcommand handlers + dispatcher branches)
- Modify: `src/cli.test.ts`

- [ ] **Step 1: Write failing tests for `metarelay-status`**

Add a `describe('metarelay-status subcommand', …)` block to `src/cli.test.ts`:

```ts
describe('metarelay-status subcommand', () => {
  let homeDir: string;
  let repoDir: string;

  beforeEach(() => {
    homeDir = realpathSync(mkdtempSync(join(tmpdir(), 'dstack-mrs-h-')));
    repoDir = realpathSync(mkdtempSync(join(tmpdir(), 'dstack-mrs-r-')));
    mkdirSync(join(repoDir, '.git'));
    writeFileSync(
      join(repoDir, '.dstack.yml'),
      `version: 1
git: { baseBranch: main }
gates:
  entry: { enabled: true }
  preCommit: { enabled: true }
  prePush: { enabled: false }
notifications:
  slack: { enabled: false, events: [] }
metarelay: { compose: auto }
`,
    );
  });

  afterEach(() => {
    rmSync(homeDir, { recursive: true, force: true });
    rmSync(repoDir, { recursive: true, force: true });
  });

  it('reports not configured when ~/.metarelay/config.yaml is missing', async () => {
    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const exit = await runMetarelayStatus({ homeDir, cwd: repoDir });
    expect(exit).toBe(0);
    const out = stdoutSpy.mock.calls.map((c) => String(c[0])).join('');
    expect(out).toContain('not configured');
    expect(out).toContain('/dstack:metarelay install');
    stdoutSpy.mockRestore();
  });

  it('reports configured with handler list', async () => {
    mkdirSync(join(homeDir, '.metarelay'));
    writeFileSync(
      join(homeDir, '.metarelay', 'config.yaml'),
      `handlers:
  - name: pr-ping
    event: pull_request.review.submitted
    action: slack
`,
    );
    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const exit = await runMetarelayStatus({ homeDir, cwd: repoDir });
    expect(exit).toBe(0);
    const out = stdoutSpy.mock.calls.map((c) => String(c[0])).join('');
    expect(out).toContain('configured');
    expect(out).toContain('pr-ping');
    expect(out).toContain('liveness not verified');
    stdoutSpy.mockRestore();
  });

  it('reports invalid when YAML malformed', async () => {
    mkdirSync(join(homeDir, '.metarelay'));
    writeFileSync(join(homeDir, '.metarelay', 'config.yaml'), ': : :');
    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const exit = await runMetarelayStatus({ homeDir, cwd: repoDir });
    expect(exit).toBe(0);
    const out = stdoutSpy.mock.calls.map((c) => String(c[0])).join('');
    expect(out).toContain('invalid config');
    stdoutSpy.mockRestore();
  });

  it('reports forced-never when compose: never', async () => {
    writeFileSync(
      join(repoDir, '.dstack.yml'),
      `version: 1
git: { baseBranch: main }
gates:
  entry: { enabled: true }
  preCommit: { enabled: true }
  prePush: { enabled: false }
notifications:
  slack: { enabled: false, events: [] }
metarelay: { compose: never }
`,
    );
    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const exit = await runMetarelayStatus({ homeDir, cwd: repoDir });
    expect(exit).toBe(0);
    const out = stdoutSpy.mock.calls.map((c) => String(c[0])).join('');
    expect(out).toContain('disabled by .dstack.yml');
    stdoutSpy.mockRestore();
  });
});
```

(Imports for `mkdtempSync`, `mkdirSync`, `writeFileSync`, `rmSync`, `realpathSync`, `tmpdir`, `join` need to exist at the top of `cli.test.ts`. Add them if not present.)

- [ ] **Step 2: Run, verify failure**

Run: `npx vitest run src/cli.test.ts -t metarelay-status`
Expected: 4 tests fail (no `runMetarelayStatus` export).

- [ ] **Step 3: Implement `runMetarelayStatus` in `src/cli.ts`**

Add near the other subcommand handlers (e.g., near `runPingSubcommand`):

```ts
import { detectMetarelay, decideMetarelayCompose } from './adapters/metarelay.js';

export interface MetarelayStatusInputs {
  homeDir: string;
  cwd: string;
}

export async function runMetarelayStatus(inputs: MetarelayStatusInputs): Promise<number> {
  const wt = await getWorktreeRoot(inputs.cwd);
  if (wt.kind !== 'inRepo') {
    process.stderr.write('dstack metarelay-status: not in a git repo\n');
    return 1;
  }
  const projectCfgRes = loadProjectConfigFromDisk(wt.path);
  const compose =
    projectCfgRes.kind === 'ok' ? projectCfgRes.config.metarelay.compose : 'auto';
  const detection = detectMetarelay(inputs.homeDir);
  const decision = decideMetarelayCompose(detection, compose);

  const lines: string[] = [];
  if (decision.compose) {
    if (decision.reason === 'auto-detected') {
      lines.push('metarelay: configured');
      lines.push(`  Config:    ${decision.configPath ?? ''}`);
      lines.push(`  Compose:   ${compose}`);
      const handlers = decision.handlers ?? [];
      lines.push(`  Handlers:  ${handlers.length} found`);
      for (const h of handlers) {
        lines.push(`    - ${h.name} (event: ${h.event}, action: ${h.action})`);
      }
      lines.push('');
      lines.push('  Note: liveness not verified. Run `metarelay status` to confirm the daemon is running.');
    } else {
      // forced-always
      lines.push('metarelay: forced (compose: always in .dstack.yml)');
      lines.push('  No config detected. dstack will compose as if metarelay were available.');
    }
  } else {
    if (decision.reason === 'forced-never') {
      lines.push('metarelay: disabled by .dstack.yml (metarelay.compose: never)');
      lines.push('');
      lines.push('  Run /dstack:metarelay enable to override.');
    } else if (decision.reason === 'not-configured') {
      lines.push('metarelay: not configured');
      lines.push('');
      lines.push('  Run /dstack:metarelay install for setup instructions.');
    } else {
      // invalid-config
      lines.push(`metarelay: invalid config`);
      lines.push(`  Error: ${decision.details ?? 'unknown'}`);
      lines.push('  Run /dstack:metarelay install to start fresh.');
    }
  }
  process.stdout.write(lines.join('\n') + '\n');
  return 0;
}
```

- [ ] **Step 4: Wire into the dispatcher**

Find the `main()` function with the `subcommand` switch (currently handles `'ping'`). Add a `case` BEFORE the hook routing:

```ts
if (subcommand === 'metarelay-status') {
  const exit = await runMetarelayStatus({ homeDir: homedir(), cwd: process.cwd() });
  process.exit(exit);
}
```

Place it right after the `'ping'` branch, before hook routing.

- [ ] **Step 5: Run tests, verify pass**

Run: `npx vitest run src/cli.test.ts -t metarelay-status`
Expected: 4 tests pass.

- [ ] **Step 6: Write failing tests for `metarelay-handlers`**

Add to `src/cli.test.ts`:

```ts
describe('metarelay-handlers subcommand', () => {
  it('writes contents of templates/metarelay-handlers.yml to stdout', async () => {
    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const exit = await runMetarelayHandlers();
    expect(exit).toBe(0);
    const out = stdoutSpy.mock.calls.map((c) => String(c[0])).join('');
    expect(out).toContain('dstack-pr-review-ping');
    expect(out).toContain('event:');
    expect(out).toContain('action: slack');
    stdoutSpy.mockRestore();
  });
});
```

- [ ] **Step 7: Run, verify failure**

Run: `npx vitest run src/cli.test.ts -t metarelay-handlers`
Expected: tests fail (`runMetarelayHandlers` doesn't exist; templates file doesn't exist).

- [ ] **Step 8: Create `templates/metarelay-handlers.yml`**

```yaml
# dstack handlers for metarelay
# Drop this under the `handlers:` key in ~/.metarelay/config.yaml.
# Customize event filters and Slack channels to match your setup.

- name: dstack-pr-review-ping
  event: pull_request.review.submitted
  action: slack
  message: "[{{repo.name}}/{{pr.head_ref}}] PR review by {{review.user.login}}: {{pr.html_url}}"

- name: dstack-pr-comment-ping
  event: issue_comment.created
  action: slack
  message: "[{{repo.name}}/{{issue.number}}] {{comment.user.login}} commented: {{comment.body | truncate(80) }}"

- name: dstack-ci-failure-ping
  event: workflow_run.completed
  filter: "{{workflow_run.conclusion}} == 'failure'"
  action: slack
  message: "[{{repo.name}}] CI failed on {{workflow_run.head_branch}}: {{workflow_run.html_url}}"
```

- [ ] **Step 9: Implement `runMetarelayHandlers` in `src/cli.ts`**

```ts
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

export async function runMetarelayHandlers(): Promise<number> {
  // Resolve templates/metarelay-handlers.yml relative to this CLI's location.
  // Built artifact lives at hooks/dist/cli.js → ../../templates/metarelay-handlers.yml.
  // Source lives at src/cli.ts → ../templates/metarelay-handlers.yml.
  // Try both — the first that exists wins.
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, '..', '..', 'templates', 'metarelay-handlers.yml'),
    join(here, '..', 'templates', 'metarelay-handlers.yml'),
  ];
  for (const p of candidates) {
    if (existsSync(p)) {
      const text = readFileSync(p, 'utf8');
      process.stdout.write(text);
      return 0;
    }
  }
  process.stderr.write('dstack metarelay-handlers: template file not found\n');
  return 1;
}
```

(Imports `existsSync`, `readFileSync` from `node:fs` need to be present at top of `cli.ts`. Verify and add if needed.)

- [ ] **Step 10: Wire into dispatcher**

```ts
if (subcommand === 'metarelay-handlers') {
  const exit = await runMetarelayHandlers();
  process.exit(exit);
}
```

- [ ] **Step 11: Run, verify pass**

Run: `npx vitest run src/cli.test.ts -t metarelay-handlers`
Expected: pass.

- [ ] **Step 12: Write failing tests for `metarelay-toggle`**

Add to `src/cli.test.ts`:

```ts
describe('metarelay-toggle subcommand', () => {
  let repoDir: string;

  beforeEach(() => {
    repoDir = realpathSync(mkdtempSync(join(tmpdir(), 'dstack-mrt-')));
    mkdirSync(join(repoDir, '.git'));
    writeFileSync(
      join(repoDir, '.dstack.yml'),
      `version: 1
git:
  baseBranch: main
gates:
  entry: { enabled: true }
  preCommit: { enabled: true }
  prePush: { enabled: false }
notifications:
  slack:
    enabled: false
    events: []
metarelay:
  compose: auto
`,
    );
  });

  afterEach(() => {
    rmSync(repoDir, { recursive: true, force: true });
  });

  it('enable sets metarelay.compose: always', async () => {
    const exit = await runMetarelayToggle({ action: 'enable', cwd: repoDir });
    expect(exit).toBe(0);
    const text = readFileSync(join(repoDir, '.dstack.yml'), 'utf8');
    expect(text).toMatch(/compose:\s*always/);
  });

  it('disable sets metarelay.compose: never', async () => {
    const exit = await runMetarelayToggle({ action: 'disable', cwd: repoDir });
    expect(exit).toBe(0);
    const text = readFileSync(join(repoDir, '.dstack.yml'), 'utf8');
    expect(text).toMatch(/compose:\s*never/);
  });

  it('errors when .dstack.yml is missing', async () => {
    rmSync(join(repoDir, '.dstack.yml'));
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const exit = await runMetarelayToggle({ action: 'enable', cwd: repoDir });
    expect(exit).toBe(1);
    const out = stderrSpy.mock.calls.map((c) => String(c[0])).join('');
    expect(out).toContain('.dstack.yml');
    stderrSpy.mockRestore();
  });

  it('errors on invalid action argument', async () => {
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const exit = await runMetarelayToggle({ action: 'frobulate' as 'enable', cwd: repoDir });
    expect(exit).toBe(1);
    stderrSpy.mockRestore();
  });
});
```

- [ ] **Step 13: Run, verify failure**

Run: `npx vitest run src/cli.test.ts -t metarelay-toggle`
Expected: 4 tests fail.

- [ ] **Step 14: Implement `runMetarelayToggle` in `src/cli.ts`**

We need YAML round-trip preserving comments. Use the `yaml` library's `parseDocument` API:

```ts
import { parseDocument } from 'yaml';

export interface MetarelayToggleInputs {
  action: 'enable' | 'disable';
  cwd: string;
}

export async function runMetarelayToggle(inputs: MetarelayToggleInputs): Promise<number> {
  if (inputs.action !== 'enable' && inputs.action !== 'disable') {
    process.stderr.write(`dstack metarelay-toggle: unknown action "${String(inputs.action)}"\n`);
    return 1;
  }
  const wt = await getWorktreeRoot(inputs.cwd);
  if (wt.kind !== 'inRepo') {
    process.stderr.write('dstack metarelay-toggle: not in a git repo\n');
    return 1;
  }
  const yamlPath = join(wt.path, '.dstack.yml');
  if (!existsSync(yamlPath)) {
    process.stderr.write(`dstack metarelay-toggle: ${yamlPath} not found\n`);
    return 1;
  }
  const text = readFileSync(yamlPath, 'utf8');
  let doc;
  try {
    doc = parseDocument(text);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`dstack metarelay-toggle: parse error: ${msg}\n`);
    return 1;
  }
  const newValue = inputs.action === 'enable' ? 'always' : 'never';
  doc.setIn(['metarelay', 'compose'], newValue);
  // Atomic write
  const tmpPath = `${yamlPath}.tmp`;
  writeFileSync(tmpPath, doc.toString(), 'utf8');
  renameSync(tmpPath, yamlPath);
  process.stdout.write(`Set metarelay.compose: ${newValue} in .dstack.yml\n`);
  return 0;
}
```

(`renameSync` import: add `import { renameSync } from 'node:fs'` if not already present.)

- [ ] **Step 15: Wire into dispatcher**

```ts
if (subcommand === 'metarelay-toggle') {
  const action = process.argv[3] as 'enable' | 'disable';
  const exit = await runMetarelayToggle({ action, cwd: process.cwd() });
  process.exit(exit);
}
```

- [ ] **Step 16: Run all metarelay subcommand tests**

Run: `npx vitest run src/cli.test.ts -t metarelay`
Expected: all 12 metarelay subcommand tests pass.

- [ ] **Step 17: Run full suite + typecheck + build**

Run: `npm test` (167 + 12 = 179 passing)
Run: `npm run typecheck`
Run: `npm run build`

- [ ] **Step 18: Commit**

```bash
git add -A
git commit -m "feat(cli): metarelay-status, metarelay-handlers, metarelay-toggle subcommands"
```

- [ ] **Step 19: Spec compliance review** — subagent verifies §5 of spec: three subcommands, exact output formats for status, handlers reads template, toggle writes `.dstack.yml`. Templates file matches §7.

- [ ] **Step 20: Code quality review** — subagent verifies subcommand cohesion, mock seam discipline (no namespace imports for mocks; use `vi.mock`), atomic write via temp+rename, YAML roundtrip preserves comments.

---

### Task 4: `/dstack:metarelay` slash command

**Files:**
- Create: `commands/metarelay.md`

- [ ] **Step 1: Write the slash command**

Create `commands/metarelay.md`:

````markdown
---
description: Manage metarelay integration — status, install, add-handlers, enable/disable.
argument-hint: "[status|install|add-handlers|enable|disable]"
---

# /dstack:metarelay

You are running the dstack metarelay integration command.

Argument: $ARGUMENTS (default: status)

## Steps

1. Determine the subcommand from $ARGUMENTS. If empty, default to "status". Trim whitespace.

2. Run `git rev-parse --show-toplevel`. If not in a git repo, abort: "/dstack:metarelay must be run inside a git repo."

3. Branch on subcommand:

   ### status

   Run:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/hooks/dist/cli.js" metarelay-status
   ```

   Print the stdout to the user verbatim.

   ### install

   Print the install walkthrough to the user. No subprocess. Verbatim text:

   ```
   ## Installing metarelay

   1. Install the package:

      pip install metarelay

   2. Set up a Supabase project at https://supabase.com (free tier is fine). You'll need:
      - The project URL
      - The anon key

   3. Create your initial config at ~/.metarelay/config.yaml:

      supabase:
        url: <your-project-url>
        anon_key: <your-anon-key>

      handlers:
        # Add handlers here. Run /dstack:metarelay add-handlers for dstack defaults.

   4. Start the daemon:

      metarelay start

   5. Add dstack handlers: /dstack:metarelay add-handlers
      Copy-paste the output into your config under the `handlers:` key.

   6. Verify: /dstack:metarelay status
   ```

   ### add-handlers

   Run:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/hooks/dist/cli.js" metarelay-handlers
   ```

   Tell the user: "Add this YAML under the `handlers:` key in `~/.metarelay/config.yaml`:" and then print the stdout from the subcommand verbatim.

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
````

- [ ] **Step 2: Manually verify the slash command file is well-formed**

Read it back. Verify the frontmatter parses; verify the bash blocks are properly fenced.

- [ ] **Step 3: Run full suite (no test changes; just verify nothing regressed)**

Run: `npm test`
Expected: 179 passing.

- [ ] **Step 4: Commit**

```bash
git add commands/metarelay.md templates/metarelay-handlers.yml
git status --short  # confirm only these files
git commit -m "feat(commands): /dstack:metarelay slash command + handler templates"
```

(`templates/metarelay-handlers.yml` was created in Task 3 Step 8; if it's still untracked, this commit catches it.)

- [ ] **Step 5: Spec compliance review** — subagent verifies §6 of spec (slash command branches), §7 (handler template content matches).

- [ ] **Step 6: Code quality review** — subagent verifies the slash command's subprocess invocations match the actual cli subcommand names; the install walkthrough is accurate (pip install, supabase, metarelay start order); the add-handlers instruction line is clear.

---

## Phase C: Stop Transcript Parsing (Tasks 5–6)

### Task 5: `src/notify/transcript.ts` — JSONL tail parser

**Files:**
- Create: `src/notify/transcript.ts`
- Create: `src/notify/transcript.test.ts`

- [ ] **Step 1: Write failing tests**

Create `src/notify/transcript.test.ts`:

```ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readLastAssistantMessage } from './transcript.js';

describe('readLastAssistantMessage', () => {
  let dir: string;

  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'dstack-transcript-')));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('returns null for missing file', () => {
    const result = readLastAssistantMessage(join(dir, 'does-not-exist.jsonl'));
    expect(result.lastAssistantText).toBeNull();
    expect(result.truncatedAt).toBe(0);
  });

  it('returns null for empty file', () => {
    const path = join(dir, 'empty.jsonl');
    writeFileSync(path, '');
    const result = readLastAssistantMessage(path);
    expect(result.lastAssistantText).toBeNull();
  });

  it('extracts simple assistant text from last line', () => {
    const path = join(dir, 'simple.jsonl');
    writeFileSync(
      path,
      JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text: 'hi' }] } }) +
        '\n' +
        JSON.stringify({
          type: 'assistant',
          message: { content: [{ type: 'text', text: 'hello there' }] },
        }) +
        '\n',
    );
    const result = readLastAssistantMessage(path);
    expect(result.lastAssistantText).toBe('hello there');
    expect(result.truncatedAt).toBe('hello there'.length);
  });

  it('concatenates multiple text content blocks', () => {
    const path = join(dir, 'multi.jsonl');
    writeFileSync(
      path,
      JSON.stringify({
        type: 'assistant',
        message: {
          content: [
            { type: 'text', text: 'first ' },
            { type: 'text', text: 'second' },
          ],
        },
      }) + '\n',
    );
    const result = readLastAssistantMessage(path);
    expect(result.lastAssistantText).toBe('first second');
  });

  it('truncates at 80 chars with ellipsis', () => {
    const longText = 'x'.repeat(200);
    const path = join(dir, 'long.jsonl');
    writeFileSync(
      path,
      JSON.stringify({
        type: 'assistant',
        message: { content: [{ type: 'text', text: longText }] },
      }) + '\n',
    );
    const result = readLastAssistantMessage(path);
    expect(result.lastAssistantText).toHaveLength(80 + 1); // 80 chars + ellipsis "…"
    expect(result.lastAssistantText).toMatch(/…$/);
    expect(result.truncatedAt).toBe(80);
  });

  it('skips malformed JSONL lines', () => {
    const path = join(dir, 'malformed.jsonl');
    writeFileSync(
      path,
      JSON.stringify({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'good' }] },
      }) +
        '\n{not valid json\n' +
        '\n',
    );
    const result = readLastAssistantMessage(path);
    expect(result.lastAssistantText).toBe('good');
  });

  it('returns null when no assistant message present', () => {
    const path = join(dir, 'user-only.jsonl');
    writeFileSync(
      path,
      JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text: 'hi' }] } }) + '\n',
    );
    const result = readLastAssistantMessage(path);
    expect(result.lastAssistantText).toBeNull();
  });

  it('finds last assistant when multiple are present', () => {
    const path = join(dir, 'multi-assistant.jsonl');
    writeFileSync(
      path,
      JSON.stringify({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'first' }] },
      }) +
        '\n' +
        JSON.stringify({
          type: 'assistant',
          message: { content: [{ type: 'text', text: 'second' }] },
        }) +
        '\n',
    );
    const result = readLastAssistantMessage(path);
    expect(result.lastAssistantText).toBe('second');
  });
});
```

- [ ] **Step 2: Run, verify failure**

Run: `npx vitest run src/notify/transcript.test.ts`
Expected: 8 tests fail (transcript.ts doesn't exist).

- [ ] **Step 3: Implement `src/notify/transcript.ts`**

```ts
import { existsSync, openSync, readSync, statSync, closeSync } from 'node:fs';

const MAX_TAIL_BYTES = 1024 * 1024; // 1 MB
const TRUNCATE_AT = 80;

export interface TranscriptTail {
  lastAssistantText: string | null;
  truncatedAt: number;
}

interface AssistantEvent {
  type: 'assistant';
  message: { content: Array<{ type: string; text?: string }> };
}

function isAssistantEvent(value: unknown): value is AssistantEvent {
  if (typeof value !== 'object' || value === null) return false;
  const obj = value as Record<string, unknown>;
  if (obj.type !== 'assistant') return false;
  const msg = obj.message;
  if (typeof msg !== 'object' || msg === null) return false;
  const content = (msg as Record<string, unknown>).content;
  return Array.isArray(content);
}

function extractText(event: AssistantEvent): string {
  return event.message.content
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text ?? '')
    .join('');
}

function readTail(path: string): string {
  const stat = statSync(path);
  if (stat.size === 0) return '';
  const fd = openSync(path, 'r');
  try {
    const start = Math.max(0, stat.size - MAX_TAIL_BYTES);
    const length = stat.size - start;
    const buf = Buffer.alloc(length);
    readSync(fd, buf, 0, length, start);
    return buf.toString('utf8');
  } finally {
    closeSync(fd);
  }
}

export function readLastAssistantMessage(transcriptPath: string): TranscriptTail {
  try {
    if (!existsSync(transcriptPath)) {
      return { lastAssistantText: null, truncatedAt: 0 };
    }
    const text = readTail(transcriptPath);
    if (text.length === 0) {
      return { lastAssistantText: null, truncatedAt: 0 };
    }
    const lines = text.split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i]?.trim();
      if (!line) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      if (isAssistantEvent(parsed)) {
        const fullText = extractText(parsed);
        if (fullText.length === 0) continue;
        if (fullText.length <= TRUNCATE_AT) {
          return { lastAssistantText: fullText, truncatedAt: fullText.length };
        }
        return {
          lastAssistantText: fullText.slice(0, TRUNCATE_AT) + '…',
          truncatedAt: TRUNCATE_AT,
        };
      }
    }
    return { lastAssistantText: null, truncatedAt: 0 };
  } catch {
    return { lastAssistantText: null, truncatedAt: 0 };
  }
}
```

- [ ] **Step 4: Run, verify pass**

Run: `npx vitest run src/notify/transcript.test.ts`
Expected: all 8 tests pass.

- [ ] **Step 5: Run full suite + typecheck + build**

Run: `npm test` (179 + 8 = 187 passing)
Run: `npm run typecheck`
Run: `npm run build`

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "feat(notify): transcript tail parser for last assistant message"
```

- [ ] **Step 7: Spec compliance review** — subagent verifies §8.1 of spec: tail-bounded read at 1MB, JSONL parse with skip-malformed, 80-char truncate with `…`, graceful fallback to `null` on any failure.

- [ ] **Step 8: Code quality review** — subagent verifies file descriptor cleanup (closeSync in finally), no leaked stat/buf allocations on small files, test fixture cleanup.

---

### Task 6: `cli.ts handleStop` integration + `format.ts` Stop event change

**Files:**
- Modify: `src/cli.ts` (handleStop reads transcript_path, passes lastText)
- Modify: `src/cli.test.ts`
- Modify: `src/notify/format.ts` (SlackEvent.stop gets lastText field; formatMessage updated)
- Modify: `src/notify/format.test.ts`

- [ ] **Step 1: Write failing tests for `formatMessage` Stop variant**

In `src/notify/format.test.ts`, replace any existing Stop test with:

```ts
describe('Stop event formatting', () => {
  const ctx: SessionContext = {
    repo: 'foo',
    branch: 'bar',
    shortSid: 'abc123',
    fullSid: 'abc123def',
  };

  it('formats Stop with lastText', () => {
    const msg = formatMessage({ type: 'stop', lastText: 'finished the migration' }, ctx);
    expect(msg).toBe('[foo/bar/sabc123] Idle. Last: "finished the migration"');
  });

  it('formats Stop with null lastText (fallback)', () => {
    const msg = formatMessage({ type: 'stop', lastText: null }, ctx);
    expect(msg).toBe('[foo/bar/sabc123] Idle. Awaiting input.');
  });
});
```

- [ ] **Step 2: Run, verify failure**

Run: `npx vitest run src/notify/format.test.ts`
Expected: 2 new tests fail (SlackEvent.stop doesn't have `lastText`).

- [ ] **Step 3: Update `src/notify/format.ts`**

Change the `SlackEvent` union:

```ts
export type SlackEvent =
  | { type: 'notification'; message: string }
  | { type: 'stop'; lastText: string | null }
  | { type: 'prePushFail'; reason: string }
  | { type: 'postPushSuccess'; prUrl: string | null }
  | { type: 'manual-ping'; message: string };
```

Update `formatMessage` Stop case:

```ts
case 'stop':
  return event.lastText
    ? `${prefix} Idle. Last: "${event.lastText}"`
    : `${prefix} Idle. Awaiting input.`;
```

- [ ] **Step 4: Run, verify pass**

Run: `npx vitest run src/notify/format.test.ts`
Expected: pass.

- [ ] **Step 5: Write failing test for `handleStop` transcript integration**

In `src/cli.test.ts`, add:

```ts
describe('handleStop transcript integration', () => {
  let dir: string;

  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'dstack-stop-')));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('calls fireSlackForHook with lastText extracted from transcript', async () => {
    const transcriptPath = join(dir, 't.jsonl');
    writeFileSync(
      transcriptPath,
      JSON.stringify({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'finished the migration' }] },
      }) + '\n',
    );

    vi.mocked(getWorktreeRoot).mockResolvedValue({ kind: 'inRepo', path: '/tmp/x' });

    const decision = await routeHook(
      'on-stop',
      { hook_event_name: 'Stop', cwd: '/tmp/x', transcript_path: transcriptPath },
      { handlePreEdit: vi.fn(), handlePreBash: vi.fn(), handleStop, handleNotification: vi.fn() },
    );

    expect(decision.allow).toBe(true);
    const call = vi.mocked(sendSlack).mock.calls[0]?.[0];
    expect(call?.message).toContain('Idle. Last: "finished the migration"');
  });

  it('falls back to "Awaiting input." when transcript_path is missing', async () => {
    vi.mocked(getWorktreeRoot).mockResolvedValue({ kind: 'inRepo', path: '/tmp/x' });

    await routeHook(
      'on-stop',
      { hook_event_name: 'Stop', cwd: '/tmp/x' },
      { handlePreEdit: vi.fn(), handlePreBash: vi.fn(), handleStop, handleNotification: vi.fn() },
    );

    const call = vi.mocked(sendSlack).mock.calls[0]?.[0];
    expect(call?.message).toContain('Idle. Awaiting input.');
  });

  it('falls back when transcript file is missing', async () => {
    vi.mocked(getWorktreeRoot).mockResolvedValue({ kind: 'inRepo', path: '/tmp/x' });

    await routeHook(
      'on-stop',
      { hook_event_name: 'Stop', cwd: '/tmp/x', transcript_path: '/nonexistent/path.jsonl' },
      { handlePreEdit: vi.fn(), handlePreBash: vi.fn(), handleStop, handleNotification: vi.fn() },
    );

    const call = vi.mocked(sendSlack).mock.calls[0]?.[0];
    expect(call?.message).toContain('Idle. Awaiting input.');
  });
});
```

(`handleStop` needs to be exported from `src/cli.ts` for this test to import it. If it isn't yet, export it as part of step 7.)

- [ ] **Step 6: Run, verify failure**

Run: `npx vitest run src/cli.test.ts -t "handleStop transcript"`
Expected: 3 tests fail.

- [ ] **Step 7: Update `src/cli.ts` HookInput + handleStop**

Add to `HookInput`:

```ts
interface HookInput {
  hook_event_name?: string;
  message?: string;
  tool_input?: { /* unchanged */ };
  cwd?: string;
  session_id?: string;
  transcript_path?: string;  // NEW
}
```

Update (and export) `handleStop`:

```ts
import { readLastAssistantMessage } from './notify/transcript.js';

export async function handleStop(input: HookInput): Promise<GateDecision> {
  let lastText: string | null = null;
  if (input.transcript_path && typeof input.transcript_path === 'string') {
    lastText = readLastAssistantMessage(input.transcript_path).lastAssistantText;
  }
  await fireSlackForHook(input, { type: 'stop', lastText }, /* throttle */ false);
  return { allow: true };
}
```

(If `handleStop` already exists with different scope/closure, refactor it to be a top-level exported function. Keep the existing dispatch wiring.)

Existing internal calls/references to the old non-exported `handleStop` (if any) need updating — should be a one-liner.

- [ ] **Step 8: Run, verify pass**

Run: `npx vitest run src/cli.test.ts -t "handleStop transcript"`
Expected: 3 tests pass.

- [ ] **Step 9: Run full suite + typecheck + build**

Run: `npm test` (187 + 5 = 192 passing)
Run: `npm run typecheck`
Run: `npm run build`

- [ ] **Step 10: Commit**

```bash
git add -A
git commit -m "feat(cli): Stop hook includes last assistant message when transcript parses"
```

- [ ] **Step 11: Spec compliance review** — subagent verifies §8.2-8.4 of spec: SlackEvent.stop gains `lastText: string | null`, format produces `Idle. Last: "<text>"` or `Idle. Awaiting input.`, HookInput gets `transcript_path`, handleStop calls readLastAssistantMessage.

- [ ] **Step 12: Code quality review** — subagent verifies graceful-fallback semantics (no exceptions surface), the export change to `handleStop` is consistent with how `handleNotification` is exported.

---

## Phase D: ship-notify (Tasks 7–8)

### Task 7: `cli.ts ship-notify` subcommand with metarelay nudge

**Files:**
- Modify: `src/cli.ts` (add `runShipNotifySubcommand` + dispatcher branch)
- Modify: `src/cli.test.ts`
- Modify: `src/notify/format.ts` (postPushSuccess gains optional `nudge` field)
- Modify: `src/notify/format.test.ts`
- Modify: `src/adapters/slack.ts` (throttle file gains `metarelayNudgeShown?: boolean` — read+write helper)

- [ ] **Step 1: Write failing tests for `formatMessage` postPushSuccess + nudge**

In `src/notify/format.test.ts`:

```ts
describe('postPushSuccess formatting', () => {
  const ctx: SessionContext = {
    repo: 'foo',
    branch: 'bar',
    shortSid: 'abc123',
    fullSid: 'abc123def',
  };

  it('formats with PR URL', () => {
    const msg = formatMessage(
      { type: 'postPushSuccess', prUrl: 'https://github.com/o/r/pull/1', nudge: null },
      ctx,
    );
    expect(msg).toBe('[foo/bar/sabc123] Pushed. PR: https://github.com/o/r/pull/1');
  });

  it('formats without PR URL', () => {
    const msg = formatMessage({ type: 'postPushSuccess', prUrl: null, nudge: null }, ctx);
    expect(msg).toBe('[foo/bar/sabc123] Pushed. (PR not yet created)');
  });

  it('appends nudge as second line', () => {
    const msg = formatMessage(
      {
        type: 'postPushSuccess',
        prUrl: 'https://github.com/o/r/pull/1',
        nudge: '💡 Tip: Add metarelay.',
      },
      ctx,
    );
    expect(msg).toBe(
      '[foo/bar/sabc123] Pushed. PR: https://github.com/o/r/pull/1\n💡 Tip: Add metarelay.',
    );
  });
});
```

- [ ] **Step 2: Run, verify failure**

Run: `npx vitest run src/notify/format.test.ts`
Expected: 3 tests fail (current postPushSuccess shape doesn't have `nudge`, and "no PR" formatting is `'no PR yet'` not `'(PR not yet created)'`).

- [ ] **Step 3: Update `src/notify/format.ts`**

Change `SlackEvent.postPushSuccess`:

```ts
| { type: 'postPushSuccess'; prUrl: string | null; nudge: string | null }
```

Update `formatMessage`:

```ts
case 'postPushSuccess': {
  const main = event.prUrl
    ? `${prefix} Pushed. PR: ${event.prUrl}`
    : `${prefix} Pushed. (PR not yet created)`;
  return event.nudge ? `${main}\n${event.nudge}` : main;
}
```

- [ ] **Step 4: Run, verify pass**

Run: `npx vitest run src/notify/format.test.ts`
Expected: pass.

- [ ] **Step 5: Update existing callers of postPushSuccess**

Grep for `'postPushSuccess'` in `src/`. Any test or call that constructs the event must now provide `nudge`. For places that don't use a nudge, pass `nudge: null`.

If the existing pre-push gate or any other code constructs a `postPushSuccess` event today, update it to include `nudge: null`.

- [ ] **Step 6: Add nudge state helpers in `src/adapters/slack.ts`**

The throttle file at `~/.dstack/throttle/<fullSid>.json` currently stores `{lastNotificationAt: <iso>}`. Add an inline helper at the bottom of `slack.ts`:

```ts
import { existsSync as exists, readFileSync as readFile, writeFileSync as writeFile, mkdirSync as mkdir, renameSync as rename } from 'node:fs';
// (Note: alias imports avoid clashes if these are already imported with different names.
//  If they're already imported, drop the aliases and reuse.)

interface ThrottleFile {
  lastNotificationAt?: string;
  metarelayNudgeShown?: boolean;
}

function readThrottleFile(homeDir: string, fullSid: string): ThrottleFile {
  const p = throttlePath(homeDir, fullSid);
  if (!exists(p)) return {};
  try {
    return JSON.parse(readFile(p, 'utf8')) as ThrottleFile;
  } catch {
    return {};
  }
}

function writeThrottleFile(homeDir: string, fullSid: string, data: ThrottleFile): void {
  const dir = join(homeDir, '.dstack', 'throttle');
  mkdir(dir, { recursive: true });
  const p = throttlePath(homeDir, fullSid);
  const tmp = `${p}.tmp`;
  writeFile(tmp, JSON.stringify(data), 'utf8');
  rename(tmp, p);
}

export function readNudgeShown(homeDir: string, fullSid: string): boolean {
  return readThrottleFile(homeDir, fullSid).metarelayNudgeShown === true;
}

export function markNudgeShown(homeDir: string, fullSid: string): void {
  const current = readThrottleFile(homeDir, fullSid);
  writeThrottleFile(homeDir, fullSid, { ...current, metarelayNudgeShown: true });
}
```

If the existing `readThrottleStamp`/`writeThrottleStamp` functions exist with similar structure, refactor those to share the underlying read/write — but only if it's a clean refactor (don't break Plan 3 behavior). Otherwise add the new helpers alongside.

- [ ] **Step 7: Write failing tests for `runShipNotifySubcommand`**

In `src/cli.test.ts`:

```ts
describe('ship-notify subcommand', () => {
  let homeDir: string;
  let repoDir: string;

  beforeEach(() => {
    homeDir = realpathSync(mkdtempSync(join(tmpdir(), 'dstack-sn-h-')));
    repoDir = realpathSync(mkdtempSync(join(tmpdir(), 'dstack-sn-r-')));
    mkdirSync(join(repoDir, '.git'));
    writeFileSync(
      join(repoDir, '.dstack.yml'),
      `version: 1
git: { baseBranch: main }
gates:
  entry: { enabled: true }
  preCommit: { enabled: true }
  prePush: { enabled: false }
notifications:
  slack: { enabled: true, events: [postPushSuccess] }
metarelay: { compose: auto }
`,
    );
    vi.mocked(getWorktreeRoot).mockResolvedValue({ kind: 'inRepo', path: repoDir });
    vi.mocked(sendSlack).mockResolvedValue({ kind: 'sent' });
  });

  afterEach(() => {
    rmSync(homeDir, { recursive: true, force: true });
    rmSync(repoDir, { recursive: true, force: true });
  });

  it('posts Pushed. PR: <url> when prUrl provided', async () => {
    const exit = await runShipNotifySubcommand({
      prUrl: 'https://github.com/o/r/pull/1',
      cwd: repoDir,
      homeDir,
    });
    expect(exit).toBe(0);
    const call = vi.mocked(sendSlack).mock.calls[0]?.[0];
    expect(call?.message).toContain('Pushed. PR: https://github.com/o/r/pull/1');
  });

  it('posts Pushed. (PR not yet created) when prUrl is null', async () => {
    const exit = await runShipNotifySubcommand({ prUrl: null, cwd: repoDir, homeDir });
    expect(exit).toBe(0);
    const call = vi.mocked(sendSlack).mock.calls[0]?.[0];
    expect(call?.message).toContain('Pushed. (PR not yet created)');
  });

  it('exits 1 when cwd is not a git repo', async () => {
    vi.mocked(getWorktreeRoot).mockResolvedValue({ kind: 'notInRepo' });
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const exit = await runShipNotifySubcommand({ prUrl: null, cwd: '/tmp/x', homeDir });
    expect(exit).toBe(1);
    stderrSpy.mockRestore();
  });

  it('exits 0 even when Slack send fails', async () => {
    vi.mocked(sendSlack).mockResolvedValue({ kind: 'error', message: 'http 503' });
    const exit = await runShipNotifySubcommand({ prUrl: null, cwd: repoDir, homeDir });
    expect(exit).toBe(0);
  });

  it('appends metarelay nudge on first call when not configured', async () => {
    // No ~/.metarelay/config.yaml in homeDir → not configured
    await runShipNotifySubcommand({ prUrl: null, cwd: repoDir, homeDir });
    const call = vi.mocked(sendSlack).mock.calls[0]?.[0];
    expect(call?.message).toContain('💡 Tip: Add metarelay');
  });

  it('suppresses metarelay nudge on second call within session', async () => {
    await runShipNotifySubcommand({ prUrl: null, cwd: repoDir, homeDir });
    vi.mocked(sendSlack).mockClear();
    await runShipNotifySubcommand({ prUrl: null, cwd: repoDir, homeDir });
    const call = vi.mocked(sendSlack).mock.calls[0]?.[0];
    expect(call?.message).not.toContain('💡 Tip:');
  });

  it('suppresses metarelay nudge when metarelay is configured', async () => {
    mkdirSync(join(homeDir, '.metarelay'));
    writeFileSync(
      join(homeDir, '.metarelay', 'config.yaml'),
      `handlers:
  - name: x
    event: y
    action: slack
`,
    );
    await runShipNotifySubcommand({ prUrl: null, cwd: repoDir, homeDir });
    const call = vi.mocked(sendSlack).mock.calls[0]?.[0];
    expect(call?.message).not.toContain('💡 Tip:');
  });
});
```

- [ ] **Step 8: Run, verify failure**

Run: `npx vitest run src/cli.test.ts -t "ship-notify"`
Expected: 7 tests fail.

- [ ] **Step 9: Implement `runShipNotifySubcommand` in `src/cli.ts`**

```ts
import { detectMetarelay, decideMetarelayCompose } from './adapters/metarelay.js';
import { readNudgeShown, markNudgeShown } from './adapters/slack.js';

export interface ShipNotifyInputs {
  prUrl: string | null;
  cwd: string;
  homeDir: string;
}

const METARELAY_NUDGE = '💡 Tip: Add metarelay to ping you on PR reviews/comments. Run /dstack:metarelay install.';

export async function runShipNotifySubcommand(inputs: ShipNotifyInputs): Promise<number> {
  const wt = await getWorktreeRoot(inputs.cwd);
  if (wt.kind !== 'inRepo') {
    process.stderr.write('dstack ship-notify: not in a git repo\n');
    return 1;
  }

  // Build session context.
  const branch =
    (await run('git', ['branch', '--show-current'], { cwd: wt.path })).stdout.trim() ||
    'HEAD';
  const ctx = buildSessionContext({ repoRoot: wt.path, branch, env: process.env });

  // Decide nudge.
  const projectCfgRes = loadProjectConfigFromDisk(wt.path);
  const compose =
    projectCfgRes.kind === 'ok' ? projectCfgRes.config.metarelay.compose : 'auto';
  const detection = detectMetarelay(inputs.homeDir);
  const decision = decideMetarelayCompose(detection, compose);
  let nudge: string | null = null;
  if (
    !decision.compose &&
    decision.reason === 'not-configured' &&
    !readNudgeShown(inputs.homeDir, ctx.fullSid)
  ) {
    nudge = METARELAY_NUDGE;
    markNudgeShown(inputs.homeDir, ctx.fullSid);
  }

  // Format and send.
  const text = formatMessage(
    { type: 'postPushSuccess', prUrl: inputs.prUrl, nudge },
    ctx,
  );

  const globalCfgRes = loadGlobalConfigFromDisk(inputs.homeDir);
  const webhookUrl =
    globalCfgRes.kind === 'ok' && globalCfgRes.config.slack
      ? globalCfgRes.config.slack.webhookUrl
      : null;

  await sendSlack({
    webhookUrl,
    message: text,
    fullSid: ctx.fullSid,
    homeDir: inputs.homeDir,
    // No throttle.
  });
  return 0;
}
```

- [ ] **Step 10: Wire into the dispatcher**

Find the existing argv dispatcher branches. Add a `'ship-notify'` branch BEFORE hook routing:

```ts
if (subcommand === 'ship-notify') {
  // Parse --pr-url <value>
  let prUrl: string | null = null;
  for (let i = 3; i < process.argv.length; i++) {
    if (process.argv[i] === '--pr-url') {
      const val = process.argv[i + 1];
      prUrl = val && val.length > 0 ? val : null;
      break;
    }
  }
  const exit = await runShipNotifySubcommand({
    prUrl,
    cwd: process.cwd(),
    homeDir: homedir(),
  });
  process.exit(exit);
}
```

- [ ] **Step 11: Run, verify pass**

Run: `npx vitest run src/cli.test.ts -t "ship-notify"`
Expected: 7 tests pass.

- [ ] **Step 12: Run full suite + typecheck + build**

Run: `npm test` (192 + 7 + 3 format = 202 passing)
Run: `npm run typecheck`
Run: `npm run build`

- [ ] **Step 13: Commit**

```bash
git add -A
git commit -m "feat(cli): ship-notify subcommand with metarelay nudge composition"
```

- [ ] **Step 14: Spec compliance review** — subagent verifies §9 of spec: argv `--pr-url` flag, exit semantics, nudge composition (first-call-only, suppressed when configured, exit 0 on slack failure).

- [ ] **Step 15: Code quality review** — subagent verifies the throttle-file shape extension is backwards-compatible (existing files without `metarelayNudgeShown` default to false), `runShipNotifySubcommand` cohesion, no shell-out for PR URL.

---

### Task 8: `commands/ship.md` Step 6 wires ship-notify

**Files:**
- Modify: `commands/ship.md` (Step 6 + capture URL from Step 4)

- [ ] **Step 1: Read current ship.md Step 4 + Step 6**

Read `commands/ship.md` to confirm Step 4 already captures the PR URL into a local variable (or constructs one). The current Step 4 uses `gh pr view ... --json number,url 2>/dev/null` to detect existing PRs.

The replacement Step 6 needs the URL. Options:
- Capture into a shell variable in Step 4, use in Step 6.
- Re-run `gh pr view --json url` in Step 6.

Re-running is simpler (the slash command already documents one-shell-block-per-step). Use that.

- [ ] **Step 2: Replace Step 6**

Replace the current Step 6 block with:

````markdown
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
````

Also remove the trailing `> NOTE: The post-push success Slack ping...` block — it's no longer accurate.

- [ ] **Step 3: Run full suite (no test changes; verify nothing regressed)**

Run: `npm test`
Expected: 202 passing.

- [ ] **Step 4: Commit**

```bash
git add commands/ship.md
git commit -m "feat(commands): /dstack:ship Step 6 fires ship-notify Slack ping"
```

- [ ] **Step 5: Spec compliance review** — subagent verifies §10 of spec: Step 6 invokes ship-notify with --pr-url, removes the deferred-to-Plan-4 NOTE.

- [ ] **Step 6: Code quality review** — subagent verifies the bash interpolation is safe (PR URL captured via `gh ... --jq '.url'` is from gh, not user-typed; quoted in the cli invocation), no double-fire risk.

---

## Phase E: Init Integration + Docs + Cleanup (Tasks 9–11)

### Task 9: `/dstack:init` metarelay detection line

**Files:**
- Modify: `src/init/infer.ts` (DetectionReport gains metarelay field; inferFromRepo wires it)
- Modify: `src/init/infer.test.ts`
- Modify: `commands/init.md` (Step 2 displays metarelay line)

- [ ] **Step 1: Write failing tests**

In `src/init/infer.test.ts`, add:

```ts
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';

describe('inferFromRepo metarelay detection', () => {
  let repoDir: string;
  let homeDir: string;

  beforeEach(() => {
    repoDir = realpathSync(mkdtempSync(join(tmpdir(), 'dstack-infer-mr-')));
    mkdirSync(join(repoDir, '.git'));
    homeDir = realpathSync(mkdtempSync(join(tmpdir(), 'dstack-home-mr-')));
  });

  afterEach(() => {
    rmSync(repoDir, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
  });

  it('reports metarelay: not-configured when ~/.metarelay missing', () => {
    const result = inferFromRepo(repoDir, { homeDir });
    expect(result.detected.metarelay).toBe('not-configured');
  });

  it('reports metarelay: configured when valid config exists', () => {
    mkdirSync(join(homeDir, '.metarelay'));
    writeFileSync(join(homeDir, '.metarelay', 'config.yaml'), 'handlers: []\n');
    const result = inferFromRepo(repoDir, { homeDir });
    expect(result.detected.metarelay).toBe('configured');
  });

  it('reports metarelay: invalid when YAML malformed', () => {
    mkdirSync(join(homeDir, '.metarelay'));
    writeFileSync(join(homeDir, '.metarelay', 'config.yaml'), ': : :');
    const result = inferFromRepo(repoDir, { homeDir });
    expect(result.detected.metarelay).toBe('invalid');
  });
});
```

(The test passes `homeDir` as an option to `inferFromRepo` so it can use a tmpdir instead of the user's actual home. Step 4 adds this option.)

- [ ] **Step 2: Run, verify failure**

Run: `npx vitest run src/init/infer.test.ts -t "metarelay detection"`
Expected: tests fail (DetectionReport doesn't have metarelay field; inferFromRepo doesn't accept options).

- [ ] **Step 3: Update `src/init/infer.ts` to accept homeDir option**

Add to existing imports at top:

```ts
import { homedir } from 'node:os';
import { detectMetarelay } from '../adapters/metarelay.js';
```

Update `DetectionReport`:

```ts
export interface DetectionReport {
  stacks: DetectResult['stacks'];
  sonarqube: boolean;
  coderabbit: boolean;
  metaswarm: boolean;
  gitignoreCovers: { dstack: boolean; worktrees: boolean };
  metarelay: 'configured' | 'not-configured' | 'invalid';
}
```

Update signature:

```ts
export interface InferOptions {
  homeDir?: string;
}

export function inferFromRepo(repo: string, options: InferOptions = {}): InferenceResult {
  const home = options.homeDir ?? homedir();
  // ... existing detection ...
  const detection = detectMetarelay(home);
  const metarelayState: 'configured' | 'not-configured' | 'invalid' =
    detection.kind === 'configured'
      ? 'configured'
      : detection.kind === 'invalid'
        ? 'invalid'
        : 'not-configured';

  // ... existing draftConfig construction ...
  // Add metarelay block to draft:
  const draftConfig: ProjectConfig = {
    // ... existing fields ...
    metarelay: { compose: 'auto' },
  };

  return {
    detected: {
      stacks: stack.stacks,
      sonarqube,
      coderabbit,
      metaswarm,
      gitignoreCovers,
      metarelay: metarelayState,
    },
    draftConfig,
  };
}
```

- [ ] **Step 4: Run, verify pass**

Run: `npx vitest run src/init/infer.test.ts`
Expected: existing infer tests + 3 new metarelay tests all pass.

- [ ] **Step 5: Update `commands/init.md` Step 2 (detection report display)**

Read `commands/init.md`. Find Step 2 (the detection report rendering). Add a metarelay line. Example template (adapt to the file's existing pattern):

```markdown
- metarelay: <metarelay-state>
```

where `<metarelay-state>` is one of:
- `configured ✓`
- `not configured (run /dstack:metarelay install for setup instructions)`
- `invalid config (run /dstack:metarelay status for details)`

The slash command renders the JSON output from `init-cli.js infer`; it picks `detected.metarelay` and maps to the human-readable line.

- [ ] **Step 6: Update `init-cli.test.ts` if needed**

The existing `init-cli` integration tests parse JSON output. They assert on `detected` and `draftConfig`. Verify they still pass (the new metarelay field shouldn't break them; the assertions just check field existence).

If any init-cli test asserts on the *exact* shape of `draftConfig`, update it to include `metarelay: { compose: 'auto' }`.

- [ ] **Step 7: Run full suite + typecheck + build**

Run: `npm test`
Expected: 202 + 3 = 205 passing.

Run: `npm run typecheck`
Run: `npm run build`

- [ ] **Step 8: Commit**

```bash
git add -A
git commit -m "feat(init): metarelay detection in /dstack:init report"
```

- [ ] **Step 9: Spec compliance review** — subagent verifies §11 of spec: DetectionReport has `metarelay` field, inferFromRepo calls detectMetarelay, init.md Step 2 displays appropriate line, draft `.dstack.yml` includes metarelay block.

- [ ] **Step 10: Code quality review** — subagent verifies the optional `homeDir` plumbing is clean (test injection works without polluting production), the existing infer tests still pass, no schema drift.

---

### Task 10: `CLAUDE.md` "Composition with metarelay" section

**Files:**
- Modify: `CLAUDE.md` (root)

- [ ] **Step 1: Append the new section to `CLAUDE.md`**

Read current `CLAUDE.md`. After the existing content, append:

```markdown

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
```

(Use `Edit` tool with the existing CLAUDE.md trailing content as the `old_string` and append the new section. If editor preview is preferred, use `Write` with the full new content — but `Write` requires having read the file first.)

- [ ] **Step 2: Run full suite (no test changes)**

Run: `npm test`
Expected: 205 passing.

- [ ] **Step 3: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: composition with metarelay section in CLAUDE.md"
```

- [ ] **Step 4: Spec compliance review** — subagent verifies §12 of spec: with-vs-without table present, two-paragraph intro, link to metarelay GitHub.

- [ ] **Step 5: Code quality review** — subagent verifies the section is appended (not replacing existing content), the table renders correctly in markdown.

---

### Task 11: Delete `HookInput.tool_name?` carryover

**Files:**
- Modify: `src/cli.ts` (delete `tool_name?: string;` from HookInput)
- Modify: `docs/KNOWN-FOLLOWUPS.md` (remove the entry)
- Maybe modify: tests that reference `tool_name` (likely 0-1)

- [ ] **Step 1: Confirm zero production reads**

Run: `grep -rn 'input\.tool_name\|tool_name:' src/ --include='*.ts'`

Expected: only the field declaration in `HookInput` and possibly a test fixture or two. If any production code reads it, STOP and report — that means Plan 4a missed something.

- [ ] **Step 2: Delete the field**

In `src/cli.ts`, find the `HookInput` interface declaration (around line 22). Delete the `tool_name?: string;` line.

- [ ] **Step 3: Update tests if needed**

Run: `grep -rn 'tool_name' src/ --include='*.test.ts'`

For each match, decide:
- If the test asserts behavior with `tool_name` in the input → update to use `message` (matches T2 of Plan 4a).
- If the test name or comment references `tool_name` → rename to match the new field semantics.

- [ ] **Step 4: Update `docs/KNOWN-FOLLOWUPS.md`**

Find the `### \`HookInput.tool_name?\` field on \`src/cli.ts\`` section. Delete it entirely.

- [ ] **Step 5: Run full suite + typecheck + build**

Run: `npm test`
Expected: 205 passing (or equivalent — the field's removal shouldn't change test counts).

Run: `npm run typecheck`
Run: `npm run build`

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "chore(cli): delete unused HookInput.tool_name field"
```

- [ ] **Step 7: Spec compliance review** — subagent verifies §13 of spec: field deleted, KNOWN-FOLLOWUPS.md entry removed.

- [ ] **Step 8: Code quality review** — subagent verifies no remaining references in any tracked file (search includes hooks/dist/ regenerated artifacts which should be fine after build).

---

## Phase F: Smoke + Tag (Task 12)

### Task 12: Manual smoke tests + tag `v0.5.0-metarelay`

**This task is run by the user, not a subagent.**

- [ ] **Step 1: Reinstall plugin from this branch**

In Claude Code:

```
/plugin marketplace remove dominicoconnor
/plugin marketplace add /Users/dominicoconnor/projects/dstack
/plugin install dstack
/reload-plugins
```

(Or install from the worktree path `/Users/dominicoconnor/projects/dstack/.worktrees/metarelay` to smoke before merging.)

Restart Claude Code so the new hooks load.

- [ ] **Step 2: Smoke checklist (12 tests from spec §15)**

1. **Detection (not configured)** — Ensure `~/.metarelay/config.yaml` doesn't exist. Run `/dstack:metarelay status`. Expected: "metarelay: not configured".

2. **Detection (configured)** — Create a minimal `~/.metarelay/config.yaml`:
   ```yaml
   handlers:
     - name: test-ping
       event: push
       action: slack
   ```
   Run `/dstack:metarelay status`. Expected: "configured", config path shown, handler listed.

3. **Detection (invalid)** — Make `~/.metarelay/config.yaml` malformed (e.g., `: : :`). Run `/dstack:metarelay status`. Expected: "invalid config", error shown.

4. **add-handlers** — Run `/dstack:metarelay add-handlers`. Expected: YAML printed with copy-paste instructions; no file mutation.

5. **enable / disable / restore** — Run `/dstack:metarelay disable`. Verify `.dstack.yml` has `metarelay.compose: never`. Run `/dstack:metarelay enable`. Verify `compose: always`. Manually edit back to `auto`.

6. **install walkthrough** — Run `/dstack:metarelay install`. Expected: 6-step instruction text printed.

7. **`/dstack:init` metarelay line** — Run `/dstack:init` in a fresh repo. Expected: detection report includes `metarelay: <state>` line.

8. **ship-notify** — Run `/dstack:ship` (in a real shippable task or via spoofed args). Expected: `[<prefix>] Pushed. PR: <url>` posted to Slack.

9. **ship-notify nudge** — In a config WITHOUT metarelay, run `/dstack:ship` twice in the same session. Expected: first ping includes 💡 tip footer; second does not.

10. **Stop transcript parsing** — Trigger a Stop event after a real assistant turn. Expected: Slack message reads `[<prefix>] Idle. Last: "<truncated last assistant text>"`. Verify truncation at ~80 chars.

11. **Stop transcript fallback** — Manually delete the transcript file mid-session, trigger Stop. Expected: Slack message reads `[<prefix>] Idle. Awaiting input.` (graceful fallback).

12. **Standalone behavior** — Set `metarelay.compose: never` in `.dstack.yml`. Verify `/dstack:metarelay status` reports "disabled by .dstack.yml". Verify `/dstack:ship` doesn't add the nudge.

- [ ] **Step 3: If all pass, merge and tag**

```bash
cd /Users/dominicoconnor/projects/dstack
git -C . merge --ff-only dstack/metarelay
git tag -a v0.5.0-metarelay -m "Plan 4b complete: metarelay foundation + outbound Slack richness"
git tag --list
```

Expected tags: `v0.1.0-foundation`, `v0.2.0-gates`, `v0.3.0-slack`, `v0.4.0-cleanup`, `v0.5.0-metarelay`.

- [ ] **Step 4: Clean up worktree**

Use `ExitWorktree` with `action: 'remove'` (and `discard_changes: true` if needed since merged).

- [ ] **Step 5: Update tasks**

Mark all P4b tasks complete. Plan 4c (bidirectional Slack reply) is the next planning cycle.

---

## Self-Review

This section is the controller's check after the plan lands.

**Spec coverage check:**

| Spec §  | Item                                       | Implemented in |
|---------|--------------------------------------------|----------------|
| §1      | Goals 1-5                                  | Tasks 1-11     |
| §2      | All 11 scope items                         | Tasks 1-11     |
| §3.1    | `detectMetarelay` adapter                  | Task 1         |
| §3.2    | `decideMetarelayCompose` 9-case truth      | Task 1         |
| §3.3    | Adapter tests                              | Task 1         |
| §4      | `metarelay.compose` schema                 | Task 2         |
| §5.1    | `metarelay-status` subcommand              | Task 3         |
| §5.2    | `metarelay-handlers` subcommand            | Task 3         |
| §5.3    | `metarelay-toggle` subcommand              | Task 3         |
| §5.4    | Subcommand tests                           | Task 3         |
| §6      | `/dstack:metarelay` slash command          | Task 4         |
| §7      | `templates/metarelay-handlers.yml`         | Task 3 step 8  |
| §8      | Stop transcript parsing                    | Tasks 5, 6     |
| §9      | `ship-notify` subcommand                   | Task 7         |
| §10     | `/dstack:ship` Step 6 wire                 | Task 8         |
| §11     | `/dstack:init` metarelay line              | Task 9         |
| §12     | `CLAUDE.md` composition section            | Task 10        |
| §13     | `HookInput.tool_name?` cleanup             | Task 11        |
| §14     | Sequencing                                 | Phases A-F     |
| §15     | Manual smoke tests                         | Task 12        |
| §16     | All 11 decisions captured                  | Controller decisions |

No gaps.

**Placeholder scan:** No "TODO", "TBD", or "implement later" in this plan.

**Type consistency check:**

- `MetarelayHandler`, `MetarelayDetection`, `ComposeDecision` — defined in T1, used consistently in T3 (cli subcommands), T7 (ship-notify nudge), T9 (init).
- `SlackEvent.stop` field `lastText: string | null` — defined in T6, written by T6 handleStop, formatted in T6 formatMessage.
- `SlackEvent.postPushSuccess` gains `nudge: string | null` — defined in T7, written by T7 ship-notify, formatted in T7 formatMessage.
- `HookInput.transcript_path?: string` — defined in T6, read in T6 handleStop.
- `HookInput.tool_name?` — DELETED in T11. Plan 4a's T2 already removed all reads; this is the field declaration sweep.
- `runMetarelayStatus`, `runMetarelayHandlers`, `runMetarelayToggle`, `runShipNotifySubcommand` — exported from `src/cli.ts` in T3, T7. Tests import them. Dispatcher calls them.

No inconsistencies.

---

## Plan 4b → Plan 4c Handoff

After tagging `v0.5.0-metarelay`:

- Plan 4c spec brainstorming starts fresh: focuses on bidirectional Slack reply via `RemoteTrigger`. Topics:
  - Session-ID round-tripping in Slack message format (prefix is reversible — but we may need a richer encoding to survive thread replies).
  - Metarelay handler config that converts Slack thread replies into `claude -p` invocations.
  - `RemoteTrigger` API integration (claude.ai's API for waking sessions).
  - Authentication and security (replies must come from authorized Slack users).
- Daemon liveness probing for metarelay also belongs in 4c if metarelay's contract is known by then.
- The deferred items in `KNOWN-FOLLOWUPS.md` (pr-review regex, pre-push.ts coverage) stay deferred unless real failures surface.

---

## Execution Handoff

Plan complete and saved to `docs/superpowers/plans/2026-05-07-dstack-metarelay.md`. Two execution options:

**1. Subagent-Driven (recommended)** — Controller dispatches a fresh subagent per task; spec compliance + code quality review subagents run between tasks. Matches Plan 4a cadence.

**2. Inline Execution** — Execute tasks in this session using `superpowers:executing-plans`. Batch execution with checkpoints.

Which approach?

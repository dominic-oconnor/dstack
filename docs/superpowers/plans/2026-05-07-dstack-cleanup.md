# dstack Plugin — Plan 4a Cleanup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close Plan 3 follow-ups and drain accumulated carryovers from Plans 1–3 so Plan 4b (metarelay) lands on a tidy baseline. After this plan, dstack ships as `v0.4.0-cleanup` with: a polished `/dstack:ping` immune to shell injection; correct Notification field handling; argv-array config schema (no string-splitting); finished `init-cli.js`; coverage tooling enforcing 85% on gates and config; a single canonical `/dstack:start-task` worktree path; and a permanent home for deferred items.

**Architecture:** Same three-layer pattern as Plans 1–3. Two structural shifts: (a) `gates.preCommit.{lint,build,test}` and `gates.prePush.sonarqube.command` change from string to `string[]` in `src/config/project.ts` (zod hard cutover, no compat shim); (b) `src/cli.ts` grows a `ping` subcommand that reads stdin and bypasses the on-notification path entirely. New top-level entry `src/init-cli.ts` mirrors `src/cli.ts` so `commands/init.md` calls a real binary. Coverage thresholds enforced locally via `vitest.config.ts`.

**Tech Stack:** Same as Plans 1–3 (TypeScript ESM, vitest, zod, Node ≥20). Adds `@vitest/coverage-v8` dev dep.

**Source spec:** `docs/superpowers/specs/2026-05-07-dstack-cleanup-design.md` (commit `365b6b6`).
**Plan 3 baseline:** tag `v0.3.0-slack`.

---

## Controller decisions

These resolve cross-task ambiguities that surfaced during plan-writing:

1. **Schema field for `sonarqube` command:** The spec §3 named `gates.prePush.sonar` but the actual schema path is `gates.prePush.sonarqube.command` (a string today). Migration applies to that exact path.

2. **`SlackEvent` discriminator stays as `type`:** The spec §4.3 example used `kind` but the existing union in `src/notify/format.ts:39` uses `type`. The spec was loose on the field name but precise on the event identifier. We keep `type` and add `'manual-ping'`. This is a smaller-blast-radius change — no rename across `src/cli.ts`, no test rewrites except where the new event is referenced.

3. **Existing `'ping'` event renamed to `'manual-ping'`:** The current `SlackEvent` already has `{ type: 'ping'; message: string }`, but its current format `${prefix} ${event.message}` does not match the spec's `Manual ping: <message>` text. The clean fix is a rename: `'ping'` → `'manual-ping'` in three places (`SlackEvent`, `formatMessage`, `ProjectConfigSchema`'s `SlackEventSchema` enum), plus update this repo's `.dstack.yml` `notifications.slack.events` list.

4. **`HookInput.tool_name` retained alongside `message`:** Plan 3 had `tool_name` as the only Notification field. We add `message?: string` and keep `tool_name?: string` on the `HookInput` interface so a future-Claude-Code reverting wouldn't NPE. Cost: one type field. Benefit: regression-proof.

5. **`/dstack:ping` exit semantics:** Always exit 0 unless the input is fundamentally invalid (empty stdin, not in a git repo). A Slack POST failure logs to `~/.dstack/logs/slack.log` and exits 0 — manual ping is fire-and-forget; the user shouldn't see a terminal error for a transient network blip.

6. **`init-cli.js` placement:** Entry point lives at `src/init-cli.ts` (top-level), not `src/init/init-cli.ts`. The build copies `src/X.ts` → `hooks/dist/X.js`, so a top-level source file matches the path `commands/init.md` already calls (`hooks/dist/init-cli.js`). Library stays at `src/init/infer.ts`; only the CLI wrapper is new.

7. **Coverage thresholds enforced locally only:** No GitHub Actions wiring in this plan. `npm run test:coverage` is a developer-runnable script. CI integration is captured in `KNOWN-FOLLOWUPS.md` for a later plan.

8. **`commands/start-task.md` drops EnterWorktree entirely:** Per spec decision §11.6. Bash-only path is canonical. No "either/or" guidance.

---

## Out of scope for THIS plan

- Metarelay integration (Plan 4b)
- `cli.ts ship-notify` subcommand / postPushSuccess Slack from `/dstack:ship` (Plan 4b)
- Stop hook transcript parsing for "Last: \<truncated>" (Plan 4b)
- `pr-review` regex broadening (deferred indefinitely; tracked in `KNOWN-FOLLOWUPS.md`)
- CI workflow for `npm run test:coverage` (no plan owner yet; tracked in `KNOWN-FOLLOWUPS.md`)
- Bidirectional Slack reply (Plan 4b)

---

## File Structure (this plan creates or modifies)

```
dstack/
├── src/
│   ├── init-cli.ts                 [Task 5] CREATE — top-level CLI for inference
│   ├── init-cli.test.ts            [Task 5] CREATE
│   ├── cli.ts                      [Tasks 1, 2, 4] MODIFY — schema typing, message field, ping subcommand
│   ├── cli.test.ts                 [Tasks 1, 2, 4] MODIFY
│   ├── config/
│   │   ├── project.ts              [Tasks 1, 3] MODIFY — string[] schema, manual-ping enum
│   │   └── project.test.ts         [Tasks 1, 3] MODIFY
│   ├── gates/
│   │   ├── pre-commit.ts           [Task 1] MODIFY — runCommand signature
│   │   ├── pre-commit.test.ts      [Task 1] MODIFY
│   │   ├── pre-push.ts             [Task 1] MODIFY — runSonar signature
│   │   └── pre-push.test.ts        [Task 1] MODIFY
│   └── notify/
│       ├── format.ts               [Tasks 2, 3] MODIFY — permission-needed message field, manual-ping event
│       └── format.test.ts          [Tasks 2, 3] MODIFY
├── commands/
│   ├── init.md                     [Task 5] MODIFY — drop fallback note
│   ├── ping.md                     [Task 4] MODIFY — single-quoted heredoc to ping subcommand
│   ├── start-task.md               [Task 7] MODIFY — bash-only worktree
│   └── .gitkeep                    [Task 7] DELETE
├── hooks/
│   └── .gitkeep                    [Task 7] DELETE
├── templates/
│   └── .gitkeep                    [Task 7] DELETE
├── docs/
│   └── KNOWN-FOLLOWUPS.md          [Task 8] CREATE
├── package.json                    [Task 6] MODIFY — coverage dep + script
├── vitest.config.ts                [Task 6] MODIFY — thresholds
├── .dstack.yml                     [Tasks 1, 3] MODIFY — array form, manual-ping event name
└── tsconfig.json                   [Task 5] no change (top-level src files compile by default)
```

---

## Phase A: Schema + Correctness (Tasks 1–2)

### Task 1: `string[]` schema migration for command fields

**Files:**
- Modify: `src/config/project.ts:25-27`, `src/config/project.ts:33-39`
- Modify: `src/config/project.test.ts`
- Modify: `src/cli.ts:140-146` (preCommit `runCommand`), `src/cli.ts:164-168` (prePush `runSonar`)
- Modify: `src/cli.test.ts`
- Modify: `src/gates/pre-commit.ts` (runCommand parameter type)
- Modify: `src/gates/pre-commit.test.ts`
- Modify: `src/gates/pre-push.ts` (runSonar parameter type)
- Modify: `src/gates/pre-push.test.ts`
- Modify: `.dstack.yml` (this repo's own config)

- [ ] **Step 1: Write failing schema tests**

In `src/config/project.test.ts`, add:

```ts
describe('command field schema migration', () => {
  it('accepts array form for lint/build/test', () => {
    const yaml = `
version: 1
respect_metaswarm: false
git: { baseBranch: main }
gates:
  entry: { enabled: true }
  preCommit:
    enabled: true
    lint: ["npm", "run", "lint"]
    build: ["npm", "run", "build"]
    test: ["npm", "test"]
  prePush:
    enabled: true
    sonarqube:
      enabled: false
      command: ["sonar-scanner", "-Dsonar.projectKey=foo"]
notifications:
  slack:
    enabled: false
    events: []
`;
    const result = parseProjectConfig(yaml);
    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') {
      expect(result.config.gates.preCommit.lint).toEqual(['npm', 'run', 'lint']);
      expect(result.config.gates.prePush.sonarqube.command).toEqual([
        'sonar-scanner',
        '-Dsonar.projectKey=foo',
      ]);
    }
  });

  it('rejects string form for lint with a clear error', () => {
    const yaml = `
version: 1
respect_metaswarm: false
git: { baseBranch: main }
gates:
  entry: { enabled: true }
  preCommit:
    enabled: true
    lint: "npm run lint"
  prePush: { enabled: true }
notifications:
  slack: { enabled: false, events: [] }
`;
    const result = parseProjectConfig(yaml);
    expect(result.kind).toBe('invalid');
    if (result.kind === 'invalid') {
      expect(result.message).toMatch(/array of argv strings/i);
    }
  });

  it('rejects empty array for lint', () => {
    const yaml = `
version: 1
respect_metaswarm: false
git: { baseBranch: main }
gates:
  entry: { enabled: true }
  preCommit: { enabled: true, lint: [] }
  prePush: { enabled: true }
notifications:
  slack: { enabled: false, events: [] }
`;
    const result = parseProjectConfig(yaml);
    expect(result.kind).toBe('invalid');
  });

  it('accepts null for lint', () => {
    const yaml = `
version: 1
respect_metaswarm: false
git: { baseBranch: main }
gates:
  entry: { enabled: true }
  preCommit: { enabled: true, lint: null }
  prePush: { enabled: true }
notifications:
  slack: { enabled: false, events: [] }
`;
    const result = parseProjectConfig(yaml);
    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') {
      expect(result.config.gates.preCommit.lint).toBeNull();
    }
  });
});
```

- [ ] **Step 2: Run tests, verify they fail**

Run: `npx vitest run src/config/project.test.ts`
Expected: 4 new tests fail (current schema accepts `string`, rejects `string[]`).

- [ ] **Step 3: Update schema in `src/config/project.ts`**

Replace lines 25-27 and 33-39:

```ts
const argvSchema = z
  .array(z.string())
  .min(1, 'must be a non-empty array of argv strings, e.g., ["npm","run","lint"]');

// ...

      preCommit: z.object({
        enabled: z.boolean(),
        lint: argvSchema.nullable().optional(),
        build: argvSchema.nullable().optional(),
        test: argvSchema.nullable().optional(),
      }),
      prePush: z.object({
        enabled: z.boolean(),
        bypassMinDiffLines: z.number().int().nonnegative().default(10),
        codeReviewer: z.object({ enabled: z.boolean() }).default({ enabled: true }),
        sonarqube: z
          .object({
            enabled: z.boolean(),
            minDiffLines: z.number().int().nonnegative().default(200),
            command: argvSchema.default(['sonar-scanner']),
          })
          .default({ enabled: false, minDiffLines: 200, command: ['sonar-scanner'] }),
        // ... rest unchanged
```

(`argvSchema` is defined once near the top, reused for all four fields.)

- [ ] **Step 4: Run schema tests, verify they pass**

Run: `npx vitest run src/config/project.test.ts`
Expected: all schema tests pass; the 4 new tests in particular.

- [ ] **Step 5: Update `runCommand` callsites in `src/cli.ts`**

Lines 140-146:

```ts
runCommand: async (argv) => {
  const [head, ...rest] = argv;
  if (!head) return { ok: false, stdout: '', stderr: 'empty command' };
  const r = await run(head, rest, { cwd: wt.path });
  return { ok: r.ok, stdout: r.stdout, stderr: r.stderr };
},
```

Lines 164-168 (`runSonar`):

```ts
runSonar: async (argv, root) => {
  const [head, ...rest] = argv;
  if (!head) return { ok: false, criticalIssues: [] };
  const r = await run(head, rest, { cwd: root });
  const critical = r.stdout
  // ... rest of existing parsing logic unchanged
```

- [ ] **Step 6: Update gate signatures**

In `src/gates/pre-commit.ts`, change the `runCommand` parameter type:

```ts
// before:
runCommand: (cmd: string) => Promise<{ ok: boolean; stdout: string; stderr: string }>;
// after:
runCommand: (argv: string[]) => Promise<{ ok: boolean; stdout: string; stderr: string }>;
```

Update all internal callers: any place that passes `lint`/`build`/`test` to `runCommand` now passes an array directly. The schema guarantees `string[] | null`; null check stays the same.

In `src/gates/pre-push.ts`, change the `runSonar` parameter type:

```ts
// before:
runSonar: (cmd: string, root: string) => Promise<{ ok: boolean; criticalIssues: string[] }>;
// after:
runSonar: (argv: string[], root: string) => Promise<{ ok: boolean; criticalIssues: string[] }>;
```

- [ ] **Step 7: Update gate tests**

In `src/gates/pre-commit.test.ts` and `src/gates/pre-push.test.ts`, replace any string fixtures with arrays. Example transformation:

```ts
// before:
const projectConfig = {
  gates: {
    preCommit: { enabled: true, lint: 'npm run lint', build: null, test: null },
  },
};
// after:
const projectConfig = {
  gates: {
    preCommit: { enabled: true, lint: ['npm', 'run', 'lint'], build: null, test: null },
  },
};
```

Mock `runCommand` accepts `string[]`:

```ts
// before:
runCommand: vi.fn().mockResolvedValue({ ok: true, stdout: '', stderr: '' }),
// after — same shape, but assertions now check argv arrays
expect(runCommand).toHaveBeenCalledWith(['npm', 'run', 'lint']);
```

- [ ] **Step 8: Update `src/cli.test.ts`**

Find any test fixture using string forms for command fields. Convert to arrays.

- [ ] **Step 9: Migrate this repo's own `.dstack.yml`**

Replace lines 13-17:

```yaml
preCommit:
    enabled: true
    lint: ["npm", "run", "lint"]
    build: ["npm", "run", "build"]
    test: ["npm", "test"]
```

And line 26:

```yaml
sonarqube:
      enabled: false
      minDiffLines: 200
      command: ["sonar-scanner"]
```

- [ ] **Step 10: Run full test suite**

Run: `npm test`
Expected: all tests pass (131 from Plan 3 baseline + 4 new schema tests = 135).

- [ ] **Step 11: Run typecheck**

Run: `npm run typecheck`
Expected: 0 errors. The new `argv: string[]` types must propagate cleanly through `gates/` and `cli.ts`.

- [ ] **Step 12: Build and verify hooks/dist sync**

Run: `npm run build && git status --short`
Expected: changes in both `dist/` (gitignored) and `hooks/dist/` (committed). Stage `hooks/dist/`.

- [ ] **Step 13: Commit**

```bash
git add src/config/project.ts src/config/project.test.ts \
        src/cli.ts src/cli.test.ts \
        src/gates/pre-commit.ts src/gates/pre-commit.test.ts \
        src/gates/pre-push.ts src/gates/pre-push.test.ts \
        .dstack.yml hooks/dist/
git commit -m "feat(config): hard cutover gates command fields to string[]"
```

- [ ] **Step 14: Spec compliance review** — dispatch a fresh subagent with the spec §3 and the diff. Subagent must verify: zod schema rejects strings; `runCommand` no longer calls `.split(/\s+/)` anywhere; this repo's `.dstack.yml` uses array form. Address blockers; iterate.

- [ ] **Step 15: Code quality review** — dispatch a fresh subagent. Subagent must verify: no dead code from string-handling left behind; gate test fixtures consistently use arrays; type signatures match spec §3. Address blockers; iterate.

---

### Task 2: Notification handler reads `message` field

**Files:**
- Modify: `src/cli.ts:20-30` (HookInput interface), `src/cli.ts:199-204` (handleNotification)
- Modify: `src/cli.test.ts`
- Modify: `src/notify/format.ts:39-44` (SlackEvent), `src/notify/format.ts:46-58` (formatMessage)
- Modify: `src/notify/format.test.ts`

- [ ] **Step 1: Write failing format test**

In `src/notify/format.test.ts`, replace any test for the `notification` event:

```ts
it('formats notification with message field', () => {
  const ctx: SessionContext = {
    repo: 'foo',
    branch: 'bar',
    shortSid: 'abc123',
    fullSid: 'abc123def',
  };
  const msg = formatMessage(
    { type: 'notification', message: 'Claude wants to use Bash' },
    ctx,
  );
  expect(msg).toBe('[foo/bar/sabc123] Permission needed: Claude wants to use Bash');
});
```

- [ ] **Step 2: Run format tests, verify the rewrite test fails**

Run: `npx vitest run src/notify/format.test.ts`
Expected: new test fails because the discriminated union still has `tool: string`.

- [ ] **Step 3: Update `SlackEvent` in `src/notify/format.ts:39-44`**

```ts
export type SlackEvent =
  | { type: 'notification'; message: string }
  | { type: 'stop' }
  | { type: 'prePushFail'; reason: string }
  | { type: 'postPushSuccess'; prUrl: string | null }
  | { type: 'manual-ping'; message: string };
```

(The `'ping'` rename to `'manual-ping'` lands here too; Task 3 covers the schema enum and format change. We do the union shift now to avoid double-touching the file.)

- [ ] **Step 4: Update `formatMessage` notification case**

In `src/notify/format.ts:46-58`:

```ts
case 'notification':
  return `${prefix} Permission needed: ${event.message}`;
```

(Leave `case 'manual-ping'` as a placeholder returning `${prefix} ${event.message}` for now — Task 3 reformats it.)

- [ ] **Step 5: Update `HookInput` in `src/cli.ts:20-30`**

```ts
interface HookInput {
  hook_event_name?: string;
  tool_name?: string;
  message?: string;
  tool_input?: {
    file_path?: string;
    notebook_path?: string;
    command?: string;
  };
  cwd?: string;
  session_id?: string;
}
```

- [ ] **Step 6: Update `handleNotification` in `src/cli.ts:199-204`**

```ts
async function handleNotification(input: HookInput): Promise<GateDecision> {
  const message =
    (typeof input.message === 'string' && input.message.trim()) ||
    'permission needed';
  await fireSlackForHook(input, { type: 'notification', message }, /* throttle */ true);
  return { allow: true };
}
```

- [ ] **Step 7: Update `src/cli.test.ts` notification handler tests**

Find existing tests using `tool_name` for notification. Replace with `message`:

```ts
// before:
const result = await handleNotification({ tool_name: 'Bash', cwd: '/tmp/x' });
// after:
const result = await handleNotification({ message: 'Claude wants to use Bash', cwd: '/tmp/x' });
```

Update the assertion that checks the formatted Slack text accordingly.

- [ ] **Step 8: Run all tests**

Run: `npm test`
Expected: all green.

- [ ] **Step 9: Build and stage**

Run: `npm run build && git add -A`
Expected: `src/`, `hooks/dist/` updated.

- [ ] **Step 10: Commit**

```bash
git commit -m "fix(cli): notification handler reads message field, not tool_name"
```

- [ ] **Step 11: Spec compliance review** — subagent verifies §5 of spec is implemented: HookInput has `message`, `tool_name` retained, SlackEvent rename, formatMessage update.

- [ ] **Step 12: Code quality review** — subagent verifies tests cover empty/missing `message` falling back to `'permission needed'`.

---

## Phase B: Manual Ping Reborn (Tasks 3–4)

### Task 3: `manual-ping` event format + schema enum rename

**Files:**
- Modify: `src/notify/format.ts:46-58` (formatMessage manual-ping case)
- Modify: `src/notify/format.test.ts`
- Modify: `src/config/project.ts` (SlackEventSchema enum)
- Modify: `src/config/project.test.ts`
- Modify: `.dstack.yml` (rename `ping` to `manual-ping` in events list)

- [ ] **Step 1: Write failing format test**

In `src/notify/format.test.ts`:

```ts
it('formats manual-ping with message prefix', () => {
  const ctx: SessionContext = {
    repo: 'foo',
    branch: 'bar',
    shortSid: 'abc123',
    fullSid: 'abc123def',
  };
  const msg = formatMessage(
    { type: 'manual-ping', message: 'help me with auth' },
    ctx,
  );
  expect(msg).toBe('[foo/bar/sabc123] Manual ping: help me with auth');
});
```

- [ ] **Step 2: Run, verify failure**

Run: `npx vitest run src/notify/format.test.ts`
Expected: fails — current placeholder returns `${prefix} ${event.message}` without "Manual ping: ".

- [ ] **Step 3: Update `formatMessage` manual-ping case in `src/notify/format.ts`**

```ts
case 'manual-ping':
  return `${prefix} Manual ping: ${event.message}`;
```

- [ ] **Step 4: Run, verify pass**

Run: `npx vitest run src/notify/format.test.ts`
Expected: pass.

- [ ] **Step 5: Update `SlackEventSchema` enum in `src/config/project.ts`**

```ts
const SlackEventSchema = z.enum([
  'notification',
  'stop',
  'prePushFail',
  'postPushSuccess',
  'manual-ping',
]);
```

- [ ] **Step 6: Add schema test**

In `src/config/project.test.ts`:

```ts
it('accepts manual-ping in notifications.slack.events', () => {
  const yaml = `
version: 1
respect_metaswarm: false
git: { baseBranch: main }
gates:
  entry: { enabled: true }
  preCommit: { enabled: true }
  prePush: { enabled: true }
notifications:
  slack:
    enabled: true
    events: [manual-ping, stop]
`;
  const result = parseProjectConfig(yaml);
  expect(result.kind).toBe('ok');
});

it('rejects legacy "ping" event name', () => {
  const yaml = `
version: 1
respect_metaswarm: false
git: { baseBranch: main }
gates:
  entry: { enabled: true }
  preCommit: { enabled: true }
  prePush: { enabled: true }
notifications:
  slack: { enabled: true, events: [ping] }
`;
  const result = parseProjectConfig(yaml);
  expect(result.kind).toBe('invalid');
});
```

- [ ] **Step 7: Run, verify pass**

Run: `npx vitest run src/config/project.test.ts`
Expected: all green.

- [ ] **Step 8: Migrate this repo's `.dstack.yml`**

Change the events list:

```yaml
notifications:
  slack:
    enabled: true
    events: [notification, stop, prePushFail, postPushSuccess, manual-ping]
```

- [ ] **Step 9: Run full suite**

Run: `npm test`
Expected: all green.

- [ ] **Step 10: Build, stage**

Run: `npm run build && git add -A`

- [ ] **Step 11: Commit**

```bash
git commit -m "feat(notify): rename ping event to manual-ping with explicit message prefix"
```

- [ ] **Step 12: Spec compliance review** — verifies spec §4.3 (event format) and §11.7 (rationale) are honored.

- [ ] **Step 13: Code quality review** — verifies no stale `'ping'` references remain in src/.

---

### Task 4: `cli.ts ping` subcommand + `commands/ping.md` rewrite

**Files:**
- Modify: `src/cli.ts` (add `ping` subcommand handler + dispatcher branch)
- Modify: `src/cli.test.ts` (new test cases)
- Modify: `commands/ping.md` (new body)

- [ ] **Step 1: Write failing tests**

In `src/cli.test.ts`, add a `describe` block:

```ts
describe('ping subcommand', () => {
  beforeEach(() => {
    vi.spyOn(process, 'cwd').mockReturnValue('/tmp/test-repo');
  });

  it('reads message from stdin and posts to Slack', async () => {
    const sendSpy = vi.spyOn(slackModule, 'sendSlack').mockResolvedValue({ ok: true });
    const stdin = 'help me with auth\n';
    const exitCode = await runPingSubcommand({ stdin, cwd: '/tmp/test-repo' });
    expect(exitCode).toBe(0);
    expect(sendSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('Manual ping: help me with auth'),
      }),
    );
  });

  it('exits 1 with stderr when stdin is empty', async () => {
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const exitCode = await runPingSubcommand({ stdin: '', cwd: '/tmp/test-repo' });
    expect(exitCode).toBe(1);
    expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining('empty message'));
  });

  it('exits 1 with stderr when cwd is not a git repo', async () => {
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    // Mock getWorktreeRoot to return notInRepo
    vi.spyOn(gitModule, 'getWorktreeRoot').mockResolvedValue({ kind: 'notInRepo' });
    const exitCode = await runPingSubcommand({ stdin: 'hi', cwd: '/tmp/not-a-repo' });
    expect(exitCode).toBe(1);
    expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining('not in a git repo'));
  });

  it('exits 0 even when Slack post fails (logs to slack.log)', async () => {
    vi.spyOn(slackModule, 'sendSlack').mockResolvedValue({
      ok: false,
      reason: 'http 503',
    });
    const exitCode = await runPingSubcommand({ stdin: 'hi', cwd: '/tmp/test-repo' });
    expect(exitCode).toBe(0); // failure logged, not surfaced
  });

  it('preserves shell-injection probe text verbatim', async () => {
    const sendSpy = vi.spyOn(slackModule, 'sendSlack').mockResolvedValue({ ok: true });
    const probe = 'help me with $(echo pwned)';
    await runPingSubcommand({ stdin: probe, cwd: '/tmp/test-repo' });
    expect(sendSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('Manual ping: help me with $(echo pwned)'),
      }),
    );
  });
});
```

(The exact mock import paths and `runPingSubcommand` signature will be defined in step 3. The above is the contract the tests pin down.)

- [ ] **Step 2: Run, verify failure**

Run: `npx vitest run src/cli.test.ts -t ping`
Expected: 5 new tests fail — `runPingSubcommand` doesn't exist.

- [ ] **Step 3: Implement `runPingSubcommand` in `src/cli.ts`**

Add new exported function:

```ts
export interface PingSubcommandInputs {
  stdin: string;
  cwd: string;
}

export async function runPingSubcommand(inputs: PingSubcommandInputs): Promise<number> {
  const message = inputs.stdin.trim();
  if (!message) {
    process.stderr.write('dstack ping: empty message\n');
    return 1;
  }

  const wt = await getWorktreeRoot(inputs.cwd);
  if (wt.kind !== 'inRepo') {
    process.stderr.write('dstack ping: not in a git repo\n');
    return 1;
  }

  const branch =
    (await run('git', ['branch', '--show-current'], { cwd: wt.path })).stdout.trim() ||
    'HEAD';
  const ctx = buildSessionContext({ repoRoot: wt.path, branch, env: process.env });
  const text = formatMessage({ type: 'manual-ping', message }, ctx);

  const home = homedir();
  const globalCfgRes = loadGlobalConfigFromDisk(home);
  const webhookUrl =
    globalCfgRes.kind === 'ok' && globalCfgRes.config.slack
      ? globalCfgRes.config.slack.webhookUrl
      : null;

  await sendSlack({
    webhookUrl,
    message: text,
    fullSid: ctx.fullSid,
    homeDir: home,
    // No throttle — manual ping always sends.
  });
  return 0;
}
```

Key invariants encoded in the function:
- No throttle (no `throttleWindowSeconds` field passed).
- Slack failure does not flip the return code; `sendSlack` already logs.
- Empty stdin and non-git-repo are the only exit-1 paths.

- [ ] **Step 4: Wire into the CLI dispatcher (the bottom of `src/cli.ts`)**

Find the existing argv-based dispatcher (likely matching `process.argv[2]` against hook names). Add a `case 'ping':` branch:

```ts
async function main(): Promise<void> {
  const subcommand = process.argv[2];

  if (subcommand === 'ping') {
    const stdin = readStdin();
    const exitCode = await runPingSubcommand({ stdin, cwd: process.cwd() });
    process.exit(exitCode);
  }

  // ... existing routing for hook names (pre-edit, pre-bash, on-stop, on-notification)
  // unchanged below this point
}
```

Confirm `readStdin()` returns a string and handles empty input gracefully (it does — `readFileSync(0, 'utf8')`).

- [ ] **Step 5: Run, verify pass**

Run: `npx vitest run src/cli.test.ts -t ping`
Expected: all 5 ping tests pass.

- [ ] **Step 6: Rewrite `commands/ping.md`**

Replace entire body (keeping the frontmatter):

````markdown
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
````

- [ ] **Step 7: Run full test suite**

Run: `npm test`
Expected: all green (135 + 5 ping = 140 tests).

- [ ] **Step 8: Build and stage**

Run: `npm run build && git add -A`

- [ ] **Step 9: Commit**

```bash
git commit -m "feat(cli): ping subcommand reads stdin, immune to shell injection"
```

- [ ] **Step 10: Spec compliance review** — subagent verifies spec §4 (CLI contract, stdin reading, exit semantics, format text). Address blockers.

- [ ] **Step 11: Code quality review** — subagent verifies the shell-injection probe test exists and passes; the heredoc in `commands/ping.md` uses single-quoted `'EOF'`; no double-quote variant snuck in.

---

## Phase C: init-cli Completion (Task 5)

### Task 5: `src/init-cli.ts` entry point + `commands/init.md` cleanup

**Files:**
- Create: `src/init-cli.ts`
- Create: `src/init-cli.test.ts`
- Modify: `commands/init.md` (drop fallback note at line 19)

- [ ] **Step 1: Write failing tests**

Create `src/init-cli.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { realpathSync } from 'node:fs';
import { run } from './utils/run.js';

const CLI_PATH = join(__dirname, '..', 'dist', 'init-cli.js');

function makeFixtureRepo(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'dstack-init-cli-')));
  mkdirSync(join(root, '.git'));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'fixture' }));
  return root;
}

describe('init-cli', () => {
  it('prints JSON InferenceResult on `infer <repo>`', async () => {
    const repo = makeFixtureRepo();
    const result = await run('node', [CLI_PATH, 'infer', repo]);
    expect(result.ok).toBe(true);
    const json = JSON.parse(result.stdout);
    expect(json).toHaveProperty('detected');
    expect(json).toHaveProperty('draftConfig');
    expect(json.detected).toHaveProperty('stacks');
  });

  it('uses cwd when no repo argument', async () => {
    const repo = makeFixtureRepo();
    const result = await run('node', [CLI_PATH, 'infer'], { cwd: repo });
    expect(result.ok).toBe(true);
    const json = JSON.parse(result.stdout);
    expect(json.detected).toHaveProperty('stacks');
  });

  it('exits 1 with usage error on missing subcommand', async () => {
    const result = await run('node', [CLI_PATH]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toMatch(/usage:/i);
    }
  });

  it('exits 1 with usage error on unknown subcommand', async () => {
    const result = await run('node', [CLI_PATH, 'frobulate']);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toMatch(/usage:|unknown/i);
    }
  });
});
```

- [ ] **Step 2: Run, verify failure**

Run: `npm run build && npx vitest run src/init-cli.test.ts`
Expected: `dist/init-cli.js` doesn't exist; tests fail with ENOENT.

- [ ] **Step 3: Create `src/init-cli.ts`**

```ts
#!/usr/bin/env node
import { resolve } from 'node:path';
import { inferFromRepo } from './init/infer.js';

function usage(): void {
  process.stderr.write('init-cli: usage: init-cli infer [<repo-path>]\n');
}

async function main(): Promise<number> {
  const [, , subcommand, repoArg] = process.argv;

  if (!subcommand) {
    usage();
    return 1;
  }

  if (subcommand !== 'infer') {
    process.stderr.write(`init-cli: unknown subcommand "${subcommand}"\n`);
    usage();
    return 1;
  }

  try {
    const repo = resolve(repoArg ?? process.cwd());
    const result = inferFromRepo(repo);
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    return 0;
  } catch (err) {
    process.stderr.write(`init-cli: ${(err as Error).message}\n`);
    return 1;
  }
}

main().then((code) => process.exit(code));
```

- [ ] **Step 4: Build and run tests**

Run: `npm run build && npx vitest run src/init-cli.test.ts`
Expected: all 4 tests pass.

- [ ] **Step 5: Update `commands/init.md`**

In `commands/init.md`, find lines 18-21 (the fallback note starting with `> If init-cli.js does not yet exist...`). Delete that block entirely. The reference to `node ${CLAUDE_PLUGIN_ROOT}/hooks/dist/init-cli.js infer` on line 14 stays.

- [ ] **Step 6: Run full test suite**

Run: `npm test`
Expected: all green (140 + 4 init-cli = 144 tests).

- [ ] **Step 7: Verify build artifacts in `hooks/dist/`**

Run: `ls hooks/dist/init-cli.js && ls hooks/dist/init/infer.js`
Expected: both files exist.

- [ ] **Step 8: Stage everything including `hooks/dist/`**

Run: `git add -A`

- [ ] **Step 9: Commit**

```bash
git commit -m "feat(init): add init-cli.ts entry point for /dstack:init inference"
```

- [ ] **Step 10: Spec compliance review** — verifies spec §6 (CLI contract, exit codes, stdout JSON shape, stderr format).

- [ ] **Step 11: Code quality review** — verifies the test fixture cleanup doesn't leak temp dirs (currently relying on OS to clean `tmpdir`; that's acceptable per Plan 1's pattern).

---

## Phase D: Tooling + Trivia (Tasks 6–8)

### Task 6: Coverage tooling

**Files:**
- Modify: `package.json` (devDep + script)
- Modify: `vitest.config.ts` (thresholds)

- [ ] **Step 1: Install `@vitest/coverage-v8`**

Run: `npm install --save-dev @vitest/coverage-v8`
Expected: `package.json` and `package-lock.json` updated; the version pin matches the existing `vitest` major.

- [ ] **Step 2: Add `test:coverage` script to `package.json`**

In the `scripts` block, add:

```json
"test:coverage": "vitest run --coverage"
```

- [ ] **Step 3: Update `vitest.config.ts`**

Replace existing config:

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/init/__fixtures__/**'],
      thresholds: {
        'src/gates/**': {
          lines: 85,
          functions: 85,
          statements: 85,
          branches: 85,
        },
        'src/config/**': {
          lines: 85,
          functions: 85,
          statements: 85,
          branches: 85,
        },
      },
    },
  },
});
```

- [ ] **Step 4: Run coverage**

Run: `npm run test:coverage`
Expected: all tests pass; coverage report shows ≥85% on `src/gates/**` and `src/config/**`. If thresholds fail, add tests until they pass — do NOT lower the thresholds.

- [ ] **Step 5: Verify threshold enforcement (negative test)**

Temporarily remove a function body in `src/gates/entry.ts` (e.g., make `decideEntryGate` return `{ allow: true }` unconditionally). Run `npm run test:coverage`. Expected: vitest reports threshold violation for `src/gates/**`. Restore the original code.

This step is a manual one-time check — don't commit the breakage. Just confirm the wiring works.

- [ ] **Step 6: Stage**

Run: `git add package.json package-lock.json vitest.config.ts`

- [ ] **Step 7: Commit**

```bash
git commit -m "chore(test): wire @vitest/coverage-v8 with 85% thresholds on gates and config"
```

- [ ] **Step 8: Spec compliance review** — verifies spec §7 (per-path thresholds, exact paths, no global threshold).

- [ ] **Step 9: Code quality review** — verifies `package.json` script naming matches existing convention; lockfile is committed.

---

### Task 7: Trivia bundle (start-task.md + .gitkeep)

**Files:**
- Modify: `commands/start-task.md` (Step 3 simplification)
- Delete: `hooks/.gitkeep`, `templates/.gitkeep`, `commands/.gitkeep`

- [ ] **Step 1: Rewrite Step 3 in `commands/start-task.md`**

Locate the existing Step 3 ("Create the worktree" — currently mentions EnterWorktree as preferred). Replace with:

````markdown
## Step 3: Create the worktree

Use `git worktree add` directly so paths match the `dstack/<slug>` branch convention:

```bash
mkdir -p .worktrees
git worktree add ".worktrees/<slug>" -b "dstack/<slug>"
```

Where `<slug>` is the slug from Step 2 (without the `dstack/` prefix).

Confirm the worktree was created. If creation fails, abort with the error.
````

(Drop the entire EnterWorktree paragraph and the "fall back to" qualifier — bash is now the only path.)

- [ ] **Step 2: Delete stale `.gitkeep` files**

```bash
rm hooks/.gitkeep templates/.gitkeep commands/.gitkeep
```

- [ ] **Step 3: Verify directories still exist with content**

Run: `ls hooks/ templates/ commands/`
Expected: each directory has real files (no `.gitkeep`).

- [ ] **Step 4: Stage**

Run: `git add -A`
Expected: 1 modified file (`start-task.md`), 3 deleted files.

- [ ] **Step 5: Commit**

```bash
git commit -m "chore: simplify start-task.md and drop stale .gitkeep markers"
```

- [ ] **Step 6: Spec compliance review** — verifies spec §8.1 (bash-only, EnterWorktree paragraph deleted) and §8.2 (all three .gitkeep gone).

- [ ] **Step 7: Code quality review** — verifies `commands/start-task.md` is internally consistent (no orphan references to EnterWorktree elsewhere in the file).

---

### Task 8: `docs/KNOWN-FOLLOWUPS.md`

**Files:**
- Create: `docs/KNOWN-FOLLOWUPS.md`

- [ ] **Step 1: Create the file with full content**

```markdown
# Known Follow-ups

Items considered and consciously deferred. Each entry: what, why deferred, where to pick up.

## Deferred to Plan 4b (metarelay)

### `cli.ts ship-notify` subcommand
- **What:** postPushSuccess Slack ping on successful `/dstack:ship`.
- **Why deferred:** Feature-shaped, wants its own design conversation alongside metarelay's bidirectional reply (which routes Slack threads back into the originating session via `RemoteTrigger`).
- **Pick up:** Plan 4b spec, "Notification model extensions" section.

### Stop hook transcript parsing for "Last: <truncated>"
- **What:** Plan 3 spec called for the Stop event's Slack message to include the last few lines of Claude's transcript (e.g., `[<sid>] Idle. Last: "<truncated 80c>"`). Plan 3 shipped without it; current message is `[<sid>] Idle. Awaiting input.`
- **Why deferred:** Requires reading Claude Code's transcript JSONL format from `transcript_path`. We haven't reverse-engineered the message-shape envelope and didn't want to block Plan 3 on it.
- **Pick up:** Plan 4b or later.

## Deferred indefinitely (revisit on real failure)

### `pr-review` regex broadening
- **What:** `/^##\s+Critical Issues\s+\((\d+)\s+found\)/m` in `src/adapters/pr-review.ts:12` is strict — it expects exactly the literal "## Critical Issues (N found)" header.
- **Why deferred:** No recorded mismatch. Speculative broadening risks regressing the current format. The `unparseable` discriminator already returns `result.stdout.slice(-500)` so a real failure surfaces with diagnostic context.
- **Pick up:** When an `unparseable` shows up in `~/.dstack/logs/` or in a real `/dstack:ship` failure mode.

## Infrastructure (no plan owner yet)

### Wire `npm run test:coverage` into CI
- **What:** Plan 4a configured per-path 85% thresholds locally. No CI workflow runs them.
- **Why deferred:** No GitHub Actions exists yet for the dstack repo.
- **Pick up:** When the dstack repo gets a CI workflow. The threshold definition in `vitest.config.ts` is portable — CI just needs to run `npm run test:coverage`.
```

- [ ] **Step 2: Commit**

```bash
git add docs/KNOWN-FOLLOWUPS.md
git commit -m "docs: add KNOWN-FOLLOWUPS.md as durable home for deferred items"
```

- [ ] **Step 3: Spec compliance review** — verifies all four sections from spec §8.3 are present.

- [ ] **Step 4: Code quality review** — verifies the doc points to specific file:line references where applicable; no broken cross-doc references.

---

## Phase E: Smoke + Tag (Task 9)

### Task 9: Manual smoke tests + tag `v0.4.0-cleanup`

**This task is run by the user, not a subagent.** The controller (you) prepares the environment and the user works through the checklist.

- [ ] **Step 1: Reinstall the plugin from this branch**

In Claude Code:

```
/plugin marketplace remove dominicoconnor
/plugin marketplace add /Users/dominicoconnor/projects/dstack
/plugin install dstack
/reload-plugins
```

Restart Claude Code so the new hooks load.

- [ ] **Step 2: Smoke checklist (from spec §9)**

Run each test, confirm expected outcome:

1. **Schema migration** — Edit a test repo's `.dstack.yml`, set `gates.preCommit.lint: "npm run lint"` (string form). Trigger any pre-commit gate. Expected: clear zod error message about argv array form.

2. **Quoted args round-trip** — In a test repo's `.dstack.yml`, set `gates.preCommit.test: ["pytest", "-k", "name with spaces"]`. Trigger pre-commit gate. Expected: pytest receives `-k` and `name with spaces` as separate argv entries (not split on the space).

3. **`/dstack:ping` shell-injection probe** — `/dstack:ping help me with $(echo pwned)` → Slack receives literal text `Manual ping: help me with $(echo pwned)`. Expected: NO `pwned` substitution.

4. **`/dstack:ping` empty input** — `/dstack:ping` (no args). Expected: user-facing error message; nothing posted to Slack.

5. **`/dstack:start-task` path** — `/dstack:start-task foo`. Expected: branch is `dstack/foo`, worktree is at `.worktrees/foo/`, `.dstack/task-meta.json` has `"branch": "dstack/foo"`.

6. **`init-cli.js` round-trip** — From any repo: `node /Users/dominicoconnor/projects/dstack/hooks/dist/init-cli.js infer .`. Expected: exits 0, stdout is JSON parseable as `InferenceResult`.

7. **Coverage threshold** — In dstack repo: temporarily comment out a function in `src/gates/entry.ts`. Run `npm run test:coverage`. Expected: exits non-zero with threshold violation message. Restore code.

8. **Notification field** — Trigger any permission prompt (e.g., ask Claude to write a file). Expected: Slack message reads `Permission needed: <actual prompt text>`, not `unknown`.

- [ ] **Step 3: If all pass, tag**

```bash
cd /Users/dominicoconnor/projects/dstack
git tag -a v0.4.0-cleanup -m "Plan 4a complete: cleanup pass before metarelay"
git tag --list
```

Expected: `v0.1.0-foundation`, `v0.2.0-gates`, `v0.3.0-slack`, `v0.4.0-cleanup`.

- [ ] **Step 4: Update task list**

Mark all Plan 4a tasks completed. Plan 4b (metarelay) is the next planning cycle.

---

## Self-Review

This section is the controller's check after the plan lands; it does not require a subagent.

**Spec coverage check:**

| Spec §  | Item                                       | Implemented in |
|---------|--------------------------------------------|----------------|
| §1      | Goals 1-5                                  | Tasks 1-8      |
| §2      | All 8 scope items                          | Tasks 1-8      |
| §3      | Schema migration (string[])                | Task 1         |
| §3      | runCommand callsite changes                | Task 1         |
| §3      | Test changes for schema                    | Task 1         |
| §3      | This repo's .dstack.yml migration          | Task 1, Step 9 |
| §4.1    | stdin via single-quoted heredoc            | Task 4, Step 6 |
| §4.2    | CLI contract (exit codes, stderr format)   | Task 4, Step 3 |
| §4.3    | manual-ping event in SlackEvent            | Task 2, 3      |
| §4.3    | formatMessage manual-ping case             | Task 3         |
| §4.4    | commands/ping.md rewrite                   | Task 4, Step 6 |
| §4.5    | All 5 ping tests                           | Task 4, Step 1 |
| §5      | Notification message field fix             | Task 2         |
| §6      | init-cli.ts contract                       | Task 5         |
| §6      | init.md fallback removal                   | Task 5, Step 5 |
| §6      | init-cli.test.ts                           | Task 5, Step 1 |
| §7      | Coverage tooling                           | Task 6         |
| §8.1    | start-task.md simplification               | Task 7         |
| §8.2    | .gitkeep deletion                          | Task 7         |
| §8.3    | KNOWN-FOLLOWUPS.md                         | Task 8         |
| §9      | Manual smoke tests                         | Task 9         |
| §10     | Sequencing                                 | Phases A–E     |
| §11     | All 8 decisions captured in plan           | Controller decisions |

No gaps.

**Placeholder scan:** No "TODO", "TBD", or "implement later" in this plan.

**Type consistency check:**

- `runCommand` parameter type: `(argv: string[]) => Promise<{ok, stdout, stderr}>` consistent across §3 (T1 step 6), `src/cli.ts` step 5, and `src/gates/pre-commit.ts` callsite.
- `SlackEvent` discriminator stays `type` (not `kind`); `'manual-ping'` event added in T2 step 3, formatted in T3 step 3, validated in schema enum T3 step 5.
- `runPingSubcommand` signature: `({stdin: string, cwd: string}) => Promise<number>` consistent in T4 steps 1 and 3.
- `inferFromRepo(repo: string): InferenceResult` consistent in T5 (already exists in `src/init/infer.ts:45`).

No inconsistencies.

---

## Plan 4a → Plan 4b Handoff

After tagging `v0.4.0-cleanup`:

- Plan 4b spec brainstorming starts fresh: focuses on metarelay adapter + `/dstack:metarelay {status,install,add-handlers,enable,disable}` + bidirectional Slack reply via `RemoteTrigger`.
- The deferred items in `KNOWN-FOLLOWUPS.md` (ship-notify, transcript parsing) get folded into Plan 4b's scope.
- The `pr-review` regex item stays in `KNOWN-FOLLOWUPS.md` until a real failure surfaces.

---

## Execution Handoff

Plan complete and saved to `docs/superpowers/plans/2026-05-07-dstack-cleanup.md`. Two execution options:

**1. Subagent-Driven (recommended)** — Controller dispatches a fresh subagent per task; spec compliance + code quality review subagents run between tasks. Matches Plans 1/2/3.

**2. Inline Execution** — Execute tasks in this session using `superpowers:executing-plans`. Batch execution with checkpoints.

Which approach?

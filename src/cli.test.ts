import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  handleStop,
  resolveNotificationMessage,
  routeHook,
  runPingSubcommand,
  runMetarelayStatus,
  runMetarelayHandlers,
  runMetarelayToggle,
  runShipNotifySubcommand,
} from './cli.js';
import { sendSlack } from './adapters/slack.js';
import { getWorktreeRoot } from './adapters/git.js';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  realpathSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

vi.mock('./adapters/slack.js', async () => {
  const actual = await vi.importActual<typeof import('./adapters/slack.js')>('./adapters/slack.js');
  return {
    ...actual,
    sendSlack: vi.fn().mockResolvedValue({ kind: 'sent' }),
  };
});

vi.mock('./adapters/git.js', async () => {
  const actual = await vi.importActual<typeof import('./adapters/git.js')>('./adapters/git.js');
  return {
    ...actual,
    getWorktreeRoot: vi.fn().mockResolvedValue({ kind: 'inRepo', path: '/tmp/x' }),
  };
});

describe('routeHook', () => {
  const stubs = {
    handlePreEdit: vi.fn().mockResolvedValue({ allow: true }),
    handlePreBash: vi.fn().mockResolvedValue({ allow: true }),
    handleStop: vi.fn().mockResolvedValue({ allow: true }),
    handleNotification: vi.fn().mockResolvedValue({ allow: true }),
  };

  it('routes pre-edit hook to handlePreEdit', async () => {
    await routeHook('pre-edit', { tool_input: { file_path: '/x.ts' } }, stubs);
    expect(stubs.handlePreEdit).toHaveBeenCalled();
  });

  it('routes pre-bash hook to handlePreBash', async () => {
    await routeHook('pre-bash', { tool_input: { command: 'git commit -m x' } }, stubs);
    expect(stubs.handlePreBash).toHaveBeenCalled();
  });

  it('routes on-stop hook to handleStop', async () => {
    await routeHook('on-stop', {}, stubs);
    expect(stubs.handleStop).toHaveBeenCalled();
  });

  it('routes on-notification hook to handleNotification', async () => {
    await routeHook('on-notification', { message: 'Claude wants to use Bash' }, stubs);
    expect(stubs.handleNotification).toHaveBeenCalled();
  });

  it('returns allow on unknown hook (fail open)', async () => {
    const result = await routeHook('bogus', {}, stubs);
    expect(result.allow).toBe(true);
  });

  it('returns allow when stop handler is invoked with empty input', async () => {
    const result = await routeHook('on-stop', {}, stubs);
    expect(result.allow).toBe(true);
  });
});

describe('resolveNotificationMessage', () => {
  it('returns the message field when present', () => {
    expect(resolveNotificationMessage({ message: 'Claude wants to use Bash' })).toBe(
      'Claude wants to use Bash',
    );
  });

  it('trims surrounding whitespace from message', () => {
    expect(resolveNotificationMessage({ message: '  Claude wants to use Bash  ' })).toBe(
      'Claude wants to use Bash',
    );
  });

  it('falls back to "permission needed" when message is missing', () => {
    expect(resolveNotificationMessage({})).toBe('permission needed');
  });

  it('falls back to "permission needed" when message is empty', () => {
    expect(resolveNotificationMessage({ message: '' })).toBe('permission needed');
  });

  it('falls back to "permission needed" when message is whitespace-only', () => {
    expect(resolveNotificationMessage({ message: '   ' })).toBe('permission needed');
  });

  it('ignores tool_name when message is absent (tool_name is not the source of truth)', () => {
    expect(resolveNotificationMessage({ tool_name: 'Bash' })).toBe('permission needed');
  });
});

describe('ping subcommand', () => {
  beforeEach(() => {
    vi.mocked(sendSlack).mockClear();
    vi.mocked(sendSlack).mockResolvedValue({ kind: 'sent' });
    vi.mocked(getWorktreeRoot).mockClear();
    vi.mocked(getWorktreeRoot).mockResolvedValue({ kind: 'inRepo', path: '/tmp/x' });
  });

  it('reads message from stdin and posts to Slack with manual-ping format', async () => {
    const exitCode = await runPingSubcommand({ stdin: 'help me with auth\n', cwd: '/tmp/x' });
    expect(exitCode).toBe(0);
    const call = vi.mocked(sendSlack).mock.calls[0]?.[0];
    expect(call?.message).toContain('Manual ping: help me with auth');
  });

  it('exits 1 with stderr when stdin is empty', async () => {
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const exitCode = await runPingSubcommand({ stdin: '', cwd: '/tmp/x' });
    expect(exitCode).toBe(1);
    expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining('empty message'));
    stderrSpy.mockRestore();
  });

  it('exits 1 with stderr when cwd is not a git repo', async () => {
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    vi.mocked(getWorktreeRoot).mockResolvedValueOnce({ kind: 'notInRepo' });
    const exitCode = await runPingSubcommand({ stdin: 'hi', cwd: '/tmp/not-a-repo' });
    expect(exitCode).toBe(1);
    expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining('not in a git repo'));
    stderrSpy.mockRestore();
  });

  it('exits 0 even when Slack post fails', async () => {
    vi.mocked(sendSlack).mockResolvedValueOnce({
      kind: 'error',
      message: 'http 503',
    });
    const exitCode = await runPingSubcommand({ stdin: 'hi', cwd: '/tmp/x' });
    expect(exitCode).toBe(0);
  });

  it('preserves shell-injection probe text verbatim', async () => {
    const probe = 'help me with $(echo pwned)';
    await runPingSubcommand({ stdin: probe, cwd: '/tmp/x' });
    const call = vi.mocked(sendSlack).mock.calls[0]?.[0];
    expect(call?.message).toContain('Manual ping: help me with $(echo pwned)');
  });
});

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
    vi.mocked(getWorktreeRoot).mockResolvedValue({ kind: 'inRepo', path: repoDir });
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
    vi.mocked(getWorktreeRoot).mockResolvedValue({ kind: 'inRepo', path: repoDir });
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

  it('preserves comments and key order in .dstack.yml on round-trip', async () => {
    const original = `# Top-level comment about this dstack config
version: 1
git:
  baseBranch: main  # inline comment on baseBranch
gates:
  # Gate config block
  entry: { enabled: true }
  preCommit: { enabled: true }
  prePush: { enabled: false }
notifications:
  slack:
    enabled: false
    events: []
metarelay:
  # User intentionally left this on auto
  compose: auto
`;
    writeFileSync(join(repoDir, '.dstack.yml'), original);
    const exit = await runMetarelayToggle({ action: 'enable', cwd: repoDir });
    expect(exit).toBe(0);
    const after = readFileSync(join(repoDir, '.dstack.yml'), 'utf8');
    expect(after).toContain('# Top-level comment about this dstack config');
    expect(after).toContain('# inline comment on baseBranch');
    expect(after).toContain('# Gate config block');
    expect(after).toContain('# User intentionally left this on auto');
    expect(after).toMatch(/compose:\s*always/);
  });
});

describe('handleStop transcript integration', () => {
  let dir: string;

  beforeEach(() => {
    vi.mocked(sendSlack).mockClear();
    vi.mocked(sendSlack).mockResolvedValue({ kind: 'sent' });
    vi.mocked(getWorktreeRoot).mockClear();
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'dstack-stop-')));
    mkdirSync(join(dir, '.git'));
    writeFileSync(
      join(dir, '.dstack.yml'),
      `version: 1
git: { baseBranch: main }
gates:
  entry: { enabled: true }
  preCommit: { enabled: true }
  prePush: { enabled: false }
notifications:
  slack: { enabled: true, events: [stop] }
metarelay: { compose: auto }
`,
    );
    vi.mocked(getWorktreeRoot).mockResolvedValue({ kind: 'inRepo', path: dir });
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

    const decision = await routeHook(
      'on-stop',
      { hook_event_name: 'Stop', cwd: dir, transcript_path: transcriptPath },
      {
        handlePreEdit: vi.fn(),
        handlePreBash: vi.fn(),
        handleStop,
        handleNotification: vi.fn(),
      },
    );

    expect(decision.allow).toBe(true);
    const call = vi.mocked(sendSlack).mock.calls[0]?.[0];
    expect(call?.message).toContain('Idle. Last: "finished the migration"');
  });

  it('falls back to "Awaiting input." when transcript_path is missing', async () => {
    await routeHook(
      'on-stop',
      { hook_event_name: 'Stop', cwd: dir },
      {
        handlePreEdit: vi.fn(),
        handlePreBash: vi.fn(),
        handleStop,
        handleNotification: vi.fn(),
      },
    );

    const call = vi.mocked(sendSlack).mock.calls[0]?.[0];
    expect(call?.message).toContain('Idle. Awaiting input.');
  });

  it('falls back when transcript file is missing', async () => {
    await routeHook(
      'on-stop',
      { hook_event_name: 'Stop', cwd: dir, transcript_path: '/nonexistent/path.jsonl' },
      {
        handlePreEdit: vi.fn(),
        handlePreBash: vi.fn(),
        handleStop,
        handleNotification: vi.fn(),
      },
    );

    const call = vi.mocked(sendSlack).mock.calls[0]?.[0];
    expect(call?.message).toContain('Idle. Awaiting input.');
  });
});

describe('ship-notify subcommand', () => {
  let homeDir: string;
  let repoDir: string;

  beforeEach(() => {
    vi.mocked(sendSlack).mockClear();
    vi.mocked(sendSlack).mockResolvedValue({ kind: 'sent' });
    vi.mocked(getWorktreeRoot).mockClear();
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
    vi.mocked(getWorktreeRoot).mockResolvedValueOnce({ kind: 'notInRepo' });
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const exit = await runShipNotifySubcommand({ prUrl: null, cwd: '/tmp/x', homeDir });
    expect(exit).toBe(1);
    stderrSpy.mockRestore();
  });

  it('exits 0 even when Slack send fails', async () => {
    vi.mocked(sendSlack).mockResolvedValueOnce({ kind: 'error', message: 'http 503' });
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

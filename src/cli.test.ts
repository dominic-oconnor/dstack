import { describe, it, expect, vi, beforeEach } from 'vitest';
import { resolveNotificationMessage, routeHook, runPingSubcommand } from './cli.js';
import { sendSlack } from './adapters/slack.js';
import { getWorktreeRoot } from './adapters/git.js';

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
    expect(vi.mocked(sendSlack)).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('Manual ping: help me with auth'),
      }),
    );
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
    expect(vi.mocked(sendSlack)).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('Manual ping: help me with $(echo pwned)'),
      }),
    );
  });
});

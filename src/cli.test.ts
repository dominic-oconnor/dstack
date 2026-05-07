import { describe, it, expect, vi, beforeEach } from 'vitest';
import { resolveNotificationMessage, routeHook, runPingSubcommand } from './cli.js';
import * as slackModule from './adapters/slack.js';
import * as gitModule from './adapters/git.js';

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
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it('reads message from stdin and posts to Slack with manual-ping format', async () => {
    const sendSpy = vi.spyOn(slackModule, 'sendSlack').mockResolvedValue({ kind: 'sent' });
    const exitCode = await runPingSubcommand({ stdin: 'help me with auth\n', cwd: process.cwd() });
    expect(exitCode).toBe(0);
    expect(sendSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('Manual ping: help me with auth'),
      }),
    );
  });

  it('exits 1 with stderr when stdin is empty', async () => {
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const exitCode = await runPingSubcommand({ stdin: '', cwd: process.cwd() });
    expect(exitCode).toBe(1);
    expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining('empty message'));
  });

  it('exits 1 with stderr when cwd is not a git repo', async () => {
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    vi.spyOn(gitModule, 'getWorktreeRoot').mockResolvedValue({ kind: 'notInRepo' });
    const exitCode = await runPingSubcommand({ stdin: 'hi', cwd: '/tmp/not-a-repo' });
    expect(exitCode).toBe(1);
    expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining('not in a git repo'));
  });

  it('exits 0 even when Slack post fails', async () => {
    vi.spyOn(slackModule, 'sendSlack').mockResolvedValue({
      kind: 'error',
      message: 'http 503',
    });
    const exitCode = await runPingSubcommand({ stdin: 'hi', cwd: process.cwd() });
    expect(exitCode).toBe(0);
  });

  it('preserves shell-injection probe text verbatim', async () => {
    const sendSpy = vi.spyOn(slackModule, 'sendSlack').mockResolvedValue({ kind: 'sent' });
    const probe = 'help me with $(echo pwned)';
    await runPingSubcommand({ stdin: probe, cwd: process.cwd() });
    expect(sendSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('Manual ping: help me with $(echo pwned)'),
      }),
    );
  });
});

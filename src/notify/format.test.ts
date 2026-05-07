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

  it('formats notification with message field', () => {
    const msg = formatMessage(
      { type: 'notification', message: 'Claude wants to use Bash' },
      ctx,
    );
    expect(msg).toBe('[acme/feat/auth/s2af31e] Permission needed: Claude wants to use Bash');
  });

  it('formats Stop with lastText', () => {
    const msg = formatMessage(
      { type: 'stop', lastText: 'finished the migration' },
      ctx,
    );
    expect(msg).toBe('[acme/feat/auth/s2af31e] Idle. Last: "finished the migration"');
  });

  it('formats Stop with null lastText (fallback)', () => {
    const msg = formatMessage({ type: 'stop', lastText: null }, ctx);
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

  it('formats manual-ping with message prefix', () => {
    const msg = formatMessage({ type: 'manual-ping', message: 'stuck on x' }, ctx);
    expect(msg).toBe('[acme/feat/auth/s2af31e] Manual ping: stuck on x');
  });
});

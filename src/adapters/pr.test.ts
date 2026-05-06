import { describe, it, expect, vi, afterEach } from 'vitest';
import * as runMod from '../utils/run.js';
import { findPRForBranch } from './pr.js';

describe('findPRForBranch', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns null when no PR exists for the branch', async () => {
    vi.spyOn(runMod, 'run').mockResolvedValue({
      ok: false,
      stdout: '',
      stderr: 'no pull requests found',
      exitCode: 1,
      timedOut: false,
      bufferExceeded: false,
      error: 'gh pr view exited 1',
    });
    expect(await findPRForBranch('/tmp/repo', 'feat')).toBeNull();
  });

  it('returns {number, url} when a PR exists', async () => {
    vi.spyOn(runMod, 'run').mockResolvedValue({
      ok: true,
      stdout: '{"number":42,"url":"https://github.com/x/y/pull/42"}',
      stderr: '',
      exitCode: 0,
    });
    expect(await findPRForBranch('/tmp/repo', 'feat')).toEqual({
      number: 42,
      url: 'https://github.com/x/y/pull/42',
    });
  });

  it('returns null when gh outputs malformed JSON (degraded gracefully)', async () => {
    vi.spyOn(runMod, 'run').mockResolvedValue({
      ok: true,
      stdout: 'not json',
      stderr: '',
      exitCode: 0,
    });
    expect(await findPRForBranch('/tmp/repo', 'feat')).toBeNull();
  });
});

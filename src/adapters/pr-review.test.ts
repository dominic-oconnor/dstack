import { describe, it, expect, vi, afterEach } from 'vitest';
import * as runMod from '../utils/run.js';
import { runPrReview } from './pr-review.js';

describe('runPrReview', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns approved when "Critical Issues (0 found)"', async () => {
    vi.spyOn(runMod, 'run').mockResolvedValue({
      ok: true,
      stdout: `# PR Review Summary

## Critical Issues (0 found)

## Important Issues (2 found)
- code-reviewer: Missing test [src/foo.ts:42]
- comment-analyzer: Outdated comment [src/bar.ts:1]

## Suggestions (5 found)
- ...
`,
      stderr: '',
      exitCode: 0,
    });
    const result = await runPrReview('/tmp/repo');
    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') {
      expect(result.verdict).toBe('approved');
      expect(result.blockers).toEqual([]);
    }
  });

  it('returns blocker with surfaced critical issues when count > 0', async () => {
    vi.spyOn(runMod, 'run').mockResolvedValue({
      ok: true,
      stdout: `## Critical Issues (2 found)
- silent-failure-hunter: Catches ENOENT and silently returns null [src/io.ts:12]
- code-reviewer: SQL injection risk in user-provided sort field [src/api/users.ts:88]

## Important Issues (1 found)
- code-reviewer: Naming nit [src/x.ts:1]
`,
      stderr: '',
      exitCode: 0,
    });
    const result = await runPrReview('/tmp/repo');
    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') {
      expect(result.verdict).toBe('blocker');
      expect(result.blockers).toHaveLength(2);
      expect(result.blockers[0]).toContain('silent-failure-hunter');
      expect(result.blockers[1]).toContain('SQL injection');
    }
  });

  it('returns kind=unparseable when no "Critical Issues" header is found', async () => {
    vi.spyOn(runMod, 'run').mockResolvedValue({
      ok: true,
      stdout: 'reviewer crashed and emitted nothing useful',
      stderr: '',
      exitCode: 0,
    });
    const result = await runPrReview('/tmp/repo');
    expect(result.kind).toBe('unparseable');
  });

  it('returns kind=unavailable when claude binary is missing', async () => {
    vi.spyOn(runMod, 'run').mockResolvedValue({
      ok: false,
      stdout: '',
      stderr: '',
      exitCode: null,
      timedOut: false,
      bufferExceeded: false,
      error: 'spawn claude ENOENT',
    });
    expect((await runPrReview('/tmp/repo')).kind).toBe('unavailable');
  });

  it('returns kind=error when subprocess fails for other reasons', async () => {
    vi.spyOn(runMod, 'run').mockResolvedValue({
      ok: false,
      stdout: '',
      stderr: 'rate limited',
      exitCode: 1,
      timedOut: false,
      bufferExceeded: false,
      error: 'claude exited 1',
    });
    expect((await runPrReview('/tmp/repo')).kind).toBe('error');
  });
});

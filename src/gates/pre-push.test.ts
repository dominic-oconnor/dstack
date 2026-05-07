import { describe, it, expect, vi } from 'vitest';
import { decidePrePushGate, type PrePushContext } from './pre-push.js';

function baseCtx(overrides?: Partial<PrePushContext>): PrePushContext {
  return {
    projectConfig: {
      respect_metaswarm: false,
      git: { baseBranch: 'main' },
      gates: {
        prePush: {
          enabled: true,
          bypassMinDiffLines: 10,
          codeReviewer: { enabled: true },
          sonarqube: { enabled: false, minDiffLines: 200, command: ['sonar-scanner'] },
          coderabbit: { enabled: false, minDiffLines: 200 },
          gtg: { enabled: true },
        },
      },
    },
    repoRoot: '/tmp/repo',
    branch: 'feat',
    env: {},
    latestCommitMessage: 'feat: add thing',
    changeset: { linesChanged: 100, filesChanged: 5 },
    runPrReview: vi.fn().mockResolvedValue({ kind: 'ok', verdict: 'approved', blockers: [] }),
    runSonar: vi.fn(),
    runCoderabbit: vi.fn(),
    findPR: vi.fn().mockResolvedValue(null),
    runGtg: vi.fn(),
    ...overrides,
  };
}

describe('decidePrePushGate', () => {
  it('allows when projectConfig null', async () => {
    const result = await decidePrePushGate({ ...baseCtx(), projectConfig: null });
    expect(result.allow).toBe(true);
  });

  it('allows when respect_metaswarm true', async () => {
    const ctx = baseCtx();
    ctx.projectConfig!.respect_metaswarm = true;
    const result = await decidePrePushGate(ctx);
    expect(result.allow).toBe(true);
    expect(ctx.runPrReview).not.toHaveBeenCalled();
  });

  it('allows via DSTACK_SKIP_PRE_PUSH env var (no checks run)', async () => {
    const ctx = baseCtx({ env: { DSTACK_SKIP_PRE_PUSH: '1' } });
    const result = await decidePrePushGate(ctx);
    expect(result.allow).toBe(true);
    expect(ctx.runPrReview).not.toHaveBeenCalled();
  });

  it('allows via [skip-gate] commit message marker', async () => {
    const ctx = baseCtx({ latestCommitMessage: 'fix typo [skip-gate]' });
    const result = await decidePrePushGate(ctx);
    expect(result.allow).toBe(true);
    expect(ctx.runPrReview).not.toHaveBeenCalled();
  });

  it('allows via small-diff bypass when changeset below bypassMinDiffLines', async () => {
    const ctx = baseCtx({ changeset: { linesChanged: 5, filesChanged: 1 } });
    const result = await decidePrePushGate(ctx);
    expect(result.allow).toBe(true);
    expect(ctx.runPrReview).not.toHaveBeenCalled();
  });

  it('blocks when pr-review returns blocker verdict', async () => {
    const ctx = baseCtx({
      runPrReview: vi.fn().mockResolvedValue({
        kind: 'ok',
        verdict: 'blocker',
        blockers: ['silent-failure-hunter: Catches and ignores ENOENT [src/io.ts:12]'],
      }),
    });
    const result = await decidePrePushGate(ctx);
    expect(result.allow).toBe(false);
    expect(result.reason).toContain('silent-failure-hunter');
  });

  it('treats unparseable pr-review output as fail-open with warning', async () => {
    const ctx = baseCtx({
      runPrReview: vi
        .fn()
        .mockResolvedValue({ kind: 'unparseable', rawTail: 'no critical issues header found' }),
    });
    const result = await decidePrePushGate(ctx);
    expect(result.allow).toBe(true);
    expect(result.reason).toMatch(/pr.review|review/i);
  });

  it('skips pr-review when codeReviewer disabled in config', async () => {
    const ctx = baseCtx();
    ctx.projectConfig!.gates.prePush.codeReviewer.enabled = false;
    const result = await decidePrePushGate(ctx);
    expect(result.allow).toBe(true);
    expect(ctx.runPrReview).not.toHaveBeenCalled();
  });

  it('runs sonarqube only when enabled AND diff >= minDiffLines', async () => {
    const ctxBelow = baseCtx({ changeset: { linesChanged: 100, filesChanged: 1 } });
    ctxBelow.projectConfig!.gates.prePush.sonarqube.enabled = true;
    await decidePrePushGate(ctxBelow);
    expect(ctxBelow.runSonar).not.toHaveBeenCalled();

    const ctxAbove = baseCtx({ changeset: { linesChanged: 300, filesChanged: 5 } });
    ctxAbove.projectConfig!.gates.prePush.sonarqube.enabled = true;
    ctxAbove.runSonar = vi.fn().mockResolvedValue({ ok: true, criticalIssues: [] });
    await decidePrePushGate(ctxAbove);
    expect(ctxAbove.runSonar).toHaveBeenCalledTimes(1);
  });

  it('blocks when sonarqube returns critical issues', async () => {
    const ctx = baseCtx({ changeset: { linesChanged: 300, filesChanged: 5 } });
    ctx.projectConfig!.gates.prePush.sonarqube.enabled = true;
    ctx.runSonar = vi
      .fn()
      .mockResolvedValue({ ok: true, criticalIssues: ['CRIT-1: hardcoded secret'] });
    const result = await decidePrePushGate(ctx);
    expect(result.allow).toBe(false);
    expect(result.reason).toContain('CRIT-1: hardcoded secret');
  });

  it('blocks when gtg returns ACTION_REQUIRED', async () => {
    const ctx = baseCtx();
    ctx.findPR = vi.fn().mockResolvedValue({ number: 42, url: 'https://x/y/pull/42' });
    ctx.runGtg = vi
      .fn()
      .mockResolvedValue({ kind: 'ok', status: 'ACTION_REQUIRED', actionItems: ['Fix CRIT comment'] });
    const result = await decidePrePushGate(ctx);
    expect(result.allow).toBe(false);
    expect(result.reason).toContain('Fix CRIT comment');
  });

  it('skips gtg when no PR exists for branch', async () => {
    const ctx = baseCtx();
    ctx.findPR = vi.fn().mockResolvedValue(null);
    await decidePrePushGate(ctx);
    expect(ctx.runGtg).not.toHaveBeenCalled();
  });

  it('skips gtg when gtg.enabled false in config', async () => {
    const ctx = baseCtx();
    ctx.projectConfig!.gates.prePush.gtg.enabled = false;
    ctx.findPR = vi.fn().mockResolvedValue({ number: 42, url: 'https://x/y/pull/42' });
    await decidePrePushGate(ctx);
    expect(ctx.findPR).not.toHaveBeenCalled();
    expect(ctx.runGtg).not.toHaveBeenCalled();
  });

  it('allows when all configured checks pass', async () => {
    const result = await decidePrePushGate(baseCtx());
    expect(result.allow).toBe(true);
  });
});

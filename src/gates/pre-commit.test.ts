import { describe, it, expect, vi } from 'vitest';
import { decidePreCommitGate } from './pre-commit.js';

describe('decidePreCommitGate', () => {
  const baseProjectConfig = {
    respect_metaswarm: false,
    gates: {
      preCommit: {
        enabled: true,
        lint: ['npm', 'run', 'lint'],
        build: ['npm', 'run', 'build'],
        test: ['npm', 'test'],
      },
    },
  };

  it('allows when projectConfig is null (uninitialized)', async () => {
    const result = await decidePreCommitGate({
      projectConfig: null,
      runCommand: vi.fn(),
      isInRebase: false,
    });
    expect(result.allow).toBe(true);
  });

  it('allows when respect_metaswarm is true (no commands run)', async () => {
    const runCmd = vi.fn();
    const result = await decidePreCommitGate({
      projectConfig: { ...baseProjectConfig, respect_metaswarm: true },
      runCommand: runCmd,
      isInRebase: false,
    });
    expect(result.allow).toBe(true);
    expect(runCmd).not.toHaveBeenCalled();
  });

  it('allows when in a rebase (lets git handle conflict-resolution commits)', async () => {
    const runCmd = vi.fn();
    const result = await decidePreCommitGate({
      projectConfig: baseProjectConfig,
      runCommand: runCmd,
      isInRebase: true,
    });
    expect(result.allow).toBe(true);
    expect(runCmd).not.toHaveBeenCalled();
  });

  it('runs lint, build, test in order; allows when all pass', async () => {
    const runCmd = vi.fn().mockResolvedValue({ ok: true, stdout: '', stderr: '' });
    const result = await decidePreCommitGate({
      projectConfig: baseProjectConfig,
      runCommand: runCmd,
      isInRebase: false,
    });
    expect(result.allow).toBe(true);
    expect(runCmd.mock.calls.map((c: unknown[]) => c[0])).toEqual([
      ['npm', 'run', 'lint'],
      ['npm', 'run', 'build'],
      ['npm', 'test'],
    ]);
  });

  it('blocks on lint failure and does NOT run build/test', async () => {
    const runCmd = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, stdout: '', stderr: 'lint error xyz' });
    const result = await decidePreCommitGate({
      projectConfig: baseProjectConfig,
      runCommand: runCmd,
      isInRebase: false,
    });
    expect(result.allow).toBe(false);
    expect(result.reason).toMatch(/lint/i);
    expect(result.reason).toContain('lint error xyz');
    expect(runCmd).toHaveBeenCalledTimes(1);
  });

  it('blocks on build failure (after lint passed)', async () => {
    const runCmd = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, stdout: '', stderr: '' })
      .mockResolvedValueOnce({ ok: false, stdout: '', stderr: 'build error' });
    const result = await decidePreCommitGate({
      projectConfig: baseProjectConfig,
      runCommand: runCmd,
      isInRebase: false,
    });
    expect(result.allow).toBe(false);
    expect(result.reason).toMatch(/build/i);
  });

  it('skips a step when its command is null', async () => {
    const runCmd = vi.fn().mockResolvedValue({ ok: true, stdout: '', stderr: '' });
    const result = await decidePreCommitGate({
      projectConfig: {
        ...baseProjectConfig,
        gates: {
          preCommit: {
            enabled: true,
            lint: ['npm', 'run', 'lint'],
            build: null,
            test: ['npm', 'test'],
          },
        },
      },
      runCommand: runCmd,
      isInRebase: false,
    });
    expect(result.allow).toBe(true);
    expect(runCmd.mock.calls.map((c: unknown[]) => c[0])).toEqual([
      ['npm', 'run', 'lint'],
      ['npm', 'test'],
    ]);
  });

  it('allows when preCommit.enabled is false', async () => {
    const runCmd = vi.fn();
    const result = await decidePreCommitGate({
      projectConfig: {
        ...baseProjectConfig,
        gates: {
          preCommit: { enabled: false, lint: ['x'], build: ['y'], test: ['z'] },
        },
      },
      runCommand: runCmd,
      isInRebase: false,
    });
    expect(result.allow).toBe(true);
    expect(runCmd).not.toHaveBeenCalled();
  });
});

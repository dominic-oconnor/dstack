import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { run } from '../utils/run.js';
import { getWorktreeRoot, getBranch, getDefaultBranch } from './git.js';

describe('git adapter', () => {
  let tmp: string;

  beforeEach(async () => {
    tmp = mkdtempSync(join(tmpdir(), 'dstack-git-'));
    await run('git', ['init', '-b', 'main'], { cwd: tmp });
    await run('git', ['config', 'user.email', 't@t.t'], { cwd: tmp });
    await run('git', ['config', 'user.name', 'T'], { cwd: tmp });
    writeFileSync(join(tmp, 'README.md'), '# test');
    await run('git', ['add', '.'], { cwd: tmp });
    await run('git', ['commit', '-m', 'initial'], { cwd: tmp });
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it('getWorktreeRoot returns the repo root from a subdirectory', async () => {
    mkdirSync(join(tmp, 'sub'));
    const result = await getWorktreeRoot(join(tmp, 'sub'));
    expect(result.kind).toBe('inRepo');
    if (result.kind === 'inRepo') {
      const { realpathSync } = await import('node:fs');
      expect(realpathSync(result.path)).toBe(realpathSync(tmp));
    }
  });

  it('getWorktreeRoot returns notInRepo when path is outside any git repo', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'dstack-no-git-'));
    try {
      const result = await getWorktreeRoot(outside);
      expect(result.kind).toBe('notInRepo');
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('getBranch returns the current branch name', async () => {
    const branch = await getBranch(tmp);
    expect(branch).toBe('main');
  });

  it('getDefaultBranch falls back to "main" when no remote configured', async () => {
    const branch = await getDefaultBranch(tmp);
    expect(branch).toBe('main');
  });
});

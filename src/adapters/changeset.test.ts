import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { run } from '../utils/run.js';
import { computeChangeset } from './changeset.js';

describe('computeChangeset', () => {
  let tmp: string;

  beforeEach(async () => {
    tmp = mkdtempSync(join(tmpdir(), 'dstack-cs-'));
    await run('git', ['init', '-b', 'main'], { cwd: tmp });
    await run('git', ['config', 'user.email', 't@t.t'], { cwd: tmp });
    await run('git', ['config', 'user.name', 'T'], { cwd: tmp });
    writeFileSync(join(tmp, 'a.txt'), 'line1\n');
    await run('git', ['add', '.'], { cwd: tmp });
    await run('git', ['commit', '-m', 'initial'], { cwd: tmp });
    await run('git', ['checkout', '-b', 'feat'], { cwd: tmp });
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it('returns zero when branch has no commits beyond base', async () => {
    const result = await computeChangeset(tmp, 'main');
    expect(result.linesChanged).toBe(0);
    expect(result.filesChanged).toBe(0);
  });

  it('counts lines added on the feature branch', async () => {
    writeFileSync(join(tmp, 'b.txt'), 'line1\nline2\nline3\n');
    await run('git', ['add', '.'], { cwd: tmp });
    await run('git', ['commit', '-m', 'add b'], { cwd: tmp });
    const result = await computeChangeset(tmp, 'main');
    expect(result.linesChanged).toBe(3);
    expect(result.filesChanged).toBe(1);
  });

  it('counts insertions + deletions (modifications)', async () => {
    writeFileSync(join(tmp, 'a.txt'), 'modified line\n');
    await run('git', ['add', '.'], { cwd: tmp });
    await run('git', ['commit', '-m', 'modify a'], { cwd: tmp });
    const result = await computeChangeset(tmp, 'main');
    expect(result.linesChanged).toBe(2);
    expect(result.filesChanged).toBe(1);
  });

  it('returns zero when base branch does not exist (graceful)', async () => {
    const result = await computeChangeset(tmp, 'nonexistent-branch');
    expect(result.linesChanged).toBe(0);
    expect(result.filesChanged).toBe(0);
  });
});

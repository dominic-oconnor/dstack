import { run } from '../utils/run.js';

export type WorktreeRootResult =
  | { kind: 'inRepo'; path: string }
  | { kind: 'notInRepo' };

/** Walks up from `startDir` to find the git working tree root. */
export async function getWorktreeRoot(startDir: string): Promise<WorktreeRootResult> {
  const result = await run('git', ['rev-parse', '--show-toplevel'], { cwd: startDir });
  if (!result.ok) {
    return { kind: 'notInRepo' };
  }
  return { kind: 'inRepo', path: result.stdout.trim() };
}

export async function getBranch(repoRoot: string): Promise<string | null> {
  const result = await run('git', ['branch', '--show-current'], { cwd: repoRoot });
  if (!result.ok) return null;
  const branch = result.stdout.trim();
  return branch.length > 0 ? branch : null;
}

/**
 * Returns the default branch name (e.g. "main" or "master").
 * Tries `origin/HEAD` first; falls back to "main".
 */
export async function getDefaultBranch(repoRoot: string): Promise<string> {
  const result = await run('git', ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], {
    cwd: repoRoot,
  });
  if (result.ok) {
    const value = result.stdout.trim();
    const slash = value.indexOf('/');
    if (slash >= 0) return value.slice(slash + 1);
  }
  return 'main';
}

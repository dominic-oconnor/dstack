import { run } from '../utils/run.js';
/** Walks up from `startDir` to find the git working tree root. */
export async function getWorktreeRoot(startDir) {
    const result = await run('git', ['rev-parse', '--show-toplevel'], { cwd: startDir });
    if (!result.ok) {
        return { kind: 'notInRepo' };
    }
    return { kind: 'inRepo', path: result.stdout.trim() };
}
export async function getBranch(repoRoot) {
    const result = await run('git', ['branch', '--show-current'], { cwd: repoRoot });
    if (!result.ok)
        return null;
    const branch = result.stdout.trim();
    return branch.length > 0 ? branch : null;
}
/**
 * Returns the default branch name (e.g. "main" or "master").
 * Tries `origin/HEAD` first; falls back to "main".
 */
export async function getDefaultBranch(repoRoot) {
    const result = await run('git', ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], {
        cwd: repoRoot,
    });
    if (result.ok) {
        const value = result.stdout.trim();
        const slash = value.indexOf('/');
        if (slash >= 0)
            return value.slice(slash + 1);
    }
    return 'main';
}
//# sourceMappingURL=git.js.map
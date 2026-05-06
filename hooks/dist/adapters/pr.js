import { run } from '../utils/run.js';
export async function findPRForBranch(repoRoot, branch) {
    const result = await run('gh', ['pr', 'view', branch, '--json', 'number,url'], {
        cwd: repoRoot,
    });
    if (!result.ok)
        return null;
    try {
        const parsed = JSON.parse(result.stdout);
        if (typeof parsed.number === 'number' && typeof parsed.url === 'string') {
            return { number: parsed.number, url: parsed.url };
        }
        return null;
    }
    catch {
        return null;
    }
}
//# sourceMappingURL=pr.js.map
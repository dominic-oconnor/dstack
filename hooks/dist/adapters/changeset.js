import { run } from '../utils/run.js';
export async function computeChangeset(repoRoot, baseBranch) {
    const result = await run('git', ['diff', '--shortstat', `${baseBranch}...HEAD`], {
        cwd: repoRoot,
    });
    if (!result.ok)
        return { linesChanged: 0, filesChanged: 0 };
    return parseShortstat(result.stdout);
}
function parseShortstat(text) {
    const filesMatch = text.match(/(\d+)\s+files?\s+changed/);
    const insMatch = text.match(/(\d+)\s+insertions?\(\+\)/);
    const delMatch = text.match(/(\d+)\s+deletions?\(-\)/);
    const filesChanged = filesMatch?.[1] ? parseInt(filesMatch[1], 10) : 0;
    const insertions = insMatch?.[1] ? parseInt(insMatch[1], 10) : 0;
    const deletions = delMatch?.[1] ? parseInt(delMatch[1], 10) : 0;
    return { linesChanged: insertions + deletions, filesChanged };
}
//# sourceMappingURL=changeset.js.map
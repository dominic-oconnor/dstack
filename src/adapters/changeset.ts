import { run } from '../utils/run.js';

export interface Changeset {
  linesChanged: number;
  filesChanged: number;
}

export async function computeChangeset(repoRoot: string, baseBranch: string): Promise<Changeset> {
  const result = await run('git', ['diff', '--shortstat', `${baseBranch}...HEAD`], {
    cwd: repoRoot,
  });
  if (!result.ok) return { linesChanged: 0, filesChanged: 0 };
  return parseShortstat(result.stdout);
}

function parseShortstat(text: string): Changeset {
  const filesMatch = text.match(/(\d+)\s+files?\s+changed/);
  const insMatch = text.match(/(\d+)\s+insertions?\(\+\)/);
  const delMatch = text.match(/(\d+)\s+deletions?\(-\)/);
  const filesChanged = filesMatch?.[1] ? parseInt(filesMatch[1], 10) : 0;
  const insertions = insMatch?.[1] ? parseInt(insMatch[1], 10) : 0;
  const deletions = delMatch?.[1] ? parseInt(delMatch[1], 10) : 0;
  return { linesChanged: insertions + deletions, filesChanged };
}

import { run } from '../utils/run.js';

export interface PR {
  number: number;
  url: string;
}

export async function findPRForBranch(repoRoot: string, branch: string): Promise<PR | null> {
  const result = await run('gh', ['pr', 'view', branch, '--json', 'number,url'], {
    cwd: repoRoot,
  });
  if (!result.ok) return null;
  try {
    const parsed = JSON.parse(result.stdout) as { number?: unknown; url?: unknown };
    if (typeof parsed.number === 'number' && typeof parsed.url === 'string') {
      return { number: parsed.number, url: parsed.url };
    }
    return null;
  } catch {
    return null;
  }
}

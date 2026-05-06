// Wrapper around `claude -p '/pr-review-toolkit:review-pr'`. Parses the
// returned markdown report's "Critical Issues" section to derive the verdict.

import { run } from '../utils/run.js';

export type ReviewResult =
  | { kind: 'ok'; verdict: 'approved' | 'blocker'; blockers: string[] }
  | { kind: 'unavailable' }
  | { kind: 'unparseable'; rawTail: string }
  | { kind: 'error'; message: string };

const CRITICAL_HEADER = /^##\s+Critical Issues\s+\((\d+)\s+found\)/m;

export async function runPrReview(repoRoot: string): Promise<ReviewResult> {
  const result = await run(
    'claude',
    ['-p', '/pr-review-toolkit:review-pr'],
    { cwd: repoRoot, timeoutMs: 10 * 60 * 1000 }, // 10 min cap (6 agents serially)
  );

  if (!result.ok) {
    if (result.error.includes('ENOENT')) return { kind: 'unavailable' };
    return { kind: 'error', message: result.stderr || result.error };
  }

  const headerMatch = result.stdout.match(CRITICAL_HEADER);
  if (!headerMatch || !headerMatch[1]) {
    return { kind: 'unparseable', rawTail: result.stdout.slice(-500) };
  }

  const count = parseInt(headerMatch[1], 10);
  if (count === 0) {
    return { kind: 'ok', verdict: 'approved', blockers: [] };
  }

  // Extract bulleted lines under "## Critical Issues" until the next "## " header
  const sectionStart = headerMatch.index ?? 0;
  const afterHeader = result.stdout.slice(sectionStart + headerMatch[0].length);
  const nextHeaderIdx = afterHeader.search(/^## /m);
  const sectionBody = nextHeaderIdx >= 0 ? afterHeader.slice(0, nextHeaderIdx) : afterHeader;
  const blockers = sectionBody
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('-'))
    .map((line) => line.replace(/^-\s*/, ''));

  return { kind: 'ok', verdict: 'blocker', blockers };
}

import { run } from '../utils/run.js';

export type GtgStatus = 'READY' | 'ACTION_REQUIRED' | 'CI_FAILING' | 'UNRESOLVED_THREADS';

export type GtgResult =
  | { kind: 'ok'; status: GtgStatus; actionItems: string[] }
  | { kind: 'unavailable' }
  | { kind: 'error'; message: string };

export async function runGtg(prNumber: number, repoRoot: string): Promise<GtgResult> {
  const result = await run('gtg', [String(prNumber), '--format', 'json'], { cwd: repoRoot });
  if (!result.ok) {
    if (result.error.includes('ENOENT')) return { kind: 'unavailable' };
    return { kind: 'error', message: result.stderr || result.error };
  }
  try {
    const parsed = JSON.parse(result.stdout) as { status?: unknown; action_items?: unknown };
    if (
      typeof parsed.status !== 'string' ||
      !['READY', 'ACTION_REQUIRED', 'CI_FAILING', 'UNRESOLVED_THREADS'].includes(parsed.status)
    ) {
      return { kind: 'error', message: `Unexpected status: ${String(parsed.status)}` };
    }
    const actionItems = Array.isArray(parsed.action_items)
      ? parsed.action_items.filter((x): x is string => typeof x === 'string')
      : [];
    return { kind: 'ok', status: parsed.status as GtgStatus, actionItems };
  } catch (e) {
    return { kind: 'error', message: `Malformed JSON: ${(e as Error).message}` };
  }
}

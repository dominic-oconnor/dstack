import { run } from '../utils/run.js';
export async function runGtg(prNumber, repoRoot) {
    const result = await run('gtg', [String(prNumber), '--format', 'json'], { cwd: repoRoot });
    if (!result.ok) {
        if (result.error.includes('ENOENT'))
            return { kind: 'unavailable' };
        return { kind: 'error', message: result.stderr || result.error };
    }
    try {
        const parsed = JSON.parse(result.stdout);
        if (typeof parsed.status !== 'string' ||
            !['READY', 'ACTION_REQUIRED', 'CI_FAILING', 'UNRESOLVED_THREADS'].includes(parsed.status)) {
            return { kind: 'error', message: `Unexpected status: ${String(parsed.status)}` };
        }
        const actionItems = Array.isArray(parsed.action_items)
            ? parsed.action_items.filter((x) => typeof x === 'string')
            : [];
        return { kind: 'ok', status: parsed.status, actionItems };
    }
    catch (e) {
        return { kind: 'error', message: `Malformed JSON: ${e.message}` };
    }
}
//# sourceMappingURL=gtg.js.map
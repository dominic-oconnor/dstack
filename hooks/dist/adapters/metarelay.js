import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
const KNOWN_ACTIONS = new Set(['slack', 'claude_p']);
function classifyAction(action) {
    return typeof action === 'string' && KNOWN_ACTIONS.has(action)
        ? action
        : 'unknown';
}
function parseHandler(raw) {
    if (typeof raw !== 'object' || raw === null)
        return null;
    const obj = raw;
    const name = typeof obj.name === 'string' ? obj.name : null;
    const event = typeof obj.event === 'string' ? obj.event : null;
    if (!name || !event)
        return null;
    return {
        name,
        event,
        action: classifyAction(obj.action),
        raw: obj,
    };
}
export function detectMetarelay(homeDir) {
    const configPath = join(homeDir, '.metarelay', 'config.yaml');
    if (!existsSync(configPath)) {
        return { kind: 'not-configured' };
    }
    let parsed;
    try {
        const text = readFileSync(configPath, 'utf8');
        parsed = parseYaml(text);
    }
    catch (err) {
        return {
            kind: 'invalid',
            configPath,
            error: err instanceof Error ? err.message : String(err),
        };
    }
    if (parsed === null || typeof parsed !== 'object') {
        return { kind: 'configured', configPath, handlers: [] };
    }
    const root = parsed;
    const rawHandlers = Array.isArray(root.handlers) ? root.handlers : [];
    const handlers = rawHandlers
        .map(parseHandler)
        .filter((h) => h !== null);
    return { kind: 'configured', configPath, handlers };
}
export function decideMetarelayCompose(detection, projectFlag) {
    if (projectFlag === 'never') {
        return { compose: false, reason: 'forced-never' };
    }
    if (projectFlag === 'always') {
        return { compose: true, reason: 'forced-always' };
    }
    // auto
    if (detection.kind === 'configured') {
        return {
            compose: true,
            reason: 'auto-detected',
            configPath: detection.configPath,
            handlers: detection.handlers,
        };
    }
    if (detection.kind === 'not-configured') {
        return { compose: false, reason: 'not-configured' };
    }
    // invalid
    return { compose: false, reason: 'invalid-config', details: detection.error };
}
//# sourceMappingURL=metarelay.js.map
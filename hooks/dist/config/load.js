import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseProjectConfig } from './project.js';
import { parseGlobalConfig } from './global.js';
export function loadProjectConfigFromDisk(repoRoot) {
    const path = join(repoRoot, '.dstack.yml');
    if (!existsSync(path)) {
        return { kind: 'notFound' };
    }
    const text = readFileSync(path, 'utf8');
    const parsed = parseProjectConfig(text);
    if (parsed.ok) {
        return { kind: 'ok', config: parsed.config };
    }
    return { kind: 'invalid', errors: parsed.errors };
}
export function loadGlobalConfigFromDisk(homeDir) {
    const path = join(homeDir, '.dstack', 'config.json');
    if (!existsSync(path)) {
        return { kind: 'notFound' };
    }
    const text = readFileSync(path, 'utf8');
    const parsed = parseGlobalConfig(text);
    if (parsed.ok) {
        return { kind: 'ok', config: parsed.config };
    }
    return { kind: 'invalid', errors: parsed.errors };
}
//# sourceMappingURL=load.js.map
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, } from 'node:fs';
import { join } from 'node:path';
const DSTACK_DIR = '.dstack';
const SPEC_FILE = 'current-spec';
const PLAN_FILE = 'current-plan';
const META_FILE = 'task-meta.json';
function dstackPath(root, file) {
    return join(root, DSTACK_DIR, file);
}
function ensureDstackDir(root) {
    const dir = join(root, DSTACK_DIR);
    if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
    }
}
export function readCurrentSpecPointer(root) {
    const path = dstackPath(root, SPEC_FILE);
    if (!existsSync(path))
        return { kind: 'missing' };
    return { kind: 'present', path: readFileSync(path, 'utf8').trim() };
}
export function setCurrentSpecPointer(root, specPath) {
    ensureDstackDir(root);
    writeFileSync(dstackPath(root, SPEC_FILE), `${specPath}\n`);
}
export function readCurrentPlanPointer(root) {
    const path = dstackPath(root, PLAN_FILE);
    if (!existsSync(path))
        return { kind: 'missing' };
    return { kind: 'present', path: readFileSync(path, 'utf8').trim() };
}
export function setCurrentPlanPointer(root, planPath) {
    ensureDstackDir(root);
    writeFileSync(dstackPath(root, PLAN_FILE), `${planPath}\n`);
}
export function writeTaskMeta(root, meta) {
    ensureDstackDir(root);
    writeFileSync(dstackPath(root, META_FILE), `${JSON.stringify(meta, null, 2)}\n`);
}
export function readTaskMeta(root) {
    const path = dstackPath(root, META_FILE);
    if (!existsSync(path))
        return { kind: 'missing' };
    const meta = JSON.parse(readFileSync(path, 'utf8'));
    return { kind: 'present', meta };
}
export function clearTaskState(root) {
    for (const f of [SPEC_FILE, PLAN_FILE, META_FILE]) {
        const path = dstackPath(root, f);
        if (existsSync(path))
            rmSync(path);
    }
}
//# sourceMappingURL=spec-state.js.map
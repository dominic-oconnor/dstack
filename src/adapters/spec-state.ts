import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from 'node:fs';
import { join } from 'node:path';

const DSTACK_DIR = '.dstack';
const SPEC_FILE = 'current-spec';
const PLAN_FILE = 'current-plan';
const META_FILE = 'task-meta.json';

export interface TaskMeta {
  name: string;
  sessionId: string;
  branch: string;
  startedAt: string; // ISO 8601
}

export type PointerResult = { kind: 'present'; path: string } | { kind: 'missing' };
export type MetaResult = { kind: 'present'; meta: TaskMeta } | { kind: 'missing' };

function dstackPath(root: string, file: string): string {
  return join(root, DSTACK_DIR, file);
}

function ensureDstackDir(root: string): void {
  const dir = join(root, DSTACK_DIR);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
}

export function readCurrentSpecPointer(root: string): PointerResult {
  const path = dstackPath(root, SPEC_FILE);
  if (!existsSync(path)) return { kind: 'missing' };
  return { kind: 'present', path: readFileSync(path, 'utf8').trim() };
}

export function setCurrentSpecPointer(root: string, specPath: string): void {
  ensureDstackDir(root);
  writeFileSync(dstackPath(root, SPEC_FILE), `${specPath}\n`);
}

export function readCurrentPlanPointer(root: string): PointerResult {
  const path = dstackPath(root, PLAN_FILE);
  if (!existsSync(path)) return { kind: 'missing' };
  return { kind: 'present', path: readFileSync(path, 'utf8').trim() };
}

export function setCurrentPlanPointer(root: string, planPath: string): void {
  ensureDstackDir(root);
  writeFileSync(dstackPath(root, PLAN_FILE), `${planPath}\n`);
}

export function writeTaskMeta(root: string, meta: TaskMeta): void {
  ensureDstackDir(root);
  writeFileSync(dstackPath(root, META_FILE), `${JSON.stringify(meta, null, 2)}\n`);
}

export function readTaskMeta(root: string): MetaResult {
  const path = dstackPath(root, META_FILE);
  if (!existsSync(path)) return { kind: 'missing' };
  const meta = JSON.parse(readFileSync(path, 'utf8')) as TaskMeta;
  return { kind: 'present', meta };
}

export function clearTaskState(root: string): void {
  for (const f of [SPEC_FILE, PLAN_FILE, META_FILE]) {
    const path = dstackPath(root, f);
    if (existsSync(path)) rmSync(path);
  }
}

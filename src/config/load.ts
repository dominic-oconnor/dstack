import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ProjectConfig } from './project.js';
import { parseProjectConfig } from './project.js';
import type { GlobalConfig } from './global.js';
import { parseGlobalConfig } from './global.js';

export type LoadResult<T> =
  | { kind: 'ok'; config: T }
  | { kind: 'notFound' }
  | { kind: 'invalid'; errors: string[] };

export function loadProjectConfigFromDisk(repoRoot: string): LoadResult<ProjectConfig> {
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

export function loadGlobalConfigFromDisk(homeDir: string): LoadResult<GlobalConfig> {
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

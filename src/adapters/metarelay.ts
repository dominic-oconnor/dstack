import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';

export interface MetarelayHandler {
  name: string;
  event: string;
  action: 'slack' | 'claude_p' | 'unknown';
  raw: Record<string, unknown>;
}

export type MetarelayDetection =
  | { kind: 'configured'; configPath: string; handlers: MetarelayHandler[] }
  | { kind: 'not-configured' }
  | { kind: 'invalid'; configPath: string; error: string };

export type ComposeDecision =
  | {
      compose: true;
      reason: 'auto-detected' | 'forced-always';
      configPath?: string;
      handlers?: MetarelayHandler[];
    }
  | {
      compose: false;
      reason: 'not-configured' | 'forced-never' | 'invalid-config';
      details?: string;
    };

const KNOWN_ACTIONS = new Set(['slack', 'claude_p']);

function classifyAction(action: unknown): MetarelayHandler['action'] {
  return typeof action === 'string' && KNOWN_ACTIONS.has(action)
    ? (action as 'slack' | 'claude_p')
    : 'unknown';
}

function parseHandler(raw: unknown): MetarelayHandler | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name : null;
  const event = typeof obj.event === 'string' ? obj.event : null;
  if (!name || !event) return null;
  return {
    name,
    event,
    action: classifyAction(obj.action),
    raw: obj,
  };
}

export function detectMetarelay(homeDir: string): MetarelayDetection {
  const configPath = join(homeDir, '.metarelay', 'config.yaml');
  if (!existsSync(configPath)) {
    return { kind: 'not-configured' };
  }
  let parsed: unknown;
  try {
    const text = readFileSync(configPath, 'utf8');
    parsed = parseYaml(text);
  } catch (err) {
    return {
      kind: 'invalid',
      configPath,
      error: err instanceof Error ? err.message : String(err),
    };
  }
  // Empty file or `null` document → treat as configured with no handlers.
  if (parsed === null || parsed === undefined) {
    return { kind: 'configured', configPath, handlers: [] };
  }
  // Array at root is malformed (config must be a mapping).
  if (Array.isArray(parsed)) {
    return {
      kind: 'invalid',
      configPath,
      error: 'config root must be a mapping (object), got array',
    };
  }
  if (typeof parsed !== 'object') {
    return {
      kind: 'invalid',
      configPath,
      error: `config root must be a mapping (object), got ${typeof parsed}`,
    };
  }
  const root = parsed as Record<string, unknown>;
  // `handlers` key is optional; if present (and not null) it must be an array.
  if ('handlers' in root && root.handlers !== null && root.handlers !== undefined) {
    if (!Array.isArray(root.handlers)) {
      const actualType = typeof root.handlers === 'object' ? 'object' : typeof root.handlers;
      return {
        kind: 'invalid',
        configPath,
        error: `handlers must be an array, got ${actualType}`,
      };
    }
  }
  const rawHandlers = Array.isArray(root.handlers) ? root.handlers : [];
  const handlers = rawHandlers
    .map(parseHandler)
    .filter((h): h is MetarelayHandler => h !== null);
  return { kind: 'configured', configPath, handlers };
}

export function decideMetarelayCompose(
  detection: MetarelayDetection,
  projectFlag: 'auto' | 'always' | 'never',
): ComposeDecision {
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

// src/cli.ts
// Single dispatcher invoked by the bash hook shims. Reads JSON from stdin,
// identifies the hook event, runs the appropriate gate, writes a Claude Code
// hook response to stdout.
//
// Usage (from the shim): node hooks/dist/cli.js <hook-name>
//   hook-name ∈ { pre-edit, pre-bash, on-stop, on-notification }
//
// In this plan only pre-edit is wired up. Other hooks are stubs that exit 0
// (allow) so the plugin loads without errors. Subsequent plans implement them.

import { dirname } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { getWorktreeRoot } from './adapters/git.js';
import { readCurrentSpecPointer } from './adapters/spec-state.js';
import { loadProjectConfigFromDisk } from './config/load.js';
import { decideEntryGate } from './gates/entry.js';

interface PreToolUseInput {
  hook_event_name?: string;
  tool_name?: string;
  tool_input?: {
    file_path?: string;
    notebook_path?: string;
    command?: string;
  };
  cwd?: string;
  session_id?: string;
}

function readStdin(): string {
  return readFileSync(0, 'utf8');
}

function emitBlock(reason: string): never {
  process.stdout.write(JSON.stringify({ decision: 'block', reason }));
  process.exit(0);
}

function emitAllow(): never {
  process.exit(0);
}

async function dispatch(): Promise<void> {
  const hookName = process.argv[2];
  const raw = readStdin();
  let input: PreToolUseInput = {};
  try {
    input = JSON.parse(raw) as PreToolUseInput;
  } catch {
    process.stderr.write('dstack: malformed hook stdin — failing open\n');
    emitAllow();
  }

  switch (hookName) {
    case 'pre-edit':
      await handlePreEdit(input);
      break;
    case 'pre-bash':
      // Implemented in Plan 2 (pre-commit + pre-push gates).
      emitAllow();
      break;
    case 'on-stop':
    case 'on-notification':
      // Implemented in Plan 3 (Slack notifications).
      emitAllow();
      break;
    default:
      process.stderr.write(`dstack: unknown hook name "${hookName ?? ''}"\n`);
      emitAllow();
  }
}

async function handlePreEdit(input: PreToolUseInput): Promise<void> {
  const targetFile = input.tool_input?.file_path ?? input.tool_input?.notebook_path;
  if (!targetFile) {
    emitAllow();
  }

  const startDir = dirname(targetFile);
  const wtResult = await getWorktreeRoot(startDir);
  const worktreeRoot = wtResult.kind === 'inRepo' ? wtResult.path : null;

  if (worktreeRoot === null) {
    emitAllow();
  }

  const cfgResult = loadProjectConfigFromDisk(worktreeRoot);
  let projectConfig: { respect_metaswarm: boolean } | null = null;
  if (cfgResult.kind === 'ok') {
    projectConfig = { respect_metaswarm: cfgResult.config.respect_metaswarm };
  } else if (cfgResult.kind === 'invalid') {
    process.stderr.write(
      `dstack: invalid .dstack.yml — gate failing open. Errors:\n  ${cfgResult.errors.join('\n  ')}\n`,
    );
    emitAllow();
  }

  const pointer = readCurrentSpecPointer(worktreeRoot);
  const specFileExists =
    pointer.kind === 'present'
      ? existsSync(resolveSpecPath(worktreeRoot, pointer.path))
      : false;

  const decision = decideEntryGate({
    worktreeRoot,
    targetFile,
    projectConfig,
    currentSpecPointer: pointer,
    specFileExists,
  });

  if (!decision.allow && decision.reason) {
    emitBlock(decision.reason);
  }
  emitAllow();
}

function resolveSpecPath(root: string, pointerPath: string): string {
  if (pointerPath.startsWith('/')) return pointerPath;
  return `${root}/${pointerPath}`;
}

void dispatch();

export { dispatch, homedir };

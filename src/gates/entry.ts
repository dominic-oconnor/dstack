import type { PointerResult } from '../adapters/spec-state.js';

export interface EntryGateContext {
  worktreeRoot: string | null;
  targetFile: string;
  projectConfig: { respect_metaswarm: boolean } | null;
  currentSpecPointer: PointerResult;
  specFileExists: boolean;
}

export interface GateDecision {
  allow: boolean;
  reason?: string;
}

const NO_SPEC_MESSAGE =
  'No spec for this task. Run /dstack:start-task to begin a new task, ' +
  'or /dstack:brainstorm to spec one in this worktree. ' +
  'To point at an existing spec: /dstack:set-spec <path>.';

/**
 * Files dstack itself owns: state under `.dstack/`, and the spec/plan
 * artifacts that dstack commands produce. These are always allowed even
 * when no current-spec pointer is set, so the bootstrap commands can
 * function and so users can refine specs/plans in place.
 */
function isPluginManagedFile(targetFile: string, worktreeRoot: string): boolean {
  const carveouts = [
    `${worktreeRoot}/.dstack/`,
    `${worktreeRoot}/docs/superpowers/specs/`,
    `${worktreeRoot}/docs/superpowers/plans/`,
  ];
  return carveouts.some((prefix) => targetFile.startsWith(prefix));
}

export function decideEntryGate(ctx: EntryGateContext): GateDecision {
  if (ctx.worktreeRoot === null) {
    return { allow: true };
  }
  if (isPluginManagedFile(ctx.targetFile, ctx.worktreeRoot)) {
    return { allow: true };
  }
  if (ctx.projectConfig === null) {
    return { allow: true, reason: 'No .dstack.yml found — run /dstack:init to enable gates.' };
  }
  if (ctx.projectConfig.respect_metaswarm) {
    return { allow: true, reason: 'respect_metaswarm: true — gate disabled on this project.' };
  }
  if (ctx.currentSpecPointer.kind === 'missing') {
    return { allow: false, reason: NO_SPEC_MESSAGE };
  }
  if (!ctx.specFileExists) {
    return {
      allow: false,
      reason:
        `Spec pointer is broken: ${ctx.currentSpecPointer.path} does not exist. ` +
        `Run /dstack:set-spec <path> with a valid spec, or /dstack:brainstorm to write a new one.`,
    };
  }
  return { allow: true };
}

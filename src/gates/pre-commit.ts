import type { GateDecision } from './entry.js';

export interface PreCommitContext {
  projectConfig: {
    respect_metaswarm: boolean;
    gates: {
      preCommit: {
        enabled: boolean;
        lint?: string | null;
        build?: string | null;
        test?: string | null;
      };
    };
  } | null;
  isInRebase: boolean;
  runCommand: (command: string) => Promise<{ ok: boolean; stdout: string; stderr: string }>;
}

export async function decidePreCommitGate(ctx: PreCommitContext): Promise<GateDecision> {
  if (ctx.projectConfig === null) return { allow: true };
  if (ctx.projectConfig.respect_metaswarm) return { allow: true };
  if (ctx.isInRebase) return { allow: true };
  const cfg = ctx.projectConfig.gates.preCommit;
  if (!cfg.enabled) return { allow: true };

  const stepsToRun: { name: string; command: string }[] = [];
  if (cfg.lint) stepsToRun.push({ name: 'lint', command: cfg.lint });
  if (cfg.build) stepsToRun.push({ name: 'build', command: cfg.build });
  if (cfg.test) stepsToRun.push({ name: 'test', command: cfg.test });

  for (const step of stepsToRun) {
    const result = await ctx.runCommand(step.command);
    if (!result.ok) {
      return {
        allow: false,
        reason:
          `Pre-commit gate failed at "${step.name}" step (\`${step.command}\`):\n` +
          `${result.stderr || result.stdout || '(no output)'}`,
      };
    }
  }
  return { allow: true };
}

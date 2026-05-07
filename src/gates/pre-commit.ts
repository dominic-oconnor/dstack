import type { GateDecision } from './entry.js';

export interface PreCommitContext {
  projectConfig: {
    respect_metaswarm: boolean;
    gates: {
      preCommit: {
        enabled: boolean;
        lint?: string[] | null;
        build?: string[] | null;
        test?: string[] | null;
      };
    };
  } | null;
  isInRebase: boolean;
  runCommand: (argv: string[]) => Promise<{ ok: boolean; stdout: string; stderr: string }>;
}

export async function decidePreCommitGate(ctx: PreCommitContext): Promise<GateDecision> {
  if (ctx.projectConfig === null) return { allow: true };
  if (ctx.projectConfig.respect_metaswarm) return { allow: true };
  if (ctx.isInRebase) return { allow: true };
  const cfg = ctx.projectConfig.gates.preCommit;
  if (!cfg.enabled) return { allow: true };

  const stepsToRun: { name: string; argv: string[] }[] = [];
  if (cfg.lint && cfg.lint.length > 0) stepsToRun.push({ name: 'lint', argv: cfg.lint });
  if (cfg.build && cfg.build.length > 0) stepsToRun.push({ name: 'build', argv: cfg.build });
  if (cfg.test && cfg.test.length > 0) stepsToRun.push({ name: 'test', argv: cfg.test });

  for (const step of stepsToRun) {
    const result = await ctx.runCommand(step.argv);
    if (!result.ok) {
      return {
        allow: false,
        reason:
          `Pre-commit gate failed at "${step.name}" step (\`${step.argv.join(' ')}\`):\n` +
          `${result.stderr || result.stdout || '(no output)'}`,
      };
    }
  }
  return { allow: true };
}

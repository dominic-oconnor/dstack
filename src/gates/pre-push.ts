import type { GateDecision } from './entry.js';
import type { ReviewResult } from '../adapters/pr-review.js';
import type { GtgResult } from '../adapters/gtg.js';
import type { PR } from '../adapters/pr.js';
import type { Changeset } from '../adapters/changeset.js';

export interface PrePushContext {
  projectConfig: {
    respect_metaswarm: boolean;
    git: { baseBranch: string };
    gates: {
      prePush: {
        enabled: boolean;
        bypassMinDiffLines: number;
        codeReviewer: { enabled: boolean };
        sonarqube: { enabled: boolean; minDiffLines: number; command: string[] };
        coderabbit: { enabled: boolean; minDiffLines: number };
        gtg: { enabled: boolean };
      };
    };
  } | null;
  repoRoot: string;
  branch: string;
  env: Record<string, string | undefined>;
  latestCommitMessage: string;
  changeset: Changeset;
  runPrReview: (repoRoot: string) => Promise<ReviewResult>;
  runSonar: (argv: string[], repoRoot: string) => Promise<{ ok: boolean; criticalIssues: string[] }>;
  runCoderabbit: (repoRoot: string) => Promise<{ ok: boolean; blockers: string[] }>;
  findPR: (repoRoot: string, branch: string) => Promise<PR | null>;
  runGtg: (prNumber: number, repoRoot: string) => Promise<GtgResult>;
}

export async function decidePrePushGate(ctx: PrePushContext): Promise<GateDecision> {
  if (ctx.projectConfig === null) return { allow: true };
  const cfg = ctx.projectConfig.gates.prePush;
  if (ctx.projectConfig.respect_metaswarm) return { allow: true };
  if (!cfg.enabled) return { allow: true };

  if (ctx.env.DSTACK_SKIP_PRE_PUSH === '1') return { allow: true };
  if (ctx.latestCommitMessage.includes('[skip-gate]')) return { allow: true };
  if (ctx.changeset.linesChanged < cfg.bypassMinDiffLines) return { allow: true };

  const warnings: string[] = [];

  // pr-review (via /pr-review-toolkit:review-pr)
  if (cfg.codeReviewer.enabled) {
    const review = await ctx.runPrReview(ctx.repoRoot);
    if (review.kind === 'ok' && review.verdict === 'blocker') {
      return {
        allow: false,
        reason: `pr-review blockers:\n  - ${review.blockers.join('\n  - ')}`,
      };
    }
    if (review.kind === 'unparseable') {
      warnings.push(
        'pr-review output was unparseable (fail open). Tail: ' + review.rawTail.slice(0, 200),
      );
    } else if (review.kind === 'unavailable') {
      warnings.push('pr-review unavailable (claude binary missing). Skipping.');
    } else if (review.kind === 'error') {
      warnings.push(`pr-review error: ${review.message}. Skipping.`);
    }
  }

  // SonarQube (conditional)
  if (cfg.sonarqube.enabled && ctx.changeset.linesChanged >= cfg.sonarqube.minDiffLines) {
    const sonar = await ctx.runSonar(cfg.sonarqube.command, ctx.repoRoot);
    if (sonar.ok && sonar.criticalIssues.length > 0) {
      return {
        allow: false,
        reason: `SonarQube critical issues:\n  - ${sonar.criticalIssues.join('\n  - ')}`,
      };
    }
    if (!sonar.ok) warnings.push('SonarQube run failed. Skipping.');
  }

  // CodeRabbit (conditional)
  if (cfg.coderabbit.enabled && ctx.changeset.linesChanged >= cfg.coderabbit.minDiffLines) {
    const cr = await ctx.runCoderabbit(ctx.repoRoot);
    if (cr.ok && cr.blockers.length > 0) {
      return {
        allow: false,
        reason: `CodeRabbit blockers:\n  - ${cr.blockers.join('\n  - ')}`,
      };
    }
    if (!cr.ok) warnings.push('CodeRabbit run failed. Skipping.');
  }

  // gtg (only when PR exists)
  if (cfg.gtg.enabled) {
    const pr = await ctx.findPR(ctx.repoRoot, ctx.branch);
    if (pr !== null) {
      const result = await ctx.runGtg(pr.number, ctx.repoRoot);
      if (result.kind === 'ok' && result.status !== 'READY') {
        return {
          allow: false,
          reason:
            `gtg PR readiness check: ${result.status}\n  - ` +
            (result.actionItems.length > 0
              ? result.actionItems.join('\n  - ')
              : '(no action items surfaced)'),
        };
      }
      if (result.kind === 'unavailable')
        warnings.push('gtg unavailable. Install with `pip install gtg`.');
      if (result.kind === 'error') warnings.push(`gtg error: ${result.message}`);
    }
  }

  const reason =
    warnings.length > 0
      ? `Pre-push allowed with warnings:\n  - ${warnings.join('\n  - ')}`
      : undefined;
  return reason ? { allow: true, reason } : { allow: true };
}

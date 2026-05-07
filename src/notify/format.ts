// Pure functions: session-context construction and message formatting.
// No I/O. Caller handles env reads, git lookups, and disk.

import { basename } from 'node:path';

export interface SessionContext {
  /** Basename of the worktree root (the "repo name" for ping purposes). */
  repo: string;
  /** Current git branch (or "HEAD" if detached). */
  branch: string;
  /** First 6 chars of CLAUDE_SESSION_ID; "anon" when env var missing. */
  shortSid: string;
  /** Full CLAUDE_SESSION_ID (used internally for throttle keying); "anon" when missing. */
  fullSid: string;
}

export interface SessionInputs {
  repoRoot: string;
  branch: string;
  env: Record<string, string | undefined>;
}

export function buildSessionContext(inputs: SessionInputs): SessionContext {
  const repo = basename(inputs.repoRoot);
  const fullSid = inputs.env.CLAUDE_SESSION_ID ?? 'anon';
  const shortSid = fullSid === 'anon' ? 'anon' : fullSid.slice(0, 6);
  return {
    repo,
    branch: inputs.branch,
    shortSid,
    fullSid,
  };
}

export function formatPrefix(ctx: SessionContext): string {
  return `[${ctx.repo}/${ctx.branch}/s${ctx.shortSid}]`;
}

export type SlackEvent =
  | { type: 'notification'; message: string }
  | { type: 'stop'; lastText: string | null }
  | { type: 'prePushFail'; reason: string }
  | { type: 'postPushSuccess'; prUrl: string | null; nudge: string | null }
  | { type: 'manual-ping'; message: string };

export function formatMessage(event: SlackEvent, ctx: SessionContext): string {
  const prefix = formatPrefix(ctx);
  switch (event.type) {
    case 'notification':
      return `${prefix} Permission needed: ${event.message}`;
    case 'stop':
      return event.lastText !== null
        ? `${prefix} Idle. Last: "${event.lastText}"`
        : `${prefix} Idle. Awaiting input.`;
    case 'prePushFail':
      return `${prefix} Push blocked: ${event.reason}`;
    case 'postPushSuccess': {
      const main = event.prUrl
        ? `${prefix} Pushed. PR: ${event.prUrl}`
        : `${prefix} Pushed. (PR not yet created)`;
      return event.nudge ? `${main}\n${event.nudge}` : main;
    }
    case 'manual-ping':
      return `${prefix} Manual ping: ${event.message}`;
  }
}

// Pure functions: session-context construction and message formatting.
// No I/O. Caller handles env reads, git lookups, and disk.
import { basename } from 'node:path';
export function buildSessionContext(inputs) {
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
export function formatPrefix(ctx) {
    return `[${ctx.repo}/${ctx.branch}/s${ctx.shortSid}]`;
}
export function formatMessage(event, ctx) {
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
        case 'postPushSuccess':
            return `${prefix} Pushed. PR: ${event.prUrl ?? 'no PR yet'}`;
        case 'manual-ping':
            return `${prefix} Manual ping: ${event.message}`;
    }
}
//# sourceMappingURL=format.js.map
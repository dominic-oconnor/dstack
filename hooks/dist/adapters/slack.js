// Posts to a Slack incoming webhook via native fetch (Node 20+).
// - Never throws. Returns a discriminated union.
// - Optional throttle: keyed by full session ID, persisted on disk.
// - Logs failures to ~/.dstack/logs/slack.log.
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, renameSync, } from 'node:fs';
import { join } from 'node:path';
export async function sendSlack(input) {
    if (input.webhookUrl === null)
        return { kind: 'no-config' };
    // Throttle check
    if (typeof input.throttleWindowSeconds === 'number') {
        const last = readThrottleStamp(input.homeDir, input.fullSid);
        if (last !== null) {
            const ageSeconds = (Date.now() - last) / 1000;
            if (ageSeconds < input.throttleWindowSeconds) {
                return { kind: 'throttled' };
            }
        }
    }
    // POST
    let response;
    try {
        response = await fetch(input.webhookUrl, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ text: input.message }),
        });
    }
    catch (e) {
        const msg = e.message;
        appendFailureLog(input.homeDir, `fetch error: ${msg}`);
        return { kind: 'error', message: msg };
    }
    if (!response.ok) {
        const msg = `webhook returned ${response.status}`;
        appendFailureLog(input.homeDir, msg);
        return { kind: 'error', message: msg };
    }
    // On success, update throttle stamp (only when throttle is in use)
    if (typeof input.throttleWindowSeconds === 'number') {
        writeThrottleStamp(input.homeDir, input.fullSid);
    }
    return { kind: 'sent' };
}
function throttlePath(homeDir, fullSid) {
    return join(homeDir, '.dstack', 'throttle', `${fullSid}.json`);
}
function readThrottleFile(homeDir, fullSid) {
    const path = throttlePath(homeDir, fullSid);
    if (!existsSync(path))
        return {};
    try {
        const parsed = JSON.parse(readFileSync(path, 'utf8'));
        const out = {};
        if (typeof parsed.lastNotificationAt === 'string') {
            out.lastNotificationAt = parsed.lastNotificationAt;
        }
        if (parsed.metarelayNudgeShown === true) {
            out.metarelayNudgeShown = true;
        }
        return out;
    }
    catch {
        return {};
    }
}
function writeThrottleFile(homeDir, fullSid, data) {
    const dir = join(homeDir, '.dstack', 'throttle');
    if (!existsSync(dir))
        mkdirSync(dir, { recursive: true });
    const path = throttlePath(homeDir, fullSid);
    const tmp = `${path}.tmp`;
    writeFileSync(tmp, JSON.stringify(data));
    renameSync(tmp, path); // atomic
}
function readThrottleStamp(homeDir, fullSid) {
    const file = readThrottleFile(homeDir, fullSid);
    if (typeof file.lastNotificationAt !== 'string')
        return null;
    const time = Date.parse(file.lastNotificationAt);
    return Number.isNaN(time) ? null : time;
}
function writeThrottleStamp(homeDir, fullSid) {
    const current = readThrottleFile(homeDir, fullSid);
    writeThrottleFile(homeDir, fullSid, {
        ...current,
        lastNotificationAt: new Date().toISOString(),
    });
}
export function readNudgeShown(homeDir, fullSid) {
    return readThrottleFile(homeDir, fullSid).metarelayNudgeShown === true;
}
export function markNudgeShown(homeDir, fullSid) {
    const current = readThrottleFile(homeDir, fullSid);
    writeThrottleFile(homeDir, fullSid, { ...current, metarelayNudgeShown: true });
}
function appendFailureLog(homeDir, message) {
    const dir = join(homeDir, '.dstack', 'logs');
    if (!existsSync(dir))
        mkdirSync(dir, { recursive: true });
    const line = `${new Date().toISOString()} ${message}\n`;
    appendFileSync(join(dir, 'slack.log'), line);
}
//# sourceMappingURL=slack.js.map
// Posts to a Slack incoming webhook via native fetch (Node 20+).
// - Never throws. Returns a discriminated union.
// - Optional throttle: keyed by full session ID, persisted on disk.
// - Logs failures to ~/.dstack/logs/slack.log.

import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  appendFileSync,
  renameSync,
} from 'node:fs';
import { join } from 'node:path';

export interface SendSlackInput {
  /** Webhook URL from global config; null when unconfigured. */
  webhookUrl: string | null;
  /** Pre-formatted message body (already contains the [<sid>] prefix). */
  message: string;
  /** Full session ID for throttle keying. Use 'anon' if missing. */
  fullSid: string;
  /** Home directory for throttle/log paths. Allows test injection of tmp dirs. */
  homeDir: string;
  /** When set, suppress sends within this window for the same fullSid. */
  throttleWindowSeconds?: number;
}

export type SendSlackResult =
  | { kind: 'sent' }
  | { kind: 'throttled' }
  | { kind: 'no-config' }
  | { kind: 'error'; message: string };

export async function sendSlack(input: SendSlackInput): Promise<SendSlackResult> {
  if (input.webhookUrl === null) return { kind: 'no-config' };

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
  let response: Response;
  try {
    response = await fetch(input.webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: input.message }),
    });
  } catch (e) {
    const msg = (e as Error).message;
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

function throttlePath(homeDir: string, fullSid: string): string {
  return join(homeDir, '.dstack', 'throttle', `${fullSid}.json`);
}

function readThrottleStamp(homeDir: string, fullSid: string): number | null {
  const path = throttlePath(homeDir, fullSid);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { lastNotificationAt?: unknown };
    if (typeof parsed.lastNotificationAt !== 'string') return null;
    const time = Date.parse(parsed.lastNotificationAt);
    return Number.isNaN(time) ? null : time;
  } catch {
    return null;
  }
}

function writeThrottleStamp(homeDir: string, fullSid: string): void {
  const dir = join(homeDir, '.dstack', 'throttle');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const path = throttlePath(homeDir, fullSid);
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify({ lastNotificationAt: new Date().toISOString() }));
  renameSync(tmp, path); // atomic
}

function appendFailureLog(homeDir: string, message: string): void {
  const dir = join(homeDir, '.dstack', 'logs');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const line = `${new Date().toISOString()} ${message}\n`;
  appendFileSync(join(dir, 'slack.log'), line);
}

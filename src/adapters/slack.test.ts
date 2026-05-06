import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { sendSlack } from './slack.js';

describe('sendSlack', () => {
  let homeDir: string;
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    homeDir = mkdtempSync(join(tmpdir(), 'dstack-slack-'));
    originalFetch = globalThis.fetch;
  });

  afterEach(() => {
    rmSync(homeDir, { recursive: true, force: true });
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('returns kind=no-config when webhookUrl is null', async () => {
    const result = await sendSlack({
      webhookUrl: null,
      message: 'hi',
      fullSid: 'sid-1',
      homeDir,
    });
    expect(result.kind).toBe('no-config');
  });

  it('POSTs to webhook on happy path', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('ok', { status: 200 }));
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;
    const result = await sendSlack({
      webhookUrl: 'https://hooks.slack.com/services/x/y/z',
      message: 'hi',
      fullSid: 'sid-1',
      homeDir,
    });
    expect(result.kind).toBe('sent');
    expect(fetchMock).toHaveBeenCalledOnce();
    const call = fetchMock.mock.calls[0] as [string, RequestInit];
    const [url, init] = call;
    expect(url).toBe('https://hooks.slack.com/services/x/y/z');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ text: 'hi' });
  });

  it('returns kind=error and logs to file when fetch rejects', async () => {
    globalThis.fetch = vi
      .fn()
      .mockRejectedValue(new Error('network unreachable')) as unknown as typeof globalThis.fetch;
    const result = await sendSlack({
      webhookUrl: 'https://hooks.slack.com/services/x/y/z',
      message: 'hi',
      fullSid: 'sid-1',
      homeDir,
    });
    expect(result.kind).toBe('error');
    const logPath = join(homeDir, '.dstack', 'logs', 'slack.log');
    expect(existsSync(logPath)).toBe(true);
    const log = readFileSync(logPath, 'utf8');
    expect(log).toContain('network unreachable');
  });

  it('returns kind=error and logs when webhook returns non-2xx', async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(new Response('rate limited', { status: 429 })) as unknown as typeof globalThis.fetch;
    const result = await sendSlack({
      webhookUrl: 'https://hooks.slack.com/services/x/y/z',
      message: 'hi',
      fullSid: 'sid-1',
      homeDir,
    });
    expect(result.kind).toBe('error');
    const log = readFileSync(join(homeDir, '.dstack', 'logs', 'slack.log'), 'utf8');
    expect(log).toMatch(/429/);
  });

  it('returns kind=throttled when within throttle window', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('ok', { status: 200 }));
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;

    const first = await sendSlack({
      webhookUrl: 'https://hooks.slack.com/services/x/y/z',
      message: 'first',
      fullSid: 'sid-1',
      homeDir,
      throttleWindowSeconds: 60,
    });
    expect(first.kind).toBe('sent');

    const second = await sendSlack({
      webhookUrl: 'https://hooks.slack.com/services/x/y/z',
      message: 'second',
      fullSid: 'sid-1',
      homeDir,
      throttleWindowSeconds: 60,
    });
    expect(second.kind).toBe('throttled');
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('does not throttle different session IDs', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('ok', { status: 200 }));
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;

    await sendSlack({
      webhookUrl: 'https://hooks.slack.com/services/x/y/z',
      message: 'a',
      fullSid: 'sid-A',
      homeDir,
      throttleWindowSeconds: 60,
    });
    await sendSlack({
      webhookUrl: 'https://hooks.slack.com/services/x/y/z',
      message: 'b',
      fullSid: 'sid-B',
      homeDir,
      throttleWindowSeconds: 60,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not throttle when throttleWindowSeconds is omitted', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('ok', { status: 200 }));
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;

    await sendSlack({
      webhookUrl: 'https://hooks.slack.com/services/x/y/z',
      message: '1',
      fullSid: 'sid-1',
      homeDir,
    });
    await sendSlack({
      webhookUrl: 'https://hooks.slack.com/services/x/y/z',
      message: '2',
      fullSid: 'sid-1',
      homeDir,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

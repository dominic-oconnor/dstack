import { describe, it, expect, vi, afterEach } from 'vitest';
import * as runMod from '../utils/run.js';
import { runGtg } from './gtg.js';

describe('runGtg', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns READY status with empty action items', async () => {
    vi.spyOn(runMod, 'run').mockResolvedValue({
      ok: true,
      stdout: '{"status":"READY","action_items":[]}',
      stderr: '',
      exitCode: 0,
    });
    const result = await runGtg(42, '/tmp/repo');
    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') {
      expect(result.status).toBe('READY');
      expect(result.actionItems).toEqual([]);
    }
  });

  it('returns ACTION_REQUIRED with surfaced items', async () => {
    vi.spyOn(runMod, 'run').mockResolvedValue({
      ok: true,
      stdout: '{"status":"ACTION_REQUIRED","action_items":["Fix CRITICAL in src/db.py:42"]}',
      stderr: '',
      exitCode: 0,
    });
    const result = await runGtg(42, '/tmp/repo');
    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') {
      expect(result.status).toBe('ACTION_REQUIRED');
      expect(result.actionItems).toEqual(['Fix CRITICAL in src/db.py:42']);
    }
  });

  it('returns kind=unavailable when gtg binary is missing (ENOENT)', async () => {
    vi.spyOn(runMod, 'run').mockResolvedValue({
      ok: false,
      stdout: '',
      stderr: '',
      exitCode: null,
      timedOut: false,
      bufferExceeded: false,
      error: 'spawn gtg ENOENT',
    });
    expect((await runGtg(42, '/tmp/repo')).kind).toBe('unavailable');
  });

  it('returns kind=error when gtg returns malformed JSON', async () => {
    vi.spyOn(runMod, 'run').mockResolvedValue({
      ok: true,
      stdout: 'not json',
      stderr: '',
      exitCode: 0,
    });
    expect((await runGtg(42, '/tmp/repo')).kind).toBe('error');
  });
});

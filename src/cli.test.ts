import { describe, it, expect, vi } from 'vitest';
import { routeHook } from './cli.js';

describe('routeHook', () => {
  const stubs = {
    handlePreEdit: vi.fn().mockResolvedValue({ allow: true }),
    handlePreBash: vi.fn().mockResolvedValue({ allow: true }),
    handleStop: vi.fn().mockResolvedValue({ allow: true }),
    handleNotification: vi.fn().mockResolvedValue({ allow: true }),
  };

  it('routes pre-edit hook to handlePreEdit', async () => {
    await routeHook('pre-edit', { tool_input: { file_path: '/x.ts' } }, stubs);
    expect(stubs.handlePreEdit).toHaveBeenCalled();
  });

  it('routes pre-bash hook to handlePreBash', async () => {
    await routeHook('pre-bash', { tool_input: { command: 'git commit -m x' } }, stubs);
    expect(stubs.handlePreBash).toHaveBeenCalled();
  });

  it('routes on-stop hook to handleStop', async () => {
    await routeHook('on-stop', {}, stubs);
    expect(stubs.handleStop).toHaveBeenCalled();
  });

  it('returns allow on unknown hook (fail open)', async () => {
    const result = await routeHook('bogus', {}, stubs);
    expect(result.allow).toBe(true);
  });

  it('returns allow when stop handler is invoked with empty input', async () => {
    const result = await routeHook('on-stop', {}, stubs);
    expect(result.allow).toBe(true);
  });
});

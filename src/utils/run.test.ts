import { realpathSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { run } from './run.js';

describe('run', () => {
  it('runs a successful command and returns stdout', async () => {
    const result = await run('echo', ['hello']);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.stdout.trim()).toBe('hello');
      expect(result.exitCode).toBe(0);
    }
  });

  it('captures stderr and non-zero exit code without throwing', async () => {
    // `false` always exits 1 with no output
    const result = await run('false', []);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.exitCode).not.toBe(0);
    }
  });

  it('does not invoke a shell (args containing shell metacharacters are literal)', async () => {
    // If a shell were involved, `;` would terminate echo. With execFile, it's a literal arg.
    const result = await run('echo', ['hello; rm -rf /tmp/should-not-happen']);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.stdout).toContain('hello; rm -rf /tmp/should-not-happen');
    }
  });

  it('respects the cwd option', async () => {
    // On macOS, `/tmp` is a symlink to `/private/tmp`; `pwd` resolves it.
    const tmp = realpathSync('/tmp');
    const result = await run('pwd', [], { cwd: tmp });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.stdout.trim()).toBe(tmp);
    }
  });

  it('honors a timeout and returns a timed-out result', async () => {
    const result = await run('sleep', ['5'], { timeoutMs: 100 });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.timedOut).toBe(true);
    }
  });

  it('handles ENOENT (command not found) without throwing', async () => {
    const result = await run('this-command-does-not-exist-xyz123', []);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.exitCode).toBeNull();
      expect(result.timedOut).toBe(false);
      expect(result.error).toMatch(/ENOENT|not found|no such/i);
    }
  });

  it('flags bufferExceeded when stdout overflows maxBuffer', async () => {
    // `yes` produces an unbounded stream; we cap at 100 bytes.
    const result = await run('sh', ['-c', 'yes hello | head -c 1000'], { maxBuffer: 100 });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.bufferExceeded).toBe(true);
    }
  });
});

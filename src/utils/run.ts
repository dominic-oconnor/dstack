import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  /** Maximum bytes of stdout/stderr to buffer. Default 10 MB. */
  maxBuffer?: number;
}

export type RunResult =
  | { ok: true; stdout: string; stderr: string; exitCode: 0 }
  | {
      ok: false;
      stdout: string;
      stderr: string;
      exitCode: number | null;
      timedOut: boolean;
      bufferExceeded: boolean;
      error: string;
    };

/**
 * Safe subprocess wrapper around execFile.
 * - No shell is invoked; args are passed verbatim (no injection).
 * - Never throws; returns a discriminated union the caller must handle.
 *
 * On failure, classify the cause by checking the booleans:
 *   - `timedOut: true`  → process exceeded `options.timeoutMs` (or was killed by SIGTERM externally).
 *   - `bufferExceeded: true` → stdout/stderr exceeded `options.maxBuffer` (default 10 MB);
 *                              `stdout`/`stderr` are truncated to the cap.
 *   - `exitCode: number` → process exited cleanly with non-zero code.
 *   - `exitCode: null` (and both flags false) → spawn error (e.g., ENOENT command not found);
 *                                              check `error` for details.
 */
export async function run(
  command: string,
  args: readonly string[],
  options: RunOptions = {},
): Promise<RunResult> {
  try {
    const { stdout, stderr } = await execFileAsync(command, args, {
      cwd: options.cwd,
      env: options.env,
      timeout: options.timeoutMs,
      maxBuffer: options.maxBuffer ?? 10 * 1024 * 1024,
    });
    return { ok: true, stdout, stderr, exitCode: 0 };
  } catch (err) {
    const e = err as NodeJS.ErrnoException & {
      code?: number | string;
      signal?: string;
      killed?: boolean;
      stdout?: string;
      stderr?: string;
    };
    const timedOut = e.killed === true && e.signal === 'SIGTERM';
    const bufferExceeded = e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
    const exitCode = typeof e.code === 'number' ? e.code : null;
    return {
      ok: false,
      stdout: e.stdout ?? '',
      stderr: e.stderr ?? '',
      exitCode,
      timedOut,
      bufferExceeded,
      error: e.message,
    };
  }
}

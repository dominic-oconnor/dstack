import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readLastAssistantMessage } from './transcript.js';

describe('readLastAssistantMessage', () => {
  let dir: string;

  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'dstack-transcript-')));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('returns null for missing file', () => {
    const result = readLastAssistantMessage(join(dir, 'does-not-exist.jsonl'));
    expect(result.lastAssistantText).toBeNull();
    expect(result.truncatedAt).toBe(0);
  });

  it('returns null for empty file', () => {
    const path = join(dir, 'empty.jsonl');
    writeFileSync(path, '');
    const result = readLastAssistantMessage(path);
    expect(result.lastAssistantText).toBeNull();
  });

  it('extracts simple assistant text from last line', () => {
    const path = join(dir, 'simple.jsonl');
    writeFileSync(
      path,
      JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text: 'hi' }] } }) +
        '\n' +
        JSON.stringify({
          type: 'assistant',
          message: { content: [{ type: 'text', text: 'hello there' }] },
        }) +
        '\n',
    );
    const result = readLastAssistantMessage(path);
    expect(result.lastAssistantText).toBe('hello there');
    expect(result.truncatedAt).toBe('hello there'.length);
  });

  it('concatenates multiple text content blocks', () => {
    const path = join(dir, 'multi.jsonl');
    writeFileSync(
      path,
      JSON.stringify({
        type: 'assistant',
        message: {
          content: [
            { type: 'text', text: 'first ' },
            { type: 'text', text: 'second' },
          ],
        },
      }) + '\n',
    );
    const result = readLastAssistantMessage(path);
    expect(result.lastAssistantText).toBe('first second');
  });

  it('truncates at 80 chars with ellipsis', () => {
    const longText = 'x'.repeat(200);
    const path = join(dir, 'long.jsonl');
    writeFileSync(
      path,
      JSON.stringify({
        type: 'assistant',
        message: { content: [{ type: 'text', text: longText }] },
      }) + '\n',
    );
    const result = readLastAssistantMessage(path);
    expect(result.lastAssistantText).toHaveLength(80 + 1); // 80 chars + ellipsis "…"
    expect(result.lastAssistantText).toMatch(/…$/);
    expect(result.truncatedAt).toBe(80);
  });

  it('skips malformed JSONL lines', () => {
    const path = join(dir, 'malformed.jsonl');
    writeFileSync(
      path,
      JSON.stringify({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'good' }] },
      }) +
        '\n{not valid json\n' +
        '\n',
    );
    const result = readLastAssistantMessage(path);
    expect(result.lastAssistantText).toBe('good');
  });

  it('returns null when no assistant message present', () => {
    const path = join(dir, 'user-only.jsonl');
    writeFileSync(
      path,
      JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text: 'hi' }] } }) + '\n',
    );
    const result = readLastAssistantMessage(path);
    expect(result.lastAssistantText).toBeNull();
  });

  it('finds last assistant when multiple are present', () => {
    const path = join(dir, 'multi-assistant.jsonl');
    writeFileSync(
      path,
      JSON.stringify({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'first' }] },
      }) +
        '\n' +
        JSON.stringify({
          type: 'assistant',
          message: { content: [{ type: 'text', text: 'second' }] },
        }) +
        '\n',
    );
    const result = readLastAssistantMessage(path);
    expect(result.lastAssistantText).toBe('second');
  });
});

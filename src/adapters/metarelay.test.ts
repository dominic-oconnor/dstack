import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { detectMetarelay, decideMetarelayCompose } from './metarelay.js';

describe('detectMetarelay', () => {
  let homeDir: string;

  beforeEach(() => {
    homeDir = realpathSync(mkdtempSync(join(tmpdir(), 'dstack-metarelay-')));
  });

  afterEach(() => {
    rmSync(homeDir, { recursive: true, force: true });
  });

  it('returns not-configured when ~/.metarelay/config.yaml is missing', () => {
    const result = detectMetarelay(homeDir);
    expect(result.kind).toBe('not-configured');
  });

  it('returns configured with parsed handlers when valid', () => {
    mkdirSync(join(homeDir, '.metarelay'));
    writeFileSync(
      join(homeDir, '.metarelay', 'config.yaml'),
      `handlers:
  - name: pr-review-ping
    event: pull_request.review.submitted
    action: slack
    message: foo
  - name: comment-claude
    event: issue_comment.created
    action: claude_p
    extra_field: should-pass-through
`,
    );
    const result = detectMetarelay(homeDir);
    expect(result.kind).toBe('configured');
    if (result.kind !== 'configured') return;
    expect(result.handlers).toHaveLength(2);
    expect(result.handlers[0]).toMatchObject({
      name: 'pr-review-ping',
      event: 'pull_request.review.submitted',
      action: 'slack',
    });
    expect(result.handlers[1]).toMatchObject({
      name: 'comment-claude',
      action: 'claude_p',
    });
    expect(result.handlers[1]?.raw).toHaveProperty('extra_field', 'should-pass-through');
  });

  it('returns invalid when YAML is malformed', () => {
    mkdirSync(join(homeDir, '.metarelay'));
    writeFileSync(join(homeDir, '.metarelay', 'config.yaml'), 'handlers:\n  - this is: : not: valid');
    const result = detectMetarelay(homeDir);
    expect(result.kind).toBe('invalid');
    if (result.kind !== 'invalid') return;
    expect(result.error.length).toBeGreaterThan(0);
  });

  it('returns configured with empty handlers when handlers array is empty', () => {
    mkdirSync(join(homeDir, '.metarelay'));
    writeFileSync(join(homeDir, '.metarelay', 'config.yaml'), 'handlers: []\n');
    const result = detectMetarelay(homeDir);
    expect(result.kind).toBe('configured');
    if (result.kind !== 'configured') return;
    expect(result.handlers).toEqual([]);
  });

  it('returns invalid when handlers is a string', () => {
    mkdirSync(join(homeDir, '.metarelay'));
    writeFileSync(join(homeDir, '.metarelay', 'config.yaml'), 'handlers: slack\n');
    const result = detectMetarelay(homeDir);
    expect(result.kind).toBe('invalid');
    if (result.kind !== 'invalid') return;
    expect(result.error).toMatch(/handlers must be an array/i);
  });

  it('returns invalid when handlers is an object', () => {
    mkdirSync(join(homeDir, '.metarelay'));
    writeFileSync(join(homeDir, '.metarelay', 'config.yaml'), 'handlers:\n  name: x\n');
    const result = detectMetarelay(homeDir);
    expect(result.kind).toBe('invalid');
  });

  it('returns invalid when YAML root is an array', () => {
    mkdirSync(join(homeDir, '.metarelay'));
    writeFileSync(join(homeDir, '.metarelay', 'config.yaml'), '- a: 1\n');
    const result = detectMetarelay(homeDir);
    expect(result.kind).toBe('invalid');
    if (result.kind !== 'invalid') return;
    expect(result.error).toMatch(/array/i);
  });

  it('treats empty file as configured with no handlers', () => {
    mkdirSync(join(homeDir, '.metarelay'));
    writeFileSync(join(homeDir, '.metarelay', 'config.yaml'), '');
    const result = detectMetarelay(homeDir);
    expect(result.kind).toBe('configured');
    if (result.kind !== 'configured') return;
    expect(result.handlers).toEqual([]);
  });

  it('marks unknown actions as "unknown"', () => {
    mkdirSync(join(homeDir, '.metarelay'));
    writeFileSync(
      join(homeDir, '.metarelay', 'config.yaml'),
      `handlers:
  - name: weird
    event: some.event
    action: webhook_something_we_dont_model
`,
    );
    const result = detectMetarelay(homeDir);
    expect(result.kind).toBe('configured');
    if (result.kind !== 'configured') return;
    expect(result.handlers[0]?.action).toBe('unknown');
  });
});

describe('decideMetarelayCompose', () => {
  const handlers = [
    { name: 'h1', event: 'e1', action: 'slack' as const, raw: {} },
  ];

  it('forces never regardless of detection', () => {
    expect(
      decideMetarelayCompose({ kind: 'configured', configPath: '/x', handlers }, 'never'),
    ).toEqual({ compose: false, reason: 'forced-never' });
    expect(
      decideMetarelayCompose({ kind: 'not-configured' }, 'never'),
    ).toEqual({ compose: false, reason: 'forced-never' });
    expect(
      decideMetarelayCompose({ kind: 'invalid', configPath: '/x', error: 'bad' }, 'never'),
    ).toEqual({ compose: false, reason: 'forced-never' });
  });

  it('forces always regardless of detection', () => {
    const r = decideMetarelayCompose({ kind: 'not-configured' }, 'always');
    expect(r.compose).toBe(true);
    if (!r.compose) return;
    expect(r.reason).toBe('forced-always');
  });

  it('auto + configured -> compose true with handlers', () => {
    const r = decideMetarelayCompose(
      { kind: 'configured', configPath: '/x', handlers },
      'auto',
    );
    expect(r.compose).toBe(true);
    if (!r.compose) return;
    expect(r.reason).toBe('auto-detected');
    expect(r.configPath).toBe('/x');
    expect(r.handlers).toEqual(handlers);
  });

  it('auto + not-configured -> compose false', () => {
    expect(decideMetarelayCompose({ kind: 'not-configured' }, 'auto')).toEqual({
      compose: false,
      reason: 'not-configured',
    });
  });

  it('auto + invalid -> compose false with details', () => {
    const r = decideMetarelayCompose(
      { kind: 'invalid', configPath: '/x', error: 'parse failed' },
      'auto',
    );
    expect(r.compose).toBe(false);
    if (r.compose) return;
    expect(r.reason).toBe('invalid-config');
    expect(r.details).toBe('parse failed');
  });
});

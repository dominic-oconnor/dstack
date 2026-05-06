import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadProjectConfigFromDisk, loadGlobalConfigFromDisk } from './load.js';

describe('loadProjectConfigFromDisk', () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'dstack-test-'));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it('returns notFound when .dstack.yml is missing', () => {
    const result = loadProjectConfigFromDisk(tmp);
    expect(result.kind).toBe('notFound');
  });

  it('returns ok with parsed config when valid', () => {
    writeFileSync(
      join(tmp, '.dstack.yml'),
      `
version: 1
git: { baseBranch: main }
gates:
  entry: { enabled: true }
  preCommit: { enabled: false }
  prePush: { enabled: false }
notifications:
  slack: { enabled: false }
`,
    );
    const result = loadProjectConfigFromDisk(tmp);
    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') {
      expect(result.config.git.baseBranch).toBe('main');
    }
  });

  it('returns invalid with warnings when YAML is broken', () => {
    writeFileSync(join(tmp, '.dstack.yml'), 'version: not-a-number\n');
    const result = loadProjectConfigFromDisk(tmp);
    expect(result.kind).toBe('invalid');
    if (result.kind === 'invalid') {
      expect(result.errors.length).toBeGreaterThan(0);
    }
  });
});

describe('loadGlobalConfigFromDisk', () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'dstack-global-'));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it('returns notFound when ~/.dstack/config.json missing', () => {
    const result = loadGlobalConfigFromDisk(tmp);
    expect(result.kind).toBe('notFound');
  });

  it('returns ok with parsed config when present', () => {
    mkdirSync(join(tmp, '.dstack'));
    writeFileSync(
      join(tmp, '.dstack', 'config.json'),
      '{"slack":{"webhookUrl":"https://hooks.slack.com/services/x"}}',
    );
    const result = loadGlobalConfigFromDisk(tmp);
    expect(result.kind).toBe('ok');
  });
});

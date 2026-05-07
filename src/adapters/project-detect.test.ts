import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { detectProject } from './project-detect.js';

describe('detectProject', () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'dstack-detect-'));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it('returns no stack when nothing is detected', () => {
    const result = detectProject(tmp);
    expect(result.stacks).toEqual([]);
    expect(result.suggested.lint).toBeNull();
    expect(result.suggested.build).toBeNull();
    expect(result.suggested.test).toBeNull();
  });

  it('detects node from package.json and uses scripts.lint when defined', () => {
    writeFileSync(
      join(tmp, 'package.json'),
      JSON.stringify({
        scripts: { lint: 'eslint .', build: 'tsc', test: 'vitest run' },
      }),
    );
    const result = detectProject(tmp);
    expect(result.stacks).toContain('node');
    expect(result.suggested.lint).toEqual(['npm', 'run', 'lint']);
    expect(result.suggested.build).toEqual(['npm', 'run', 'build']);
    expect(result.suggested.test).toEqual(['npm', 'test']);
  });

  it('detects node and falls back to defaults when scripts are missing', () => {
    writeFileSync(join(tmp, 'package.json'), JSON.stringify({}));
    const result = detectProject(tmp);
    expect(result.stacks).toContain('node');
    expect(result.suggested.lint).toEqual(['eslint', '.']);
    expect(result.suggested.build).toBeNull();
    expect(result.suggested.test).toEqual(['npm', 'test']);
  });

  it('detects python from pyproject.toml', () => {
    writeFileSync(join(tmp, 'pyproject.toml'), '[project]\nname = "x"\n');
    const result = detectProject(tmp);
    expect(result.stacks).toContain('python');
    expect(result.suggested.lint).toEqual(['ruff', 'check', '.']);
    expect(result.suggested.test).toEqual(['pytest']);
  });

  it('detects rust from Cargo.toml', () => {
    writeFileSync(join(tmp, 'Cargo.toml'), '[package]\nname = "x"\nversion = "0.1.0"\n');
    const result = detectProject(tmp);
    expect(result.stacks).toContain('rust');
    expect(result.suggested.lint).toEqual(['cargo', 'clippy']);
    expect(result.suggested.build).toEqual(['cargo', 'build']);
    expect(result.suggested.test).toEqual(['cargo', 'test']);
  });

  it('detects go from go.mod', () => {
    writeFileSync(join(tmp, 'go.mod'), 'module x\n');
    const result = detectProject(tmp);
    expect(result.stacks).toContain('go');
    expect(result.suggested.test).toEqual(['go', 'test', './...']);
  });

  it('reports multi-stack repos but picks the first stack for suggestions', () => {
    writeFileSync(join(tmp, 'package.json'), JSON.stringify({ scripts: { test: 'jest' } }));
    writeFileSync(join(tmp, 'pyproject.toml'), '[project]\nname = "x"\n');
    const result = detectProject(tmp);
    expect(result.stacks.length).toBe(2);
    expect(result.suggested.test).toEqual(['npm', 'test']);
  });
});

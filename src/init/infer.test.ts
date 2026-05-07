import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { inferFromRepo } from './infer.js';

describe('inferFromRepo', () => {
  let repo: string;

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'dstack-infer-'));
  });

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true });
  });

  it('returns sensible defaults for a greenfield repo', () => {
    const inferred = inferFromRepo(repo);
    expect(inferred.detected.stacks).toEqual([]);
    expect(inferred.detected.sonarqube).toBe(false);
    expect(inferred.detected.coderabbit).toBe(false);
    expect(inferred.detected.metaswarm).toBe(false);
    expect(inferred.draftConfig.respect_metaswarm).toBe(false);
    expect(inferred.draftConfig.gates.preCommit.enabled).toBe(true);
  });

  it('flags sonar-project.properties as sonarqube detected', () => {
    writeFileSync(join(repo, 'sonar-project.properties'), '');
    const inferred = inferFromRepo(repo);
    expect(inferred.detected.sonarqube).toBe(true);
    expect(inferred.draftConfig.gates.prePush.sonarqube.enabled).toBe(true);
    expect(inferred.draftConfig.gates.prePush.sonarqube.minDiffLines).toBe(200);
  });

  it('flags .coderabbit.yaml as coderabbit detected', () => {
    writeFileSync(join(repo, '.coderabbit.yaml'), '');
    const inferred = inferFromRepo(repo);
    expect(inferred.detected.coderabbit).toBe(true);
    expect(inferred.draftConfig.gates.prePush.coderabbit.enabled).toBe(true);
  });

  it('flags metaswarm references in .claude/settings.json', () => {
    mkdirSync(join(repo, '.claude'));
    writeFileSync(
      join(repo, '.claude', 'settings.json'),
      JSON.stringify({ enabledPlugins: { 'metaswarm@local-dir': true } }),
    );
    const inferred = inferFromRepo(repo);
    expect(inferred.detected.metaswarm).toBe(true);
    expect(inferred.draftConfig.respect_metaswarm).toBe(true);
  });

  it('uses detected lint/build/test commands for a node project', () => {
    writeFileSync(
      join(repo, 'package.json'),
      JSON.stringify({ scripts: { lint: 'eslint .', build: 'tsc', test: 'vitest run' } }),
    );
    const inferred = inferFromRepo(repo);
    expect(inferred.draftConfig.gates.preCommit.lint).toEqual(['npm', 'run', 'lint']);
    expect(inferred.draftConfig.gates.preCommit.test).toEqual(['npm', 'test']);
  });

  it('reports gitignore status', () => {
    writeFileSync(join(repo, '.gitignore'), 'node_modules/\n');
    const inferred = inferFromRepo(repo);
    expect(inferred.detected.gitignoreCovers.dstack).toBe(false);
    expect(inferred.detected.gitignoreCovers.worktrees).toBe(false);
  });
});

describe('inferFromRepo metarelay detection', () => {
  let repoDir: string;
  let homeDir: string;

  beforeEach(() => {
    repoDir = realpathSync(mkdtempSync(join(tmpdir(), 'dstack-infer-mr-')));
    mkdirSync(join(repoDir, '.git'));
    homeDir = realpathSync(mkdtempSync(join(tmpdir(), 'dstack-home-mr-')));
  });

  afterEach(() => {
    rmSync(repoDir, { recursive: true, force: true });
    rmSync(homeDir, { recursive: true, force: true });
  });

  it('reports metarelay: not-configured when ~/.metarelay missing', () => {
    const result = inferFromRepo(repoDir, { homeDir });
    expect(result.detected.metarelay).toBe('not-configured');
  });

  it('reports metarelay: configured when valid config exists', () => {
    mkdirSync(join(homeDir, '.metarelay'));
    writeFileSync(join(homeDir, '.metarelay', 'config.yaml'), 'handlers: []\n');
    const result = inferFromRepo(repoDir, { homeDir });
    expect(result.detected.metarelay).toBe('configured');
  });

  it('reports metarelay: invalid when YAML malformed', () => {
    mkdirSync(join(homeDir, '.metarelay'));
    writeFileSync(join(homeDir, '.metarelay', 'config.yaml'), ': : :');
    const result = inferFromRepo(repoDir, { homeDir });
    expect(result.detected.metarelay).toBe('invalid');
  });
});

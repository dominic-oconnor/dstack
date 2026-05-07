import { describe, it, expect } from 'vitest';
import { ProjectConfigSchema, parseProjectConfig } from './project.js';

describe('ProjectConfigSchema', () => {
  it('accepts a minimal valid config', () => {
    const minimal = {
      version: 1,
      respect_metaswarm: false,
      git: { baseBranch: 'main' },
      gates: {
        entry: { enabled: true },
        preCommit: {
          enabled: true,
          lint: ['npm', 'run', 'lint'],
          build: ['npm', 'run', 'build'],
          test: ['npm', 'test'],
        },
        prePush: {
          enabled: true,
          bypassMinDiffLines: 10,
          codeReviewer: { enabled: true },
          sonarqube: { enabled: false, minDiffLines: 200, command: ['sonar-scanner'] },
          coderabbit: { enabled: false, minDiffLines: 200 },
          gtg: { enabled: true },
        },
      },
      notifications: {
        slack: {
          enabled: true,
          events: ['notification', 'stop', 'prePushFail', 'postPushSuccess', 'manual-ping'],
        },
      },
    };
    const result = ProjectConfigSchema.safeParse(minimal);
    expect(result.success).toBe(true);
  });

  it('defaults respect_metaswarm to false when omitted', () => {
    const result = ProjectConfigSchema.parse({
      version: 1,
      git: { baseBranch: 'main' },
      gates: {
        entry: { enabled: true },
        preCommit: { enabled: false },
        prePush: { enabled: false },
      },
      notifications: { slack: { enabled: false } },
    });
    expect(result.respect_metaswarm).toBe(false);
  });

  it('rejects an unknown event name in notifications.slack.events', () => {
    const bad = {
      version: 1,
      git: { baseBranch: 'main' },
      gates: { entry: { enabled: true }, preCommit: { enabled: false }, prePush: { enabled: false } },
      notifications: { slack: { enabled: true, events: ['bogus'] } },
    };
    const result = ProjectConfigSchema.safeParse(bad);
    expect(result.success).toBe(false);
  });

  it('rejects version other than 1', () => {
    const result = ProjectConfigSchema.safeParse({ version: 2, git: { baseBranch: 'main' } });
    expect(result.success).toBe(false);
  });

  it('parseProjectConfig parses YAML text', () => {
    const yaml = `
version: 1
respect_metaswarm: false
git:
  baseBranch: main
gates:
  entry: { enabled: true }
  preCommit:
    enabled: true
    lint: ["npm", "run", "lint"]
    build: ["npm", "run", "build"]
    test: ["npm", "test"]
  prePush:
    enabled: true
    bypassMinDiffLines: 10
    codeReviewer: { enabled: true }
    sonarqube: { enabled: false, minDiffLines: 200, command: ["sonar-scanner"] }
    coderabbit: { enabled: false, minDiffLines: 200 }
    gtg: { enabled: true }
notifications:
  slack:
    enabled: true
    events: [notification, stop, prePushFail, postPushSuccess, manual-ping]
`;
    const result = parseProjectConfig(yaml);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.config.git.baseBranch).toBe('main');
    }
  });

  it('accepts manual-ping in notifications.slack.events', () => {
    const yaml = `
version: 1
respect_metaswarm: false
git: { baseBranch: main }
gates:
  entry: { enabled: true }
  preCommit: { enabled: true }
  prePush: { enabled: true }
notifications:
  slack:
    enabled: true
    events: [manual-ping, stop]
`;
    const result = parseProjectConfig(yaml);
    expect(result.ok).toBe(true);
  });

  it('rejects legacy "ping" event name', () => {
    const yaml = `
version: 1
respect_metaswarm: false
git: { baseBranch: main }
gates:
  entry: { enabled: true }
  preCommit: { enabled: true }
  prePush: { enabled: true }
notifications:
  slack: { enabled: true, events: [ping] }
`;
    const result = parseProjectConfig(yaml);
    expect(result.ok).toBe(false);
  });

  it('parseProjectConfig returns errors for invalid YAML', () => {
    const result = parseProjectConfig('not: valid: yaml: at all: [');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.length).toBeGreaterThan(0);
    }
  });

  it('parseProjectConfig returns errors for invalid schema', () => {
    const result = parseProjectConfig('version: 99\n');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]).toMatch(/version/);
    }
  });
});

describe('command field schema migration', () => {
  const buildYaml = (gateBlock: string): string => `
version: 1
respect_metaswarm: false
git:
  baseBranch: main
gates:
  entry: { enabled: true }
${gateBlock}
notifications:
  slack:
    enabled: false
    events: []
`;

  it('accepts array form for lint/build/test', () => {
    const yaml = buildYaml(`  preCommit:
    enabled: true
    lint: ["npm", "run", "lint"]
    build: ["npm", "run", "build"]
    test: ["npm", "test"]
  prePush:
    enabled: true
    bypassMinDiffLines: 10
    codeReviewer: { enabled: true }
    sonarqube:
      enabled: false
      minDiffLines: 200
      command: ["sonar-scanner", "-Dsonar.projectKey=foo"]
    coderabbit: { enabled: false, minDiffLines: 200 }
    gtg: { enabled: true }`);
    const result = parseProjectConfig(yaml);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.config.gates.preCommit.lint).toEqual(['npm', 'run', 'lint']);
      expect(result.config.gates.preCommit.build).toEqual(['npm', 'run', 'build']);
      expect(result.config.gates.preCommit.test).toEqual(['npm', 'test']);
      expect(result.config.gates.prePush.sonarqube.command).toEqual([
        'sonar-scanner',
        '-Dsonar.projectKey=foo',
      ]);
    }
  });

  it('rejects string form for lint with a clear error', () => {
    const yaml = buildYaml(`  preCommit:
    enabled: true
    lint: "npm run lint"
  prePush:
    enabled: false`);
    const result = parseProjectConfig(yaml);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(' ')).toMatch(/array of argv strings/i);
    }
  });

  it('rejects empty array for lint', () => {
    const yaml = buildYaml(`  preCommit:
    enabled: true
    lint: []
  prePush:
    enabled: false`);
    const result = parseProjectConfig(yaml);
    expect(result.ok).toBe(false);
  });

  it('accepts null for lint', () => {
    const yaml = buildYaml(`  preCommit:
    enabled: true
    lint: null
  prePush:
    enabled: false`);
    const result = parseProjectConfig(yaml);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.config.gates.preCommit.lint).toBeNull();
    }
  });
});

describe('metarelay schema', () => {
  const buildYaml = (extra: string): string => `
version: 1
respect_metaswarm: false
git:
  baseBranch: main
gates:
  entry: { enabled: true }
  preCommit:
    enabled: true
  prePush:
    enabled: false
notifications:
  slack:
    enabled: false
    events: []
${extra}`;

  it('accepts auto/always/never values', () => {
    for (const value of ['auto', 'always', 'never'] as const) {
      const yaml = buildYaml(`metarelay:
  compose: ${value}`);
      const result = parseProjectConfig(yaml);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.config.metarelay.compose).toBe(value);
    }
  });

  it('rejects unknown compose values', () => {
    const yaml = buildYaml(`metarelay:
  compose: maybe`);
    const result = parseProjectConfig(yaml);
    expect(result.ok).toBe(false);
  });

  it('defaults to auto when metarelay block omitted', () => {
    const yaml = buildYaml('');
    const result = parseProjectConfig(yaml);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.metarelay.compose).toBe('auto');
  });

  it('defaults to auto when metarelay block is empty', () => {
    const yaml = buildYaml(`metarelay: {}`);
    const result = parseProjectConfig(yaml);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.metarelay.compose).toBe('auto');
  });
});

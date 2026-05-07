import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { detectMetarelay } from '../adapters/metarelay.js';
import { detectProject, type DetectResult } from '../adapters/project-detect.js';
import type { ProjectConfig } from '../config/project.js';

export interface DetectionReport {
  stacks: DetectResult['stacks'];
  sonarqube: boolean;
  coderabbit: boolean;
  metaswarm: boolean;
  gitignoreCovers: { dstack: boolean; worktrees: boolean };
  metarelay: 'configured' | 'not-configured' | 'invalid';
}

export interface InferenceResult {
  detected: DetectionReport;
  draftConfig: ProjectConfig;
}

export interface InferOptions {
  homeDir?: string;
}

function detectMetaswarm(repo: string): boolean {
  const settingsPath = join(repo, '.claude', 'settings.json');
  if (existsSync(settingsPath)) {
    try {
      const text = readFileSync(settingsPath, 'utf8');
      if (text.includes('metaswarm')) return true;
    } catch {
      // Ignore unreadable settings.
    }
  }
  return false;
}

function detectGitignoreCoverage(repo: string): { dstack: boolean; worktrees: boolean } {
  const path = join(repo, '.gitignore');
  if (!existsSync(path)) return { dstack: false, worktrees: false };
  const lines = readFileSync(path, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));
  return {
    dstack: lines.some((l) => l === '.dstack/' || l === '.dstack'),
    worktrees: lines.some((l) => l === '.worktrees/' || l === '.worktrees'),
  };
}

export function inferFromRepo(repo: string, options: InferOptions = {}): InferenceResult {
  const home = options.homeDir ?? homedir();
  const stack = detectProject(repo);
  const sonarqube = existsSync(join(repo, 'sonar-project.properties'));
  const coderabbit =
    existsSync(join(repo, '.coderabbit.yaml')) || existsSync(join(repo, '.coderabbit.yml'));
  const metaswarm = detectMetaswarm(repo);
  const gitignoreCovers = detectGitignoreCoverage(repo);
  const detection = detectMetarelay(home);
  const metarelayState: 'configured' | 'not-configured' | 'invalid' =
    detection.kind === 'configured'
      ? 'configured'
      : detection.kind === 'invalid'
        ? 'invalid'
        : 'not-configured';

  const draftConfig: ProjectConfig = {
    version: 1,
    respect_metaswarm: metaswarm,
    git: { baseBranch: 'main' },
    gates: {
      entry: { enabled: true },
      preCommit: {
        enabled: true,
        lint: stack.suggested.lint,
        build: stack.suggested.build,
        test: stack.suggested.test,
      },
      prePush: {
        enabled: true,
        bypassMinDiffLines: 10,
        codeReviewer: { enabled: true },
        sonarqube: {
          enabled: sonarqube,
          minDiffLines: 200,
          command: ['sonar-scanner'],
        },
        coderabbit: { enabled: coderabbit, minDiffLines: 200 },
        gtg: { enabled: true },
      },
    },
    notifications: {
      slack: {
        enabled: true,
        events: ['notification', 'stop', 'prePushFail', 'postPushSuccess', 'manual-ping'],
      },
    },
    metarelay: {
      compose: 'auto',
    },
  };

  return {
    detected: {
      stacks: stack.stacks,
      sonarqube,
      coderabbit,
      metaswarm,
      gitignoreCovers,
      metarelay: metarelayState,
    },
    draftConfig,
  };
}

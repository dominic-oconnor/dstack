import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export type Stack = 'node' | 'python' | 'rust' | 'go' | 'ruby';

export interface DetectResult {
  stacks: Stack[];
  suggested: {
    lint: string[] | null;
    build: string[] | null;
    test: string[] | null;
  };
}

interface StackDetector {
  stack: Stack;
  detect: (root: string) => boolean;
  suggest: (root: string) => DetectResult['suggested'];
}

const detectors: StackDetector[] = [
  {
    stack: 'node',
    detect: (root) => existsSync(join(root, 'package.json')),
    suggest: (root) => {
      const pkg = readPackageJson(root);
      const scripts = (pkg?.scripts ?? {}) as Record<string, string>;
      return {
        lint: scripts.lint ? ['npm', 'run', 'lint'] : ['eslint', '.'],
        build: scripts.build ? ['npm', 'run', 'build'] : null,
        test: ['npm', 'test'],
      };
    },
  },
  {
    stack: 'python',
    detect: (root) => existsSync(join(root, 'pyproject.toml')),
    suggest: () => ({ lint: ['ruff', 'check', '.'], build: null, test: ['pytest'] }),
  },
  {
    stack: 'rust',
    detect: (root) => existsSync(join(root, 'Cargo.toml')),
    suggest: () => ({
      lint: ['cargo', 'clippy'],
      build: ['cargo', 'build'],
      test: ['cargo', 'test'],
    }),
  },
  {
    stack: 'go',
    detect: (root) => existsSync(join(root, 'go.mod')),
    suggest: () => ({
      lint: ['go', 'vet', './...'],
      build: ['go', 'build', './...'],
      test: ['go', 'test', './...'],
    }),
  },
  {
    stack: 'ruby',
    detect: (root) => existsSync(join(root, 'Gemfile')),
    suggest: () => ({ lint: null, build: null, test: ['bundle', 'exec', 'rspec'] }),
  },
];

function readPackageJson(root: string): { scripts?: unknown } | null {
  try {
    const raw = readFileSync(join(root, 'package.json'), 'utf8');
    return JSON.parse(raw) as { scripts?: unknown };
  } catch {
    return null;
  }
}

export function detectProject(repoRoot: string): DetectResult {
  const stacks: Stack[] = [];
  let suggested: DetectResult['suggested'] = { lint: null, build: null, test: null };
  for (const d of detectors) {
    if (d.detect(repoRoot)) {
      stacks.push(d.stack);
      if (stacks.length === 1) {
        suggested = d.suggest(repoRoot);
      }
    }
  }
  return { stacks, suggested };
}

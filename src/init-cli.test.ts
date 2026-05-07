import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from './utils/run.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI_PATH = join(HERE, '..', 'dist', 'init-cli.js');

function makeFixtureRepo(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'dstack-init-cli-')));
  mkdirSync(join(root, '.git'));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'fixture' }));
  return root;
}

describe('init-cli', () => {
  let fixtureRepo: string | null = null;

  afterEach(() => {
    if (fixtureRepo) {
      rmSync(fixtureRepo, { recursive: true, force: true });
      fixtureRepo = null;
    }
  });

  it('prints JSON InferenceResult on `infer <repo>`', async () => {
    fixtureRepo = makeFixtureRepo();
    const result = await run('node', [CLI_PATH, 'infer', fixtureRepo]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const json = JSON.parse(result.stdout) as { detected: { stacks: unknown }; draftConfig: unknown };
    expect(json).toHaveProperty('detected');
    expect(json).toHaveProperty('draftConfig');
    expect(json.detected).toHaveProperty('stacks');
  });

  it('uses cwd when no repo argument', async () => {
    fixtureRepo = makeFixtureRepo();
    const result = await run('node', [CLI_PATH, 'infer'], { cwd: fixtureRepo });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const json = JSON.parse(result.stdout) as { detected: { stacks: unknown } };
    expect(json.detected).toHaveProperty('stacks');
  });

  it('exits 1 with usage error on missing subcommand', async () => {
    const result = await run('node', [CLI_PATH]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toMatch(/usage:/i);
  });

  it('exits 1 with usage error on unknown subcommand', async () => {
    const result = await run('node', [CLI_PATH, 'frobulate']);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toMatch(/usage:|unknown/i);
  });
});

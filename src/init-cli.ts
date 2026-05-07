#!/usr/bin/env node
import { resolve } from 'node:path';
import { inferFromRepo } from './init/infer.js';

function usage(): void {
  process.stderr.write('init-cli: usage: init-cli infer [<repo-path>]\n');
}

async function main(): Promise<number> {
  const [, , subcommand, repoArg] = process.argv;

  if (!subcommand) {
    usage();
    return 1;
  }

  if (subcommand !== 'infer') {
    process.stderr.write(`init-cli: unknown subcommand "${subcommand}"\n`);
    usage();
    return 1;
  }

  try {
    const repo = resolve(repoArg ?? process.cwd());
    const result = inferFromRepo(repo);
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    return 0;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`init-cli: ${message}\n`);
    return 1;
  }
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`init-cli: fatal: ${message}\n`);
    process.exit(1);
  },
);

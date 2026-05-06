import { describe, it, expect } from 'vitest';
import { decideEntryGate } from './entry.js';

describe('decideEntryGate', () => {
  it('allows when the target file is outside any git repo', () => {
    const result = decideEntryGate({
      worktreeRoot: null,
      targetFile: '/Users/x/.zshrc',
      projectConfig: null,
      currentSpecPointer: { kind: 'missing' },
      specFileExists: false,
    });
    expect(result.allow).toBe(true);
  });

  it('allows when respect_metaswarm is true', () => {
    const result = decideEntryGate({
      worktreeRoot: '/repo',
      targetFile: '/repo/src/x.ts',
      projectConfig: { respect_metaswarm: true },
      currentSpecPointer: { kind: 'missing' },
      specFileExists: false,
    });
    expect(result.allow).toBe(true);
    expect(result.reason).toMatch(/metaswarm/i);
  });

  it('blocks when no spec pointer exists', () => {
    const result = decideEntryGate({
      worktreeRoot: '/repo',
      targetFile: '/repo/src/x.ts',
      projectConfig: { respect_metaswarm: false },
      currentSpecPointer: { kind: 'missing' },
      specFileExists: false,
    });
    expect(result.allow).toBe(false);
    expect(result.reason).toMatch(/spec/i);
    expect(result.reason).toMatch(/start-task|brainstorm|set-spec/i);
  });

  it('blocks when spec pointer points at a missing file', () => {
    const result = decideEntryGate({
      worktreeRoot: '/repo',
      targetFile: '/repo/src/x.ts',
      projectConfig: { respect_metaswarm: false },
      currentSpecPointer: { kind: 'present', path: 'docs/specs/missing.md' },
      specFileExists: false,
    });
    expect(result.allow).toBe(false);
    expect(result.reason).toMatch(/broken|missing/i);
  });

  it('allows when pointer is present and the spec file exists', () => {
    const result = decideEntryGate({
      worktreeRoot: '/repo',
      targetFile: '/repo/src/x.ts',
      projectConfig: { respect_metaswarm: false },
      currentSpecPointer: { kind: 'present', path: 'docs/specs/x.md' },
      specFileExists: true,
    });
    expect(result.allow).toBe(true);
  });

  it('allows when there is no project config (greenfield repo with no .dstack.yml)', () => {
    const result = decideEntryGate({
      worktreeRoot: '/repo',
      targetFile: '/repo/src/x.ts',
      projectConfig: null,
      currentSpecPointer: { kind: 'missing' },
      specFileExists: false,
    });
    expect(result.allow).toBe(true);
    expect(result.reason).toMatch(/no .dstack/i);
  });

  it('allows writes to .dstack/* even when no spec pointer exists (bootstrap)', () => {
    const result = decideEntryGate({
      worktreeRoot: '/repo',
      targetFile: '/repo/.dstack/current-spec',
      projectConfig: { respect_metaswarm: false },
      currentSpecPointer: { kind: 'missing' },
      specFileExists: false,
    });
    expect(result.allow).toBe(true);
  });

  it('allows edits to spec files in docs/superpowers/specs/', () => {
    const result = decideEntryGate({
      worktreeRoot: '/repo',
      targetFile: '/repo/docs/superpowers/specs/2026-05-06-feature.md',
      projectConfig: { respect_metaswarm: false },
      currentSpecPointer: { kind: 'missing' },
      specFileExists: false,
    });
    expect(result.allow).toBe(true);
  });

  it('allows edits to plan files in docs/superpowers/plans/', () => {
    const result = decideEntryGate({
      worktreeRoot: '/repo',
      targetFile: '/repo/docs/superpowers/plans/2026-05-06-feature.md',
      projectConfig: { respect_metaswarm: false },
      currentSpecPointer: { kind: 'missing' },
      specFileExists: false,
    });
    expect(result.allow).toBe(true);
  });
});

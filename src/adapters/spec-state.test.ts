import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  readCurrentSpecPointer,
  setCurrentSpecPointer,
  clearTaskState,
  writeTaskMeta,
  readTaskMeta,
} from './spec-state.js';

describe('spec-state', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'dstack-state-'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  describe('readCurrentSpecPointer', () => {
    it('returns kind=missing when .dstack/ does not exist', () => {
      const result = readCurrentSpecPointer(root);
      expect(result.kind).toBe('missing');
    });

    it('returns kind=present with the path content when pointer exists', () => {
      mkdirSync(join(root, '.dstack'));
      writeFileSync(join(root, '.dstack', 'current-spec'), 'docs/specs/foo.md\n');
      const result = readCurrentSpecPointer(root);
      expect(result.kind).toBe('present');
      if (result.kind === 'present') {
        expect(result.path).toBe('docs/specs/foo.md');
      }
    });
  });

  describe('setCurrentSpecPointer', () => {
    it('creates .dstack/ if missing and writes the pointer', () => {
      setCurrentSpecPointer(root, 'docs/specs/x.md');
      expect(existsSync(join(root, '.dstack', 'current-spec'))).toBe(true);
      const result = readCurrentSpecPointer(root);
      expect(result.kind).toBe('present');
      if (result.kind === 'present') {
        expect(result.path).toBe('docs/specs/x.md');
      }
    });
  });

  describe('writeTaskMeta + readTaskMeta', () => {
    it('writes and reads back the metadata', () => {
      writeTaskMeta(root, {
        name: 'fix login',
        sessionId: 'abc123',
        branch: 'feat/fix-login',
        startedAt: '2026-05-06T12:00:00Z',
      });
      const result = readTaskMeta(root);
      expect(result.kind).toBe('present');
      if (result.kind === 'present') {
        expect(result.meta.name).toBe('fix login');
        expect(result.meta.branch).toBe('feat/fix-login');
      }
    });

    it('returns missing when no task-meta.json exists', () => {
      const result = readTaskMeta(root);
      expect(result.kind).toBe('missing');
    });
  });

  describe('clearTaskState', () => {
    it('removes all three state files but leaves .dstack/ directory', () => {
      mkdirSync(join(root, '.dstack'));
      writeFileSync(join(root, '.dstack', 'current-spec'), 'x');
      writeFileSync(join(root, '.dstack', 'current-plan'), 'y');
      writeFileSync(join(root, '.dstack', 'task-meta.json'), '{}');
      clearTaskState(root);
      expect(existsSync(join(root, '.dstack', 'current-spec'))).toBe(false);
      expect(existsSync(join(root, '.dstack', 'current-plan'))).toBe(false);
      expect(existsSync(join(root, '.dstack', 'task-meta.json'))).toBe(false);
      expect(existsSync(join(root, '.dstack'))).toBe(true);
    });

    it('is idempotent — does nothing when nothing exists', () => {
      clearTaskState(root);
      expect(existsSync(join(root, '.dstack'))).toBe(false);
    });
  });
});

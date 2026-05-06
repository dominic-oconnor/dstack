import { describe, it, expect } from 'vitest';
import { matchBashCommand } from './bash-cmd.js';

describe('matchBashCommand', () => {
  it('returns ["commit"] for "git commit"', () => {
    expect(matchBashCommand('git commit')).toEqual(['commit']);
  });

  it('returns ["commit"] for "git commit -m \\"msg\\""', () => {
    expect(matchBashCommand('git commit -m "msg"')).toEqual(['commit']);
  });

  it('returns ["commit"] for "git commit --amend"', () => {
    expect(matchBashCommand('git commit --amend')).toEqual(['commit']);
  });

  it('returns ["commit-tree"] (NOT commit) for "git commit-tree"', () => {
    expect(matchBashCommand('git commit-tree -p HEAD')).toEqual(['commit-tree']);
  });

  it('returns ["push"] for "git push"', () => {
    expect(matchBashCommand('git push')).toEqual(['push']);
  });

  it('returns ["push"] for "git push origin main"', () => {
    expect(matchBashCommand('git push origin main')).toEqual(['push']);
  });

  it('returns ["pr-create"] for "gh pr create"', () => {
    expect(matchBashCommand('gh pr create')).toEqual(['pr-create']);
  });

  it('returns ["other"] for unrelated commands', () => {
    expect(matchBashCommand('echo hello')).toEqual(['other']);
    expect(matchBashCommand('npm install')).toEqual(['other']);
  });

  it('handles && chains and returns all matched kinds in order', () => {
    expect(matchBashCommand('git add . && git commit -m "x"')).toEqual(['other', 'commit']);
    expect(matchBashCommand('git commit && git push')).toEqual(['commit', 'push']);
  });

  it('handles ; chains', () => {
    expect(matchBashCommand('git commit; git push')).toEqual(['commit', 'push']);
  });

  it('handles || chains', () => {
    expect(matchBashCommand('git commit || echo failed')).toEqual(['commit', 'other']);
  });

  it('strips leading whitespace inside chained segments', () => {
    expect(matchBashCommand('git add . &&    git commit -m "x"')).toEqual(['other', 'commit']);
  });

  it('does not treat "git commit" inside a quoted echo as a real commit', () => {
    expect(matchBashCommand('echo "git commit"')).toEqual(['other']);
  });
});

// Regex-based parser. Not a real shell parser — accepts false positives on
// string literals (rare in real Claude Code Bash invocations; cost of a false
// block is low). False NEGATIVES are forbidden by design.

export type CommandKind = 'commit' | 'push' | 'pr-create' | 'commit-tree' | 'other';

const PATTERNS: { kind: CommandKind; regex: RegExp }[] = [
  // commit-tree must be checked BEFORE commit (otherwise "commit" prefix matches both).
  { kind: 'commit-tree', regex: /^git\s+commit-tree(\s|$)/ },
  { kind: 'commit', regex: /^git\s+commit(\s|$)/ },
  { kind: 'push', regex: /^git\s+push(\s|$)/ },
  { kind: 'pr-create', regex: /^gh\s+pr\s+create(\s|$)/ },
];

function classify(segment: string): CommandKind {
  const trimmed = segment.trim();
  for (const { kind, regex } of PATTERNS) {
    if (regex.test(trimmed)) return kind;
  }
  return 'other';
}

/**
 * Parse a Bash command and return the kinds present, in order.
 * Splits on `&&`, `;`, `||`. Pipes (`|`) are NOT split.
 */
export function matchBashCommand(command: string): CommandKind[] {
  const segments = command.split(/\s*(?:&&|\|\||;)\s*/);
  return segments.map(classify);
}

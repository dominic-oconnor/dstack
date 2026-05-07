import { existsSync, openSync, readSync, statSync, closeSync } from 'node:fs';

const MAX_TAIL_BYTES = 1024 * 1024; // 1 MB
const TRUNCATE_AT = 80;

export interface TranscriptTail {
  lastAssistantText: string | null;
  truncatedAt: number;
}

interface AssistantEvent {
  type: 'assistant';
  message: { content: Array<{ type: string; text?: string }> };
}

function isAssistantEvent(value: unknown): value is AssistantEvent {
  if (typeof value !== 'object' || value === null) return false;
  const obj = value as Record<string, unknown>;
  if (obj.type !== 'assistant') return false;
  const msg = obj.message;
  if (typeof msg !== 'object' || msg === null) return false;
  const content = (msg as Record<string, unknown>).content;
  return Array.isArray(content);
}

function extractText(event: AssistantEvent): string {
  return event.message.content
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text ?? '')
    .join('');
}

function readTail(path: string): string {
  const stat = statSync(path);
  if (stat.size === 0) return '';
  const fd = openSync(path, 'r');
  try {
    const start = Math.max(0, stat.size - MAX_TAIL_BYTES);
    const length = stat.size - start;
    const buf = Buffer.alloc(length);
    readSync(fd, buf, 0, length, start);
    return buf.toString('utf8');
  } finally {
    closeSync(fd);
  }
}

export function readLastAssistantMessage(transcriptPath: string): TranscriptTail {
  try {
    if (!existsSync(transcriptPath)) {
      return { lastAssistantText: null, truncatedAt: 0 };
    }
    const text = readTail(transcriptPath);
    if (text.length === 0) {
      return { lastAssistantText: null, truncatedAt: 0 };
    }
    const lines = text.split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i]?.trim();
      if (!line) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      if (isAssistantEvent(parsed)) {
        const fullText = extractText(parsed);
        if (fullText.length === 0) continue;
        if (fullText.length <= TRUNCATE_AT) {
          return { lastAssistantText: fullText, truncatedAt: fullText.length };
        }
        return {
          lastAssistantText: fullText.slice(0, TRUNCATE_AT) + '…',
          truncatedAt: TRUNCATE_AT,
        };
      }
    }
    return { lastAssistantText: null, truncatedAt: 0 };
  } catch {
    return { lastAssistantText: null, truncatedAt: 0 };
  }
}

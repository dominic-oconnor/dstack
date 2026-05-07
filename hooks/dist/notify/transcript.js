import { existsSync, openSync, readSync, statSync, closeSync } from 'node:fs';
const MAX_TAIL_BYTES = 1024 * 1024; // 1 MB
const TRUNCATE_AT = 80;
function isAssistantEvent(value) {
    if (typeof value !== 'object' || value === null)
        return false;
    const obj = value;
    if (obj.type !== 'assistant')
        return false;
    const msg = obj.message;
    if (typeof msg !== 'object' || msg === null)
        return false;
    const content = msg.content;
    return Array.isArray(content);
}
function extractText(event) {
    return event.message.content
        .filter((block) => block.type === 'text' && typeof block.text === 'string')
        .map((block) => block.text ?? '')
        .join('');
}
function readTail(path) {
    const stat = statSync(path);
    if (stat.size === 0)
        return '';
    const fd = openSync(path, 'r');
    try {
        const start = Math.max(0, stat.size - MAX_TAIL_BYTES);
        const length = stat.size - start;
        const buf = Buffer.alloc(length);
        readSync(fd, buf, 0, length, start);
        return buf.toString('utf8');
    }
    finally {
        closeSync(fd);
    }
}
export function readLastAssistantMessage(transcriptPath) {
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
            if (!line)
                continue;
            let parsed;
            try {
                parsed = JSON.parse(line);
            }
            catch {
                continue;
            }
            if (isAssistantEvent(parsed)) {
                const fullText = extractText(parsed);
                if (fullText.length === 0)
                    continue;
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
    }
    catch {
        return { lastAssistantText: null, truncatedAt: 0 };
    }
}
//# sourceMappingURL=transcript.js.map
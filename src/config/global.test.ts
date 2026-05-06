import { describe, it, expect } from 'vitest';
import { GlobalConfigSchema, parseGlobalConfig } from './global.js';

describe('GlobalConfigSchema', () => {
  it('accepts a fully populated config', () => {
    const result = GlobalConfigSchema.safeParse({
      slack: {
        webhookUrl: 'https://hooks.slack.com/services/T/B/abc',
        throttleNotificationSeconds: 60,
      },
      metarelay: { configPath: '~/.metarelay/config.yaml' },
    });
    expect(result.success).toBe(true);
  });

  it('accepts a minimal config (no slack webhook yet)', () => {
    const result = GlobalConfigSchema.safeParse({});
    expect(result.success).toBe(true);
  });

  it('rejects a non-https slack webhook', () => {
    const result = GlobalConfigSchema.safeParse({
      slack: { webhookUrl: 'http://example.com', throttleNotificationSeconds: 60 },
    });
    expect(result.success).toBe(false);
  });

  it('defaults throttleNotificationSeconds to 60', () => {
    const result = GlobalConfigSchema.parse({
      slack: { webhookUrl: 'https://hooks.slack.com/services/X' },
    });
    expect(result.slack?.throttleNotificationSeconds).toBe(60);
  });

  it('parseGlobalConfig handles missing/invalid JSON gracefully', () => {
    const bad = parseGlobalConfig('not json');
    expect(bad.ok).toBe(false);
  });

  it('parseGlobalConfig returns ok with parsed data on valid input', () => {
    const good = parseGlobalConfig('{"slack":{"webhookUrl":"https://hooks.slack.com/services/x"}}');
    expect(good.ok).toBe(true);
    if (good.ok) {
      expect(good.config.slack?.throttleNotificationSeconds).toBe(60);
    }
  });
});

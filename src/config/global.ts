import { z } from 'zod';

export const GlobalConfigSchema = z
  .object({
    slack: z
      .object({
        webhookUrl: z
          .string()
          .url()
          .refine((u) => u.startsWith('https://'), { message: 'webhookUrl must be https' }),
        throttleNotificationSeconds: z.number().int().nonnegative().default(60),
      })
      .optional(),
    metarelay: z
      .object({
        configPath: z.string().default('~/.metarelay/config.yaml'),
      })
      .optional(),
  })
  .strict();

export type GlobalConfig = z.infer<typeof GlobalConfigSchema>;

export type ParseResult =
  | { ok: true; config: GlobalConfig }
  | { ok: false; errors: string[] };

export function parseGlobalConfig(jsonText: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch (e) {
    return { ok: false, errors: [`JSON parse error: ${(e as Error).message}`] };
  }
  const result = GlobalConfigSchema.safeParse(raw);
  if (result.success) {
    return { ok: true, config: result.data };
  }
  return {
    ok: false,
    errors: result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
  };
}

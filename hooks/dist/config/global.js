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
export function parseGlobalConfig(jsonText) {
    let raw;
    try {
        raw = JSON.parse(jsonText);
    }
    catch (e) {
        return { ok: false, errors: [`JSON parse error: ${e.message}`] };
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
//# sourceMappingURL=global.js.map
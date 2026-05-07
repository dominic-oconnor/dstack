import { z } from 'zod';
import { parse as parseYaml } from 'yaml';

const SlackEventSchema = z.enum([
  'notification',
  'stop',
  'prePushFail',
  'postPushSuccess',
  'manual-ping',
]);

const ARGV_MESSAGE =
  'must be a non-empty array of argv strings, e.g., ["npm","run","lint"]';
const argvSchema = z
  .array(z.string(), { invalid_type_error: ARGV_MESSAGE, required_error: ARGV_MESSAGE })
  .min(1, ARGV_MESSAGE);

export const ProjectConfigSchema = z
  .object({
    version: z.literal(1),
    respect_metaswarm: z.boolean().default(false),
    git: z.object({
      baseBranch: z.string().min(1),
    }),
    gates: z.object({
      entry: z.object({
        enabled: z.boolean(),
      }),
      preCommit: z.object({
        enabled: z.boolean(),
        lint: argvSchema.nullable().optional(),
        build: argvSchema.nullable().optional(),
        test: argvSchema.nullable().optional(),
      }),
      prePush: z.object({
        enabled: z.boolean(),
        bypassMinDiffLines: z.number().int().nonnegative().default(10),
        codeReviewer: z.object({ enabled: z.boolean() }).default({ enabled: true }),
        sonarqube: z
          .object({
            enabled: z.boolean(),
            minDiffLines: z.number().int().nonnegative().default(200),
            command: argvSchema.default(['sonar-scanner']),
          })
          .default({ enabled: false, minDiffLines: 200, command: ['sonar-scanner'] }),
        coderabbit: z
          .object({
            enabled: z.boolean(),
            minDiffLines: z.number().int().nonnegative().default(200),
          })
          .default({ enabled: false, minDiffLines: 200 }),
        gtg: z.object({ enabled: z.boolean() }).default({ enabled: true }),
      }),
    }),
    notifications: z.object({
      slack: z.object({
        enabled: z.boolean(),
        events: z.array(SlackEventSchema).default([]),
      }),
    }),
    metarelay: z
      .object({
        compose: z.enum(['auto', 'always', 'never']).default('auto'),
      })
      .default({ compose: 'auto' }),
  })
  .strict();

export type ProjectConfig = z.infer<typeof ProjectConfigSchema>;

export type ParseResult =
  | { ok: true; config: ProjectConfig }
  | { ok: false; errors: string[] };

export function parseProjectConfig(yamlText: string): ParseResult {
  let raw: unknown;
  try {
    raw = parseYaml(yamlText);
  } catch (e) {
    return { ok: false, errors: [`YAML parse error: ${(e as Error).message}`] };
  }
  const result = ProjectConfigSchema.safeParse(raw);
  if (result.success) {
    return { ok: true, config: result.data };
  }
  return {
    ok: false,
    errors: result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
  };
}

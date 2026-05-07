// src/cli.ts
import { dirname, join } from 'node:path';
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseDocument } from 'yaml';
import { getWorktreeRoot } from './adapters/git.js';
import { readCurrentSpecPointer } from './adapters/spec-state.js';
import { loadProjectConfigFromDisk, loadGlobalConfigFromDisk } from './config/load.js';
import { sendSlack, readNudgeShown, markNudgeShown } from './adapters/slack.js';
import { buildSessionContext, formatMessage, type SlackEvent } from './notify/format.js';
import { readLastAssistantMessage } from './notify/transcript.js';
import { decideEntryGate, type GateDecision } from './gates/entry.js';
import { decidePreCommitGate } from './gates/pre-commit.js';
import { decidePrePushGate } from './gates/pre-push.js';
import { matchBashCommand } from './adapters/bash-cmd.js';
import { computeChangeset } from './adapters/changeset.js';
import { findPRForBranch } from './adapters/pr.js';
import { runGtg } from './adapters/gtg.js';
import { runPrReview } from './adapters/pr-review.js';
import { detectMetarelay, decideMetarelayCompose } from './adapters/metarelay.js';
import { run } from './utils/run.js';

interface HookInput {
  hook_event_name?: string;
  tool_name?: string;
  message?: string;
  tool_input?: {
    file_path?: string;
    notebook_path?: string;
    command?: string;
  };
  cwd?: string;
  session_id?: string;
  transcript_path?: string;
}

export interface HookHandlers {
  handlePreEdit: (input: HookInput) => Promise<GateDecision>;
  handlePreBash: (input: HookInput) => Promise<GateDecision>;
  handleStop: (input: HookInput) => Promise<GateDecision>;
  handleNotification: (input: HookInput) => Promise<GateDecision>;
}

export async function routeHook(
  hookName: string,
  input: HookInput,
  handlers: HookHandlers,
): Promise<GateDecision> {
  switch (hookName) {
    case 'pre-edit':
      return handlers.handlePreEdit(input);
    case 'pre-bash':
      return handlers.handlePreBash(input);
    case 'on-stop':
      return handlers.handleStop(input);
    case 'on-notification':
      return handlers.handleNotification(input);
    default:
      process.stderr.write(`dstack: unknown hook name "${hookName}"\n`);
      return { allow: true };
  }
}

function readStdin(): string {
  return readFileSync(0, 'utf8');
}

export interface PingSubcommandInputs {
  stdin: string;
  cwd: string;
}

/**
 * Runs the `ping` subcommand: posts a manual Slack ping with the message
 * read from stdin. Bypasses the notification throttle. Returns exit code.
 *
 * - Empty stdin → exit 1 with stderr.
 * - Not in a git repo → exit 1 with stderr.
 * - Slack failure → exit 0 (sendSlack logs internally; ping is informational).
 *
 * Note: bypasses the project-config event allowlist (notifications.slack.events).
 * Manual ping is user-initiated — if the user typed the command, they want it to fire.
 */
export async function runPingSubcommand(inputs: PingSubcommandInputs): Promise<number> {
  const message = inputs.stdin.trim();
  if (!message) {
    process.stderr.write('dstack ping: empty message\n');
    return 1;
  }

  const wt = await getWorktreeRoot(inputs.cwd);
  if (wt.kind !== 'inRepo') {
    process.stderr.write('dstack ping: not in a git repo\n');
    return 1;
  }

  const branch =
    (await run('git', ['branch', '--show-current'], { cwd: wt.path })).stdout.trim() || 'HEAD';
  const ctx = buildSessionContext({ repoRoot: wt.path, branch, env: process.env });
  const text = formatMessage({ type: 'manual-ping', message }, ctx);

  const home = homedir();
  const globalCfgRes = loadGlobalConfigFromDisk(home);
  const webhookUrl =
    globalCfgRes.kind === 'ok' && globalCfgRes.config.slack
      ? globalCfgRes.config.slack.webhookUrl
      : null;

  await sendSlack({
    webhookUrl,
    message: text,
    fullSid: ctx.fullSid,
    homeDir: home,
    // No throttle — manual ping always sends.
  });
  return 0;
}

export interface MetarelayStatusInputs {
  homeDir: string;
  cwd: string;
}

/**
 * Runs the `metarelay-status` subcommand: emits a formatted status report
 * describing how dstack will compose with metarelay in the current repo.
 * Always returns exit 0 unless not in a git repo (exit 1).
 */
export async function runMetarelayStatus(inputs: MetarelayStatusInputs): Promise<number> {
  const wt = await getWorktreeRoot(inputs.cwd);
  if (wt.kind !== 'inRepo') {
    process.stderr.write('dstack metarelay-status: not in a git repo\n');
    return 1;
  }
  const projectCfgRes = loadProjectConfigFromDisk(wt.path);
  const compose =
    projectCfgRes.kind === 'ok' ? projectCfgRes.config.metarelay.compose : 'auto';
  const detection = detectMetarelay(inputs.homeDir);
  const decision = decideMetarelayCompose(detection, compose);

  const lines: string[] = [];
  if (decision.compose) {
    if (decision.reason === 'auto-detected') {
      lines.push('metarelay: configured');
      lines.push(`  Config:    ${decision.configPath ?? ''}`);
      lines.push(`  Compose:   ${compose}`);
      const handlers = decision.handlers ?? [];
      lines.push(`  Handlers:  ${handlers.length} found`);
      for (const h of handlers) {
        lines.push(`    - ${h.name} (event: ${h.event}, action: ${h.action})`);
      }
      lines.push('');
      lines.push(
        '  Note: liveness not verified. Run `metarelay status` to confirm the daemon is running.',
      );
    } else {
      // forced-always
      lines.push('metarelay: forced (compose: always in .dstack.yml)');
      lines.push('  No config detected. dstack will compose as if metarelay were available.');
    }
  } else {
    if (decision.reason === 'forced-never') {
      lines.push('metarelay: disabled by .dstack.yml (metarelay.compose: never)');
      lines.push('');
      lines.push('  Run /dstack:metarelay enable to override.');
    } else if (decision.reason === 'not-configured') {
      lines.push('metarelay: not configured');
      lines.push('');
      lines.push('  Run /dstack:metarelay install for setup instructions.');
    } else {
      // invalid-config
      lines.push('metarelay: invalid config');
      lines.push(`  Error: ${decision.details ?? 'unknown'}`);
      lines.push('  Run /dstack:metarelay install to start fresh.');
    }
  }
  process.stdout.write(lines.join('\n') + '\n');
  return 0;
}

/**
 * Runs the `metarelay-handlers` subcommand: prints the bundled
 * templates/metarelay-handlers.yml to stdout. Returns exit code.
 */
// eslint-disable-next-line @typescript-eslint/require-await
export async function runMetarelayHandlers(): Promise<number> {
  // Resolve templates/metarelay-handlers.yml relative to this CLI's location.
  // Built artifact lives at hooks/dist/cli.js → ../../templates/metarelay-handlers.yml.
  // Source lives at src/cli.ts → ../templates/metarelay-handlers.yml.
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, '..', '..', 'templates', 'metarelay-handlers.yml'),
    join(here, '..', 'templates', 'metarelay-handlers.yml'),
  ];
  for (const p of candidates) {
    if (existsSync(p)) {
      const text = readFileSync(p, 'utf8');
      process.stdout.write(text);
      return 0;
    }
  }
  process.stderr.write('dstack metarelay-handlers: template file not found\n');
  return 1;
}

export interface MetarelayToggleInputs {
  action: 'enable' | 'disable';
  cwd: string;
}

/**
 * Runs the `metarelay-toggle` subcommand: writes `metarelay.compose: always`
 * (enable) or `metarelay.compose: never` (disable) to the project's
 * .dstack.yml. Uses YAML's parseDocument to preserve comments on round-trip,
 * and writes via temp+rename for atomicity.
 */
export async function runMetarelayToggle(inputs: MetarelayToggleInputs): Promise<number> {
  if (inputs.action !== 'enable' && inputs.action !== 'disable') {
    process.stderr.write(
      `dstack metarelay-toggle: unknown action "${String(inputs.action)}"\n`,
    );
    return 1;
  }
  const wt = await getWorktreeRoot(inputs.cwd);
  if (wt.kind !== 'inRepo') {
    process.stderr.write('dstack metarelay-toggle: not in a git repo\n');
    return 1;
  }
  const yamlPath = join(wt.path, '.dstack.yml');
  if (!existsSync(yamlPath)) {
    process.stderr.write(`dstack metarelay-toggle: ${yamlPath} not found\n`);
    return 1;
  }
  const text = readFileSync(yamlPath, 'utf8');
  let doc;
  try {
    doc = parseDocument(text);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`dstack metarelay-toggle: parse error: ${msg}\n`);
    return 1;
  }
  const newValue = inputs.action === 'enable' ? 'always' : 'never';
  doc.setIn(['metarelay', 'compose'], newValue);
  // Atomic write
  const tmpPath = `${yamlPath}.tmp`;
  writeFileSync(tmpPath, doc.toString(), 'utf8');
  renameSync(tmpPath, yamlPath);
  process.stdout.write(`Set metarelay.compose: ${newValue} in .dstack.yml\n`);
  return 0;
}

const METARELAY_NUDGE =
  '💡 Tip: Add metarelay to ping you on PR reviews/comments. Run /dstack:metarelay install.';

export interface ShipNotifyInputs {
  prUrl: string | null;
  cwd: string;
  homeDir: string;
}

/**
 * Runs the `ship-notify` subcommand: posts the postPushSuccess Slack ping
 * with the PR URL, optionally appending a one-time-per-session metarelay
 * nudge for users who have not yet configured metarelay.
 *
 * - Not in a git repo → exit 1.
 * - Slack failure → exit 0 (informational; never blocks shipping).
 * - No throttle: ship is rare and user-initiated.
 */
export async function runShipNotifySubcommand(inputs: ShipNotifyInputs): Promise<number> {
  const wt = await getWorktreeRoot(inputs.cwd);
  if (wt.kind !== 'inRepo') {
    process.stderr.write('dstack ship-notify: not in a git repo\n');
    return 1;
  }

  // Build session context.
  const branch =
    (await run('git', ['branch', '--show-current'], { cwd: wt.path })).stdout.trim() ||
    'HEAD';
  const ctx = buildSessionContext({ repoRoot: wt.path, branch, env: process.env });

  // Decide nudge.
  const projectCfgRes = loadProjectConfigFromDisk(wt.path);
  const compose =
    projectCfgRes.kind === 'ok' ? projectCfgRes.config.metarelay.compose : 'auto';
  const detection = detectMetarelay(inputs.homeDir);
  const decision = decideMetarelayCompose(detection, compose);
  let nudge: string | null = null;
  if (
    !decision.compose &&
    decision.reason === 'not-configured' &&
    !readNudgeShown(inputs.homeDir, ctx.fullSid)
  ) {
    nudge = METARELAY_NUDGE;
    markNudgeShown(inputs.homeDir, ctx.fullSid);
  }

  // Format and send.
  const text = formatMessage(
    { type: 'postPushSuccess', prUrl: inputs.prUrl, nudge },
    ctx,
  );

  const globalCfgRes = loadGlobalConfigFromDisk(inputs.homeDir);
  const webhookUrl =
    globalCfgRes.kind === 'ok' && globalCfgRes.config.slack
      ? globalCfgRes.config.slack.webhookUrl
      : null;

  await sendSlack({
    webhookUrl,
    message: text,
    fullSid: ctx.fullSid,
    homeDir: inputs.homeDir,
    // No throttle — manual ship-notify always sends.
  });
  return 0;
}

function emitDecision(decision: GateDecision): never {
  if (!decision.allow && decision.reason) {
    process.stdout.write(JSON.stringify({ decision: 'block', reason: decision.reason }));
  }
  process.exit(0);
}

async function handlePreEdit(input: HookInput): Promise<GateDecision> {
  const targetFile = input.tool_input?.file_path ?? input.tool_input?.notebook_path;
  if (!targetFile) return { allow: true };
  const startDir = dirname(targetFile);
  const wt = await getWorktreeRoot(startDir);
  if (wt.kind !== 'inRepo') return { allow: true };
  const cfgRes = loadProjectConfigFromDisk(wt.path);
  let projectConfig: { respect_metaswarm: boolean } | null = null;
  if (cfgRes.kind === 'ok') projectConfig = { respect_metaswarm: cfgRes.config.respect_metaswarm };
  else if (cfgRes.kind === 'invalid') {
    process.stderr.write(
      `dstack: invalid .dstack.yml — failing open. Errors: ${cfgRes.errors.join(', ')}\n`,
    );
    return { allow: true };
  }
  const pointer = readCurrentSpecPointer(wt.path);
  const specFileExists =
    pointer.kind === 'present'
      ? existsSync(pointer.path.startsWith('/') ? pointer.path : `${wt.path}/${pointer.path}`)
      : false;
  return decideEntryGate({
    worktreeRoot: wt.path,
    targetFile,
    projectConfig,
    currentSpecPointer: pointer,
    specFileExists,
  });
}

async function handlePreBash(input: HookInput): Promise<GateDecision> {
  const command = input.tool_input?.command;
  if (!command) return { allow: true };

  const cwd = input.cwd ?? process.cwd();
  const wt = await getWorktreeRoot(cwd);
  if (wt.kind !== 'inRepo') return { allow: true };

  const cfgRes = loadProjectConfigFromDisk(wt.path);
  if (cfgRes.kind === 'invalid') {
    process.stderr.write(
      `dstack: invalid .dstack.yml — failing open. Errors: ${cfgRes.errors.join(', ')}\n`,
    );
    return { allow: true };
  }
  const projectConfig = cfgRes.kind === 'ok' ? cfgRes.config : null;

  const kinds = matchBashCommand(command);
  const hasCommit = kinds.includes('commit');
  const hasPushOrPR = kinds.includes('push') || kinds.includes('pr-create');
  if (!hasCommit && !hasPushOrPR) return { allow: true };

  if (hasCommit) {
    const isInRebase = existsSync(`${wt.path}/.git/rebase-merge`);
    const preCommitProjectConfig =
      projectConfig === null
        ? null
        : {
            respect_metaswarm: projectConfig.respect_metaswarm,
            gates: {
              preCommit: {
                enabled: projectConfig.gates.preCommit.enabled,
                lint: projectConfig.gates.preCommit.lint ?? null,
                build: projectConfig.gates.preCommit.build ?? null,
                test: projectConfig.gates.preCommit.test ?? null,
              },
            },
          };
    const decision = await decidePreCommitGate({
      projectConfig: preCommitProjectConfig,
      isInRebase,
      runCommand: async (argv) => {
        const [head, ...rest] = argv;
        if (!head) return { ok: false, stdout: '', stderr: 'empty command' };
        const r = await run(head, rest, { cwd: wt.path });
        return { ok: r.ok, stdout: r.stdout, stderr: r.stderr };
      },
    });
    if (!decision.allow) return decision;
  }

  if (hasPushOrPR && projectConfig !== null) {
    const branch =
      (await run('git', ['branch', '--show-current'], { cwd: wt.path })).stdout.trim() || 'HEAD';
    const latestMsg = (await run('git', ['log', '-1', '--pretty=%B'], { cwd: wt.path })).stdout;
    const changeset = await computeChangeset(wt.path, projectConfig.git.baseBranch);
    const decision = await decidePrePushGate({
      projectConfig,
      repoRoot: wt.path,
      branch,
      env: process.env,
      latestCommitMessage: latestMsg,
      changeset,
      runPrReview,
      runSonar: async (argv, root) => {
        const [head, ...rest] = argv;
        if (!head) return { ok: false, criticalIssues: [] };
        const r = await run(head, rest, { cwd: root });
        const critical = r.stdout
          .split('\n')
          .filter((line) => /CRITICAL|critical/i.test(line))
          .map((line) => line.trim());
        return { ok: r.ok, criticalIssues: critical };
      },
      // eslint-disable-next-line @typescript-eslint/require-await
      runCoderabbit: async () => ({ ok: true, blockers: [] as string[] }), // Plan 4 wires this for real.
      findPR: findPRForBranch,
      runGtg,
    });
    if (!decision.allow) {
      // Fire Slack on pre-push failure (per spec §8 prePushFail event).
      await fireSlackForHook(
        input,
        { type: 'prePushFail', reason: decision.reason ?? 'unknown' },
        /* throttle */ false,
      );
      return decision;
    }
  }

  return { allow: true };
}

export async function handleStop(input: HookInput): Promise<GateDecision> {
  let lastText: string | null = null;
  if (typeof input.transcript_path === 'string' && input.transcript_path.length > 0) {
    lastText = readLastAssistantMessage(input.transcript_path).lastAssistantText;
  }
  await fireSlackForHook(input, { type: 'stop', lastText }, /* throttle */ false);
  return { allow: true };
}

/**
 * Resolve the human-readable message for a Notification hook payload.
 * Claude Code emits the prompt text in `input.message`. Falls back to
 * `'permission needed'` when missing or whitespace-only so the Slack ping
 * is still meaningful.
 */
export function resolveNotificationMessage(input: HookInput): string {
  return (
    (typeof input.message === 'string' && input.message.trim()) ||
    'permission needed'
  );
}

async function handleNotification(input: HookInput): Promise<GateDecision> {
  const message = resolveNotificationMessage(input);
  await fireSlackForHook(input, { type: 'notification', message }, /* throttle */ true);
  return { allow: true };
}

/**
 * Compute session context, check config gates, and fire a Slack ping.
 * Always returns silently — Slack is informational and must never block a session.
 */
async function fireSlackForHook(
  input: HookInput,
  event: SlackEvent,
  throttle: boolean,
): Promise<void> {
  const cwd = input.cwd ?? process.cwd();
  const wt = await getWorktreeRoot(cwd);
  if (wt.kind !== 'inRepo') return;

  // Check project config: is the event opted-in?
  const projectCfgRes = loadProjectConfigFromDisk(wt.path);
  if (projectCfgRes.kind !== 'ok') return;
  const slackCfg = projectCfgRes.config.notifications.slack;
  if (!slackCfg.enabled) return;
  if (!slackCfg.events.includes(event.type)) return;

  // Load global config for the webhook URL + throttle window.
  const home = homedir();
  const globalCfgRes = loadGlobalConfigFromDisk(home);
  const webhookUrl =
    globalCfgRes.kind === 'ok' && globalCfgRes.config.slack
      ? globalCfgRes.config.slack.webhookUrl
      : null;
  const throttleWindow =
    globalCfgRes.kind === 'ok' && globalCfgRes.config.slack
      ? globalCfgRes.config.slack.throttleNotificationSeconds
      : 60;

  // Build session context.
  const branch =
    (await run('git', ['branch', '--show-current'], { cwd: wt.path })).stdout.trim() || 'HEAD';
  const ctx = buildSessionContext({ repoRoot: wt.path, branch, env: process.env });

  const message = formatMessage(event, ctx);

  // Send. Result is intentionally discarded — sendSlack logs failures internally.
  await sendSlack({
    webhookUrl,
    message,
    fullSid: ctx.fullSid,
    homeDir: home,
    ...(throttle ? { throttleWindowSeconds: throttleWindow } : {}),
  });
}

const HANDLERS: HookHandlers = {
  handlePreEdit,
  handlePreBash,
  handleStop,
  handleNotification,
};

async function dispatch(): Promise<void> {
  const subcommand = process.argv[2] ?? '';

  // Manual `ping` subcommand: read message from stdin, post to Slack.
  // Not a hook — no JSON parsing, exit code reflects success/failure.
  if (subcommand === 'ping') {
    const stdin = readStdin();
    const exitCode = await runPingSubcommand({ stdin, cwd: process.cwd() });
    process.exit(exitCode);
  }

  if (subcommand === 'metarelay-status') {
    const exit = await runMetarelayStatus({ homeDir: homedir(), cwd: process.cwd() });
    process.exit(exit);
  }

  if (subcommand === 'metarelay-handlers') {
    const exit = await runMetarelayHandlers();
    process.exit(exit);
  }

  if (subcommand === 'metarelay-toggle') {
    const action = process.argv[3] as 'enable' | 'disable';
    const exit = await runMetarelayToggle({ action, cwd: process.cwd() });
    process.exit(exit);
  }

  if (subcommand === 'ship-notify') {
    let prUrl: string | null = null;
    for (let i = 3; i < process.argv.length; i++) {
      if (process.argv[i] === '--pr-url') {
        const val = process.argv[i + 1];
        prUrl = val && val.length > 0 ? val : null;
        break;
      }
    }
    const exit = await runShipNotifySubcommand({
      prUrl,
      cwd: process.cwd(),
      homeDir: homedir(),
    });
    process.exit(exit);
  }

  const hookName = subcommand;
  const raw = readStdin();
  let input: HookInput = {};
  try {
    input = JSON.parse(raw) as HookInput;
  } catch {
    process.stderr.write('dstack: malformed hook stdin — failing open\n');
    process.exit(0);
  }
  const decision = await routeHook(hookName, input, HANDLERS);
  emitDecision(decision);
}

if (process.argv[1] && /\/cli\.js$/.test(process.argv[1])) {
  void dispatch();
}

export { dispatch };

export async function decidePreCommitGate(ctx) {
    if (ctx.projectConfig === null)
        return { allow: true };
    if (ctx.projectConfig.respect_metaswarm)
        return { allow: true };
    if (ctx.isInRebase)
        return { allow: true };
    const cfg = ctx.projectConfig.gates.preCommit;
    if (!cfg.enabled)
        return { allow: true };
    const stepsToRun = [];
    if (cfg.lint && cfg.lint.length > 0)
        stepsToRun.push({ name: 'lint', argv: cfg.lint });
    if (cfg.build && cfg.build.length > 0)
        stepsToRun.push({ name: 'build', argv: cfg.build });
    if (cfg.test && cfg.test.length > 0)
        stepsToRun.push({ name: 'test', argv: cfg.test });
    for (const step of stepsToRun) {
        const result = await ctx.runCommand(step.argv);
        if (!result.ok) {
            return {
                allow: false,
                reason: `Pre-commit gate failed at "${step.name}" step (\`${step.argv.join(' ')}\`):\n` +
                    `${result.stderr || result.stdout || '(no output)'}`,
            };
        }
    }
    return { allow: true };
}
//# sourceMappingURL=pre-commit.js.map
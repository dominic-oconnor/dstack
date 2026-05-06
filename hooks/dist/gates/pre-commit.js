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
    if (cfg.lint)
        stepsToRun.push({ name: 'lint', command: cfg.lint });
    if (cfg.build)
        stepsToRun.push({ name: 'build', command: cfg.build });
    if (cfg.test)
        stepsToRun.push({ name: 'test', command: cfg.test });
    for (const step of stepsToRun) {
        const result = await ctx.runCommand(step.command);
        if (!result.ok) {
            return {
                allow: false,
                reason: `Pre-commit gate failed at "${step.name}" step (\`${step.command}\`):\n` +
                    `${result.stderr || result.stdout || '(no output)'}`,
            };
        }
    }
    return { allow: true };
}
//# sourceMappingURL=pre-commit.js.map
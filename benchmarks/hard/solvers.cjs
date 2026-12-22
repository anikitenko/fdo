// Both solvers receive only this turn's public view. No task IDs, arm,
// success flags, grader or conversation carryover.
function offline({ files, issue, advice, attempts }) {
    const words = (s) => s.toLowerCase().match(/[a-z0-9]+/g) || [];
    const query = new Set(words([issue, ...advice].join(' ')));
    const options = (source, pattern) =>
        Array.from(source.matchAll(pattern), ([, doc, name]) => ({
            name,
            score: words(doc).filter((word) => query.has(word)).length,
        }));
    const fields = options(files['model.ts'], /\/\*\* (.*?) \*\/ (\w+):/g);
    const ports = options(files['client.ts'], /\/\*\* (.*?) \*\/\nexport function (\w+)/g);
    const choices = ports.flatMap((port) =>
        fields.map((slot) => ({
            operation: port.name,
            field: slot.name,
            score: port.score + slot.score,
        })),
    );
    const next = choices
        .sort((a, b) => b.score - a.score)
        .find(
            (c) =>
                !attempts.some(
                    (a) => a.operation === c.operation && (a.field === c.field || a.failure.startsWith('TS')),
                ),
        );
    return next ? { operation: next.operation, field: next.field } : null;
}

function incomplete(record, reason) {
    record.outcome = reason;
    return Object.assign(Error('Incomplete provider response'), { code: 'INCOMPLETE_COMPLETION' });
}

// Timings belong to a single task. Never pass budget or arm metadata to a model.
function liveSolver(model, dispatch) {
    const { transportDeadline } = require('../../src/utils/ai/gateway/transportDeadline.cjs');
    const { budget } = require('../../tests/longitudinal/adaptive/protocol.json').live;
    const dispatches = [];
    function forTask(limit = 1) {
        let remainingMs = budget.activeMs,
            observedMs = 0,
            calls = 0;
        const solve = async (input) => {
            // Unlimited trials have no promised next call.
            const pending = Number.isFinite(limit) ? Math.max(1, limit - calls) : 1;
            const affordable = Math.max(1, Math.floor(remainingMs / Math.max(1, observedMs)));
            const deadlineMs = transportDeadline({
                remainingMs,
                observedMs,
                pending: Math.min(affordable, pending),
                outputTokens: budget.replyTokens,
            });
            if (!deadlineMs) throw Error('No transport capacity');
            const record = { outcome: 'transport', deadlineMs };
            dispatches.push(record);
            calls++;
            const start = performance.now();
            const elapsed = () => Math.ceil(performance.now() - start);
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), deadlineMs);
            try {
                const answer = await dispatch(input, record, controller.signal, elapsed);
                if (elapsed() >= deadlineMs) throw incomplete(record, 'completion-timeout');
                return answer;
            } catch (error) {
                if (controller.signal.aborted)
                    throw incomplete(record, record.http === 200 ? 'body-timeout' : 'transport-timeout');
                throw error;
            } finally {
                clearTimeout(timer);
                record.elapsedMs = elapsed();
                remainingMs = Math.max(0, remainingMs - record.elapsedMs);
                observedMs = Math.max(observedMs, record.elapsedMs);
            }
        };
        solve.available = () => remainingMs > 0;
        return solve;
    }
    return Object.assign((input) => forTask()(input), { route: model, dispatches, forTask });
}

async function openrouter() {
    if (process.env.CI || process.env.DEBUG || process.env.PWDEBUG) throw Error('Live dispatch disabled');
    const { openRouterKey } = await import('../../tests/evaluation/openRouter.js');
    const { OPENROUTER_BASE_URL } = require('../../src/utils/ai/providers/openRouterProvider.cjs');
    const { routes, budget } = require('../../tests/longitudinal/adaptive/protocol.json').live;
    const model = routes.openrouter;
    if (model !== 'openrouter/free') throw Error('This study requires the free route');
    const key = await openRouterKey(model);
    return liveSolver(model, async (input, record, signal, elapsed) => {
        record.replyTokens = budget.replyTokens;
        // A single accounted POST. No SDK retries, redirects or conversation IDs.
        const response = await fetch(OPENROUTER_BASE_URL + '/chat/completions', {
            method: 'POST',
            redirect: 'error',
            signal,
            headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model,
                messages: [{ role: 'user', content: JSON.stringify(input) }],
                max_tokens: budget.replyTokens,
            }),
        });
        record.headersMs = elapsed();
        record.http = response.status;
        if (!response.ok) throw Error('Dispatch failed');
        let data;
        try {
            const text = await response.text();
            record.bodyMs = elapsed() - record.headersMs;
            data = JSON.parse(text);
        } catch (error) {
            throw incomplete(
                record,
                error.name === 'TimeoutError'
                    ? 'body-timeout'
                    : error.name === 'SyntaxError'
                      ? 'invalid-envelope'
                      : 'interrupted-body',
            );
        }
        if (!data) throw incomplete(record, 'empty-envelope');
        const choice = data.choices?.[0];
        if (typeof data.model === 'string' && /^[\w./:-]{1,120}$/.test(data.model)) record.model = data.model;
        record.outcome = choice?.finish_reason === 'length' ? 'length' : 'invalid';
        if (choice?.finish_reason !== 'stop' || typeof choice.message?.content !== 'string') return null;
        return decode(choice.message.content, record);
    });
}

function decode(text, record) {
    try {
        const { structuredText } = require('../../src/utils/ai/gateway/structuredRepair.cjs');
        const parsed = JSON.parse(structuredText(text));
        record.outcome = 'parsed';
        return parsed;
    } catch {
        record.outcome = 'invalid';
        return null;
    }
}

async function codex() {
    if (process.env.CI || process.env.DEBUG || process.env.PWDEBUG || process.env.FDO_E2E_KEEP_USER_DATA)
        throw Error('Live dispatch disabled');
    const { execFile } = require('node:child_process');
    const fs = require('node:fs/promises');
    const model = require('../../tests/longitudinal/adaptive/protocol.json').live.routes['codex-cli'];
    // Use FDO's native CLI validation and OS-isolated temporary profile. No
    // tools, inherited project configuration or prior turn reaches the solver.
    const bundle = await require('esbuild').build({
        stdin: {
            resolveDir: process.cwd(),
            contents:
                "export {resolveCodexCliInvocation} from './src/utils/ai/codex/codexCli';" +
                "export {createPluginAssistantIsolation,CODEX_PROPOSAL_FEATURES} from './src/utils/plugins/security/pluginAssistantIsolation';",
        },
        platform: 'node',
        packages: 'external',
        format: 'cjs',
        write: false,
        bundle: true,
    });
    const runtime = { exports: {} };
    new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(require, runtime, runtime.exports);
    const { resolveCodexCliInvocation, createPluginAssistantIsolation, CODEX_PROPOSAL_FEATURES } = runtime.exports;
    const invocation = await resolveCodexCliInvocation();
    return liveSolver(model, async (input, record, signal) => {
        record.model = model;
        const session = await createPluginAssistantIsolation(invocation, 'codex-cli', [process.cwd()]);
        try {
            if (!session.osSandbox) throw Error('Host isolation required');
            const file = require('node:path').join(session.options.cwd, 'answer.txt');
            const args = [
                ...session.args,
                'exec',
                '--ephemeral',
                '--ignore-user-config',
                '--ignore-rules',
                '--sandbox',
                'read-only',
                '--skip-git-repo-check',
                '--model',
                model,
                '--output-last-message',
                file,
            ];
            for (const name of [
                ...CODEX_PROPOSAL_FEATURES,
                'hooks',
                'daemon_auto_start',
                'unbounded_connection_retries',
            ])
                args.push('-c', 'features.' + name + '=false');
            args.push('-c', 'features.skip_host_skill_discovery=true', '-c', 'web_search="disabled"', '-');
            await session.assertAuthentication();
            await new Promise((resolve, reject) => {
                const child = execFile(session.command, args, { ...session.options, signal }, (error) =>
                    error ? reject(error) : resolve(),
                );
                child.stdin.on('error', (error) => {
                    if (error.code !== 'EPIPE') reject(error);
                });
                child.stdin.end(JSON.stringify(input));
            });
            await session.assertAuthentication();
            const message = await fs.readFile(file, 'utf8');
            if (!message.trim()) throw incomplete(record, 'empty-completion');
            return decode(message, record);
        } finally {
            await session.cleanup();
        }
    });
}
module.exports = { offline, openrouter, codex, liveSolver };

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

async function openrouter() {
    if (process.env.CI || process.env.DEBUG || process.env.PWDEBUG) throw Error('Live dispatch disabled');
    const { openRouterKey } = await import('../../tests/evaluation/openRouter.js');
    const { OPENROUTER_BASE_URL } = require('../../src/utils/ai/providers/openRouterProvider.cjs');
    const { routes, budget } = require('../../tests/longitudinal/adaptive/protocol.json').live;
    const model = routes.openrouter;
    if (model !== 'openrouter/free') throw Error('This study requires the free route');
    const key = await openRouterKey(model);
    const dispatches = [];
    const solve = async (input) => {
        const record = { outcome: 'transport', replyTokens: budget.replyTokens };
        dispatches.push(record);
        // A single accounted POST. No SDK retries, redirects or conversation IDs.
        const response = await fetch(OPENROUTER_BASE_URL + '/chat/completions', {
            method: 'POST',
            redirect: 'error',
            signal: AbortSignal.timeout(90000),
            headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model,
                messages: [{ role: 'user', content: JSON.stringify(input) }],
                max_tokens: budget.replyTokens,
            }),
        });
        record.http = response.status;
        if (!response.ok) throw Error('Dispatch failed');
        const data = await response.json();
        const choice = data.choices?.[0];
        if (typeof data.model === 'string' && /^[\w./:-]{1,120}$/.test(data.model)) record.model = data.model;
        record.outcome = choice?.finish_reason === 'length' ? 'length' : 'invalid';
        if (choice?.finish_reason !== 'stop' || typeof choice.message?.content !== 'string') return null;
        try {
            const parsed = JSON.parse(
                choice.message.content.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/g, ''),
            );
            record.outcome = 'parsed';
            return parsed;
        } catch {
            return null;
        }
    };
    return Object.assign(solve, { route: model, dispatches });
}
module.exports = { offline, openrouter };

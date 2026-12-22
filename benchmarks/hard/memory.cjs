const assert = require('node:assert/strict');
const { openCodingMemoryDatabase } = require('../../src/utils/persistence/codingMemoryDatabase.cjs');
const { digest } = require('../../tests/longitudinal/host.cjs');

// Exercise real FDO policy, retrieval and deletion. The synthetic reviewer
// approves only public API descriptions from an independently passing edit.
async function withMemory(api, work) {
    const fs = require('node:fs'),
        path = require('node:path');
    const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'fdo-transfer-'));
    const db = openCodingMemoryDatabase(path.join(dir, 'memory.sqlite'));
    let clock = 1800000000000;
    const host = 'hard-dispatch',
        sdk = digest('dispatch-sdk-v1');
    const memory = api.createCodingMemory(
        { request: (op, data) => db.execute(op, data, clock) },
        { host: () => host, sdk: () => sdk, publish: api.publish },
    );
    const read = () => memory('isolated', { op: 'read' });
    async function write(data) {
        clock += 60000;
        const before = await read();
        const result = await memory('isolated', { ...data, token: before.token || null });
        assert.ok(!result.error, 'Memory transition failed');
    }
    async function empty() {
        const state = await read();
        assert.ok(
            !state.error && state.entries.length === 0 && state.count === 0 && !state.failures.length,
            'Memory not empty',
        );
    }
    try {
        await write({ op: 'configure', enabled: true });
        await write({ op: 'learning', enabled: true });
        await empty();
        return await work({
            async learn(task, result) {
                if (!result.success) return;
                const port = task.ports.find((x) => x.name === result.edit.operation);
                const field = task.slots.find((x) => x.name === result.edit.field);
                const text = port.description + ' using ' + field.description;
                await write({
                    op: 'review',
                    reviewed: true,
                    decision: {
                        kind: 'decision',
                        text,
                        context: task.topic,
                        applies: task.topic,
                        evidence: 'Passed isolated checks',
                        rationale: 'Preserve the integration contract',
                        alternatives: 'Other local bindings',
                        reconsider: 'Protocol migration',
                    },
                });
                assert.ok((await read()).entries.some((e) => e.history.at(-1).decision?.text === text));
            },
            async recall(task) {
                const state = await read();
                assert.ok(!state.error && state.enabled);
                const rows = api.decisionReferences({ state, intent: task.issue, host, sdk });
                return rows
                    .filter((r) => !r.changes.length)
                    .map((r) => state.entries.find((e) => e.id === r.id).history.at(-1).decision.text);
            },
            async clear() {
                await write({ op: 'clear' });
                await empty();
            },
        });
    } finally {
        db.close();
        fs.rmSync(dir, { recursive: true, force: true });
    }
}
module.exports = { withMemory };

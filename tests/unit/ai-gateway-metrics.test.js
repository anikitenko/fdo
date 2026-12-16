/** @jest-environment node */
import {createTaskMetrics, verifyGatewayTask} from '../../src/utils/ai/gateway/taskMetrics';
import {gatewaySummary} from '../../src/utils/ai/gateway/dashboard';

const primary = {provider: 'openai', model: 'fixture', apiKey: 'private-token'};
const backup = {provider: 'anthropic', model: 'backup'};
const path = '/private.ts';
function fixture() {
    let clock = 100;
    const metrics = createTaskMetrics({id: 'fixture', now: () => clock});
    const begin = (assistant = primary, reason) => metrics.dispatch(path, 'file', assistant, reason);
    const reply = (ms, usage, content = '{"private":"response"}') => {
        clock += ms;
        metrics.received({success: true, content, usage});
    };
    return {metrics, begin, reply};
}

test('recovered parsing and a rejected workspace are separate outcomes with measured latency and partial cost coverage', () => {
    const {begin, reply, metrics} = fixture();
    begin();
    reply(80, {input_tokens: 100}, '{"private":');
    metrics.rejected(new Error('private parsing diagnostic'));
    begin();
    metrics.accounting()({usage: {input_tokens: 120, output_tokens: 40}, cost: {totalCost: .0002}});
    reply(20);
    metrics.normalized({});
    metrics.validation(path, 'passed');
    const fixed = metrics.finish({success: true});
    expect(fixed.attempts[0]).toMatchObject({outcome: 'parsing', normalization: 'rejected', input: 100, tokens: null, usd: null});
    expect(fixed.attempts[1]).toMatchObject({outcome: 'accepted', validation: 'passed', corrections: 1, format: 'JSON'});
    const other = fixture();
    other.begin();
    other.reply(50, {total_tokens: 40});
    other.metrics.normalized({});
    const rejected = verifyGatewayTask(other.metrics.finish({success: true}), {failed: true,
        checks: [{id: 'tests', status: 'failed', detail: 'private failure'}, {id: 'types', status: 'blocked'}, {id: 'private', status: 'private'}]});
    expect(rejected.status).toBe('workspace');
    expect(rejected.attempts[0]).toMatchObject({outcome: 'workspace', normalization: 'accepted', validation: 'failed'});
    expect(rejected.checks).toEqual([{id: 'types', status: 'not-run'}, {id: 'tests', status: 'failed'}]);
    expect(JSON.stringify([fixed, rejected])).not.toContain('private');
    expect(gatewaySummary([fixed, rejected]).all).toEqual({steps: 2, requests: 3, cancelled: 0, first: 0, eventual: 1,
        p50: 50, p95: 80, timed: 3, tokens: {count: 2, total: 200}, usd: {count: 1, total: .0002}});
});

test('questions do not count as corrections, fallback preserves primary failure and cancellations never lower success rates', () => {
    const {begin, reply, metrics} = fixture();
    begin();
    reply(50);
    metrics.normalized({questions: ['private question']});
    begin();
    metrics.rejected(Object.assign(new Error('private failure'), {code: 'ETIMEDOUT'}));
    begin(backup, 'Provider timeout');
    reply(300);
    metrics.normalized({});
    const task = metrics.finish({success: true});
    expect(task.attempts[2]).toMatchObject({step: 1, fallback: 'Provider timeout', corrections: 0});
    const other = fixture();
    other.begin();
    const cancelled = other.metrics.finish({success: false, cancelled: true});
    const {all, models} = gatewaySummary([task, cancelled]);
    expect(all).toMatchObject({first: 0, eventual: 1, steps: 1, cancelled: 1, requests: 4, usd: {count: 0, total: null}});
    expect(models).toMatchObject([{model: 'fixture', steps: 1, eventual: 0}, {model: 'backup', steps: 1, first: 1}]);
    expect(JSON.stringify(task)).not.toContain('private');
});

test('policy, rejected peers, retained findings and missing samples are distinct', () => {
    const {begin, reply, metrics} = fixture();
    begin();
    reply(10);
    metrics.normalized({});
    metrics.dispatch('private name', 'consensus', backup);
    reply(40);
    metrics.review({candidates: [{paths: [path], errors: [], checks: [{id: 'build', status: 'passed'}]},
        {name: 'private name', paths: [], errors: ['private rejection']}], final: {checks: [], errors: []}});
    const task = verifyGatewayTask(metrics.finish({success: true}), {checks: [{id: 'publishing', status: 'failed'}], failed: false});
    expect(task.status).toBe('completed');
    expect(task.attempts.map(a => a.outcome)).toEqual(['accepted', 'parsing']);
    expect(JSON.stringify(task)).not.toContain('private');
    const stopped = fixture().metrics.finish(null, {code: 'AI_RECOVERY_LIMIT'});
    expect(stopped.status).toBe('policy');
    expect(gatewaySummary([stopped]).all).toMatchObject({steps: 0, p50: null, p95: null, tokens: {count: 0, total: null}});
});

test.each(['private-token', 'sk-private-long-secret-token', 'https://private:endpoint@example.net', '/private/model'])('sensitive model metadata is omitted (%#)', model => {
    const {begin, metrics} = fixture();
    begin({...primary, model}, 'private reason');
    const task = metrics.finish(null, new Error('private error'));
    expect(task.attempts[0].model).toBe('Unknown');
    expect(JSON.stringify(task)).not.toContain('private');
});

test('separate plans and corrected plan attempts retain distinct denominators', () => {
    const {metrics, reply} = fixture();
    for (const status of ['failed', 'passed', 'passed']) {
        metrics.dispatch('plan', 'plan', primary);
        reply(10);
        metrics.normalized({});
        metrics.validation('plan', status, status === 'failed');
    }
    const task = metrics.finish({success: true});
    expect(task.attempts.map(({step, corrections}) => [step, corrections])).toEqual([[1, 0], [1, 1], [2, 0]]);
    expect(gatewaySummary([task]).all).toMatchObject({first: 1, eventual: 2, steps: 2});
});

test('late accounting stays bound to the failed provider and missing price stays unknown', () => {
    const {begin, metrics, reply} = fixture();
    begin();
    const account = metrics.accounting();
    metrics.rejected({code: 'ETIMEDOUT'});
    begin(backup, 'Provider timeout');
    account({usage: {input_tokens: 13}, cost: {status: 'unknown'}});
    reply(100, {total_tokens: 3});
    metrics.normalized({});
    const task = metrics.finish({success: true});
    expect(task.attempts).toMatchObject([{input: 13, tokens: null, usd: null}, {input: null, tokens: 3, usd: null}]);
});

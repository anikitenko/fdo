/** @jest-environment node */
import {openRouterKey, routedResponseFailure} from '../evaluation/openRouter';
import {listOpenRouterModels} from '../../src/utils/ai/providers/openRouterProvider.cjs';
jest.mock('../../src/utils/ai/providers/openRouterProvider.cjs', () => ({listOpenRouterModels: jest.fn()}));

const model = 'vendor/pinned:free';
const env = process.env;
beforeEach(() => {
    process.env = {FDO_TEST_AI_API_KEY:'sk-or-fixture'};
    listOpenRouterModels.mockReset();
});
afterEach(() => {process.env=env;});

test.each(['openrouter/auto','openrouter/free/extra','vendor/paid','vendor/paid:free/../paid','vendor/paid:free?key=secret'])(
    'rejects paid or invalid selection %s before touching the catalog', async value=>{
        await expect(openRouterKey(value)).rejects.toThrow('pinned');
        expect(listOpenRouterModels).not.toHaveBeenCalled();
    });

test('requires live catalog membership and never returns an exception containing the credential', async()=>{
    listOpenRouterModels.mockRejectedValueOnce(new Error('sk-or-fixture'));
    await expect(openRouterKey(model)).rejects.toThrow(/^OpenRouter credential or catalog check failed$/);
    expect(process.env.FDO_TEST_AI_API_KEY).toBeUndefined();
    process.env.FDO_TEST_AI_API_KEY='sk-or-fixture';
    listOpenRouterModels.mockResolvedValueOnce([]);
    await expect(openRouterKey(model)).rejects.toThrow(/unavailable/);
});

test('a pinned free model uses an isolated profile and the child process does not inherit the key',async()=>{
    listOpenRouterModels.mockResolvedValue([{value:model}]);
    process.env.FDO_E2E_KEEP_USER_DATA='1';
    await expect(openRouterKey(model)).rejects.toThrow(/profile/);
    delete process.env.FDO_E2E_KEEP_USER_DATA;
    await expect(openRouterKey(model)).resolves.toBe('sk-or-fixture');
    expect(process.env.FDO_TEST_AI_API_KEY).toBeUndefined();
});

test('the exact free router must still appear in the free catalog', async()=>{
    const catalog = jest.fn();
    listOpenRouterModels.mockResolvedValueOnce([{value:'openrouter/free'},{value:model}]);
    await expect(openRouterKey('openrouter/free',catalog)).resolves.toBe('sk-or-fixture');
    expect(catalog).toHaveBeenCalledWith([model]);
    process.env.FDO_TEST_AI_API_KEY='sk-or-fixture';
    listOpenRouterModels.mockResolvedValueOnce([{value:model}]);
    await expect(openRouterKey('openrouter/free')).rejects.toThrow(/unavailable/);
});

test('only observed, metered response failures allow automatic routing to advance', () => {
    const trace = {routes:['vendor/model:free'],reports:1};
    for(const kind of ['response','gateway','empty']) expect(routedResponseFailure(kind,trace,2,1,4)).toBe(true);
    for(const kind of ['authentication','quota','rate-limit','context','cancelled','connection']) {
        expect(routedResponseFailure(kind,trace,2,1,4)).toBe(false);
    }
    for(const change of [{routes:[]},{reports:0},{failure:'unapproved-inclusion'}]) {
        expect(routedResponseFailure('response',{...trace,...change},2,1,4)).toBe(false);
    }
    for(const used of [null,1,5]) expect(routedResponseFailure('response',trace,used,1,4)).toBe(false);
});

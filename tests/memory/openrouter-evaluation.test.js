/** @jest-environment node */
import {openRouterKey} from '../evaluation/openRouter';
import {listOpenRouterModels} from '../../src/utils/ai/providers/openRouterProvider.cjs';
jest.mock('../../src/utils/ai/providers/openRouterProvider.cjs', () => ({listOpenRouterModels: jest.fn()}));

const model = 'vendor/pinned:free';
const env = process.env;
beforeEach(() => {
    process.env = {FDO_TEST_AI_API_KEY:'sk-or-fixture'};
    listOpenRouterModels.mockReset();
});
afterEach(() => {process.env=env;});

test.each(['openrouter/free','vendor/paid','vendor/paid:free/../paid','vendor/paid:free?key=secret'])(
    'rejects unpinned or invalid selection %s before touching the catalog', async value=>{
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

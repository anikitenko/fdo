import {execFileSync} from 'node:child_process';
import {userInfo} from 'node:os';
import {listOpenRouterModels} from '../../src/utils/ai/providers/openRouterProvider.cjs';

// Read once in the coordinating process. Do not pass a key via the CLI,
// shell history, benchmark metadata, debug traces or child environments.
export async function openRouterKey(model, onCatalog) {
    if (model !== 'openrouter/free' && !/^[a-z0-9._-]+\/[a-z0-9._-]+:free$/i.test(model)) throw new Error('Choose openrouter/free or a pinned :free model');
    if (process.env.FDO_E2E_KEEP_USER_DATA === '1' || process.env.DEBUG || process.env.PWDEBUG) {
        throw new Error('Disable profile retention and debug logging before using a live key.');
    }
    let key = process.env.FDO_TEST_AI_API_KEY;
    delete process.env.FDO_TEST_AI_API_KEY;
    if (process.env.FDO_MEMORY_KEYCHAIN === '1' && process.platform === 'darwin') {
        try {
            key = execFileSync(
                '/usr/bin/security',
                ['find-generic-password', '-a', userInfo().username, '-s', 'fdo-phase16-openrouter', '-w'],
                {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']},
            ).trim();
        } catch {
            throw new Error('OpenRouter Keychain item unavailable');
        }
    }
    if (!key?.startsWith('sk-or-')) throw new Error('Missing OpenRouter benchmark key');
    const models = await listOpenRouterModels(key).catch(() => {
        throw new Error('OpenRouter credential or catalog check failed');
    });
    if (!models.some((item) => item.value === model)) throw new Error('Selected free chat model unavailable');
    onCatalog?.(models.map(item => item.value).filter(id => id !== 'openrouter/free' &&
        /^[a-z0-9._~-]+\/[a-z0-9._~-]+(?::free)?$/i.test(id)));
    return key;
}

// Keep an unsuccessful routed request in the delivery denominator. Never
// advance past a missing context report, consent failure or unmetered call.
export function routedResponseFailure(kind, trace, used, calls, limit) {
    return ['response','empty','gateway'].includes(kind) && trace.reports > 0 &&
        !trace.failure && trace.routes?.length > 0 &&
        Number.isInteger(used) && used > calls && used <= limit;
}

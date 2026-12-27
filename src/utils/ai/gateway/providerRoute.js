import {destination, modelKey, providerProfile, fitsStep} from './providerProfile';
import {isAiCodingTransientError} from '../assistant/aiCodingTransientRecovery';

const timeoutCodes = new Set(['stream_stalled', 'buffered_response_timeout', 'reasoning_timeout',
    'generation_timeout', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT']);

export function handoffReason(error) {
    const code = error?.code;
    const details = [code, error?.name, error?.type, error?.message, error?.failure?.code].join(' ');
    if (error?.retryable === false || error?.cancelled || error?.headers?.get?.('x-should-retry') === 'false' ||
        /denied|approval|permission|forbidden|unauthorized|authentication|policy|security|safety|refusal|blocked|content.filter|cancel|abort|quota|billing|payment|credits|recovery.limit|tool.call/i
            .test(details)) return '';
    if (error?.status && Number(error.status) < 500 && ![408, 429].includes(Number(error.status))) return '';
    // First-content deadlines call their time allowance a “budget”. Actual
    // recovery and workspace limits still veto even a nested timeout.
    if (/recovery.budget|budget.(?:exhaust|exceed|limit)/i.test(details)) return '';
    if (timeoutCodes.has(code)) return 'Provider timeout';
    if (/budget/i.test(details) || !isAiCodingTransientError(error)) return '';
    if ([408, 504, 524].includes(Number(error.status))) return 'Provider timeout';
    if (Number(error.status) === 429 || /^rate_limit/.test(code)) return 'Rate limited';
    return 'Provider temporarily unavailable';
}

export function assertLocal(assistant, localOnly) {
    if (localOnly && !providerProfile(assistant).local) {
        throw new Error('Local-only routing requires a local Ollama model on a loopback endpoint.');
    }
}

// A cursor belongs to one logical step. A correction, decision or transport
// retry may continue there, but cannot wind back through failed providers.
export function createProviderRoute({primary, policy, configured, resolve, cancelled, restricted, report}) {
    const enabled = policy?.enabled === true && policy.primary === destination(primary) &&
        Array.isArray(policy.chain) && policy.chain.length > 0;
    const steps = new Map();
    const chain = enabled ? [...new Set(policy.chain)] : [];
    const approvedOwner = list => list.find(a => destination(a) === policy.primary &&
        !a.disabled && a.enabled !== false && (!a.purpose || a.purpose === 'coding') && !restricted(a));
    const localOnly = !!(policy?.localOnly || primary.localOnly);
    assertLocal(primary, localOnly);

    return async function route(step, requirements, dispatch) {
        if (!enabled) return dispatch(primary);
        if (!steps.has(step)) steps.set(step, {index: 0, current: null, tried: new Set([modelKey(primary)]), attempts: 0});
        const state = steps.get(step);
        let failure;
        while (true) {
            if (cancelled()) throw new Error('AI request cancelled.');
            let assistant = primary;
            if (state.current || failure) {
                const list = configured();
                const original = approvedOwner(list);
                if (!original || requirements.tools) {
                    throw failure || new Error('Routing permissions changed. Start a new request.');
                }
                const eligible = a => fitsStep(providerProfile(a), {...requirements, localOnly});
                if (failure) {
                    let next;
                    while (!next && state.index < chain.length) {
                        const id = chain[state.index++];
                        next = list.find(a => destination(a) === id && !state.tried.has(modelKey(a)) && eligible(a));
                    }
                    if (!next) {
                        if (state.current) failure.retryable = false;
                        throw failure;
                    }
                    state.current = destination(next);
                }
                const record = list.find(a => destination(a) === state.current);
                if (!record || !eligible(record)) throw new Error('The approved fallback is no longer eligible. Start a new request.');
                assistant = resolve(record);
                if (!assistant || destination(assistant) !== state.current || !eligible(assistant)) {
                    throw new Error('The approved fallback configuration changed. Start a new request.');
                }
                state.tried.add(modelKey(record));
            }
            const handoff = !!state.current;
            const reason = failure ? handoffReason(failure) : 'Continuing approved fallback';
            try {
                const result = await dispatch(assistant, handoff ? {
                    localOnly, reason,
                    verify: () => {
                        // Model preflight can yield to settings changes or revocation.
                        const latest = configured();
                        const owner = approvedOwner(latest);
                        const candidate = latest.find(a => destination(a) === state.current);
                        if (cancelled() || !owner || !candidate ||
                            !fitsStep(providerProfile(candidate), {...requirements, localOnly: localOnly || owner.localOnly})) {
                            throw new Error('Provider fallback approval is no longer valid.');
                        }
                    },
                    report: usage => report({step, reason, attempt: state.attempts + 1,
                        provider: assistant.provider, model: assistant.model, name: assistant.name, ...usage}),
                } : undefined);
                state.attempts++;
                return result;
            } catch (error) {
                state.attempts++;
                if (cancelled() || restricted(primary) || requirements.tools) throw error;
                if (!handoffReason(error)) throw error;
                failure = error;
                if (state.index >= chain.length) {
                    if (handoff) error.retryable = false;
                    throw error;
                }
            }
        }
    };
}

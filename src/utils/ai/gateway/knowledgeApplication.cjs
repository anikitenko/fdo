'use strict';
const { inferFieldRole } = require('./fieldRole.cjs');

// The host supplies the technique and measurements. Neither a solver's
// explanation nor a match on its own is evidence of a correct repair.
function assessApplication({ expected, observed, passed, failed }) {
    if (!expected || (passed && failed)) return;
    const technique = !observed ? 'unknown' : observed === expected ? 'matched' : 'different';
    const checks = passed ? 'passed' : failed ? 'failed' : 'unverified';
    return { technique, checks };
}

function applicationInstruction(previous) {
    const guidance = [
        'Check the prior technique and the input role separately against current declarations and requirements. Current requirements override history.',
    ];
    if (previous?.checks === 'failed') {
        guidance.push(
            previous.technique === 'matched'
                ? 'The last draft used a similar technique but failed current checks. Re-examine its inputs and boundary cases.'
                : 'The last draft failed current checks. Compare its implementation with the reviewed technique before choosing a correction.',
        );
    }
    return guidance.join(' ');
}

// For hosts with a trusted public sampler. Deliberately use the same probes
// for every operation. Reject partial traces, unstable observations and ties.
// The sampler must isolate each invocation. Never load workspace source here.
function signature(sample, name, digest) {
    function observe() {
        const results = [];
        for (const key of ['Aa +/%', '7', '-7', '', 'α β']) {
            let state = ['31', 'held'];
            for (const input of [key, 'other', key]) {
                const trace = sample(name, input, [...state]);
                if (!trace || trace.threw || !Array.isArray(trace.after) || trace.after.length > 32) return;
                state = [...trace.after];
                const point = JSON.stringify([trace.returned, state]);
                if (point.length > 2048) return;
                results.push(point);
            }
        }
        return digest(JSON.stringify(results));
    }
    try {
        const first = observe();
        if (first && first === observe()) return first;
    } catch {
        /* An incomplete comparison supplies no preference. */
    }
}

function transferPlan({ expected, sample, digest, operations, fields, role }) {
    if (
        !/^[a-f0-9]{64}$/.test(expected) ||
        typeof sample !== 'function' ||
        !operations.length ||
        operations.length > 12 ||
        !fields.length ||
        fields.length > 32 ||
        !role
    )
        return;
    const matches = [];
    for (const name of operations) {
        const current = signature(sample, name, digest);
        if (!current) return;
        if (current === expected) matches.push(name);
    }
    if (matches.length !== 1) return;
    // Only public destination declarations and the approved role go to the
    // solver. Positions, trace constants and prior names are never hints.
    return {
        technique: matches[0],
        inputRole: role,
        roleEvidence: inferFieldRole(role, fields),
        choices: fields.map(({ name, description }) => [name, description]).sort(([a], [b]) => a.localeCompare(b)),
        instruction:
            applicationInstruction() +
            ' Public probes matched the operation. For the field, identify the entity and qualifying property in inputRole. Compare it to each description in choices before reading its wire name. If two records share only that property, should they behave alike? Reject a choice that groups unrelated records or changes the requested representation. Field names and order are arbitrary. Return only the required binding.',
    };
}
module.exports = { assessApplication, applicationInstruction, signature, transferPlan };

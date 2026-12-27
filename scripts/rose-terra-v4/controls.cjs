'use strict';

// Evaluate the exact installer against a synthetic credential store containing
// only the wrong account. No real subprocess, filesystem or transport in the VM.
function wrongAccount(_, { installer, handle }) {
    const control = (globalThis.selectorControl = { lookups: 0, selectorMatch: false, transports: 0 });
    const fake = {
        Headers,
        fetch: () => {
            control.transports++;
            throw Error('Unexpected transport');
        },
        process: {
            getBuiltinModule(name) {
                if (name === 'node:fs') return { existsSync: () => true };
                if (name !== 'node:child_process') throw Error('Unexpected module');
                return {
                    execFileSync(command, args) {
                        control.lookups++;
                        control.selectorMatch =
                            command === '/usr/bin/security' &&
                            JSON.stringify(args) ===
                                JSON.stringify([
                                    'find-generic-password',
                                    '-a',
                                    'openai',
                                    '-s',
                                    'fdo-sdk-openai-pilot',
                                    '-w',
                                ]);
                        return args[2] === 'synthetic-macos-user' ? 'synthetic-invalid' : '';
                    },
                };
            },
        },
    };
    const install = process.getBuiltinModule('node:vm').runInNewContext('(' + installer + ')', fake);
    install(null, { mode: 'approved-live', handle, ledger: 'simulated' });
    globalThis.roseMeter = fake.roseMeter;
    globalThis.fetch = (...args) => {
        fake.__FDO_E2E_LIVE_AI_BUDGET__ = globalThis.__FDO_E2E_LIVE_AI_BUDGET__;
        return fake.fetch(...args);
    };
}

// Reuse the existing synthetic correction. Change only its public binding.
function namedAnswer(_, { implementation, opaque }) {
    const body = JSON.parse(globalThis.syntheticAnswer(2))
        .lines.join('\n')
        .replace('export function add', 'function impl');
    const binding = opaque ? 'const add = (() => impl)(); export { add };' : 'export { impl as add };';
    const source = implementation.replace(/^export function add[^\n]+/, body + '\n' + binding);
    globalThis.syntheticAnswer = () => JSON.stringify({ path: '/logic.ts', lines: source.split('\n') });
    return source;
}
module.exports = { wrongAccount, namedAnswer };

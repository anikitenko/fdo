// The lifecycle monitor and the first deep link share an in-flight trust
// request. Keep startup offline before the test installs its deferred fetch.
const original = globalThis.fetch;
globalThis.fetch = async (input, init) => {
    if (new URL(input?.url ?? input).hostname === 'plugins.fdo.alexvwan.me') {
        throw new Error('Offline registry fixture');
    }
    return original(input, init);
};

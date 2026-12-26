import {randomUUID} from 'node:crypto';

// A short-lived challenge is bound to one Electron sender, request and step.
// Windows that only observe progress cannot approve another window's work.
export function createRepairGuard() {
    const pending = new Map();
    function ask(sender, requestId, action, emit) {
        return new Promise(resolve => {
            const nonce = randomUUID();
            const finish = valid => {
                if (!pending.delete(nonce)) return;
                clearTimeout(timer);
                resolve(valid);
            };
            const timer = setTimeout(() => finish(false), action === 'manifest' ? 120000 : 10000);
            pending.set(nonce, {sender, requestId, finish});
            try { emit({type:'repair-guard', requestId, action, nonce}); }
            catch { finish(false); }
        });
    }
    function answer(sender, {requestId, nonce, valid, paused}) {
        const step = pending.get(nonce);
        if (!step || sender !== step.sender || requestId !== step.requestId) return false;
        step.finish(paused === true ? 'pause' : valid === true);
        return true;
    }
    function cancel(requestId) {
        for (const step of pending.values()) if (step.requestId === requestId) step.finish(false);
    }
    return {ask, answer, cancel};
}

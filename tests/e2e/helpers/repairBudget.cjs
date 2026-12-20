// Plan one isolated live validation from the saved checkpoint. Carry the
// original estimate through restarts. Never renew a stalled step's allowance.
function planLiveRepair(repair, measurements, previous) {
    const {pending, completed, usage} = repair;
    const ready = new Set(completed.map(file => file.path));
    const remaining = [...new Set(pending)].filter(path => !ready.has(path));
    if (!remaining.length) return null;
    if (previous && ![...ready].some(path => !previous.ready.includes(path))) return previous;
    const observed = new Map();
    for (const {step, requiredBytes, responseTokens} of measurements) {
        if (!Number.isSafeInteger(requiredBytes) || !Number.isSafeInteger(responseTokens) ||
            requiredBytes < 1 || responseTokens < 1 || !remaining.includes(step)) continue;
        // Match the gateway's conservative reservation of one token per input byte.
        observed.set(step, Math.max(observed.get(step) || 0, requiredBytes + responseTokens));
    }
    const reservations = remaining.map(path => observed.get(path));
    if (reservations.some(size => !size)) throw new Error('Missing live step measurement');
    const attempts = usage?.requests || 0;
    const spent = usage?.tokens || 0;
    const planned = reservations.reduce((total, size) => total + size, 0);
    const headroom = Math.min(remaining.length, ready.size, Math.ceil(attempts * remaining.length / (ready.size + remaining.length)));
    const requests = remaining.length + headroom;
    const maxTokens = spent + planned + headroom * Math.max(...reservations);
    const maxRequests = attempts + requests;
    if (!Number.isSafeInteger(maxTokens) || !Number.isSafeInteger(maxRequests)) throw new Error('Invalid reservation');
    return {ready: [...ready], requests, limits: {maxRequests, maxTokens}};
}
module.exports = {planLiveRepair};

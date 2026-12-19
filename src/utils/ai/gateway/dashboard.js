// Success uses logical steps. Latency and metering use physical dispatches,
// including failed requests and developer questions that can also incur cost.
function summarize(tasks, key) {
    let first = 0, eventual = 0, steps = 0, cancelled = 0;
    const attempts = [];
    for (const task of tasks) {
        const grouped = new Map();
        for (const item of task.attempts) {
            if (key && modelKey(item) !== key) continue;
            attempts.push(item);
            if (item.outcome === 'question') continue;
            if (!grouped.has(item.step)) grouped.set(item.step, []);
            grouped.get(item.step).push(item);
        }
        for (const group of grouped.values()) {
            if (task.status === 'cancelled' || group.at(-1).outcome === 'cancelled') {
                cancelled++;
                continue;
            }
            steps++;
            if (group[0].outcome === 'accepted') first++;
            if (group.at(-1).outcome === 'accepted') eventual++;
        }
    }
    const values = field => attempts.map(item => item[field]).filter(value => Number.isFinite(value) && value >= 0);
    const durations = values('elapsedMs').sort((a, b) => a - b);
    const percentile = fraction => durations[Math.ceil(durations.length * fraction) - 1] ?? null;
    const sum = field => {
        const entries = values(field);
        return {total: entries.length ? entries.reduce((a, b) => a + b, 0) : null, count: entries.length};
    };
    return {first, eventual, steps, cancelled, requests: attempts.length, timed: durations.length,
        p50: percentile(.5), p95: percentile(.95), tokens: sum('tokens'), usd: sum('usd')};
}

export const modelKey = item => JSON.stringify([item.provider, item.model]);
export function gatewaySummary(tasks) {
    const models = new Map();
    for (const {attempts} of tasks) {
        for (const item of attempts) {
            const key = modelKey(item);
            if (!models.has(key)) models.set(key, {key, provider: item.provider, model: item.model});
        }
    }
    return {all: summarize(tasks), models: [...models.values()].map(model => ({...model, ...summarize(tasks, model.key)}))};
}

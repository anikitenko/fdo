// Memory is optional. Never put storage on the critical path of a validation,
// application or restore, or send workspace contents when capture is off.
function session() {
    const memory = globalThis.window?.electron?.aiCodingAgent?.memory;
    if (!memory) return;
    return Promise.resolve().then(() => memory({op: 'captureState'}))
        .then(state => state?.capture && (command => memory({...command, capture: state.capture})))
        .catch(() => null);
}

let pending = Promise.resolve();
function enqueue(work) {
    pending = pending.then(work).catch(() => {});
    return pending;
}

const source = files => files.map(({path, content}) => ({path, content}));
const workspace = content => Object.entries(content).filter(([path]) => path.startsWith('/')
    && !path.startsWith('/node_modules/') && !path.startsWith('/dist/'))
    .map(([path, value]) => ({path, content: String(value ?? '')}));

export function observeRepair(request, step, before, changes, protectedTests = false) {
    const repair = request.repairToken?.id || request.appliedRepair?.id;
    const task = repair || request.requestId;
    const channel = task && session();
    if (!channel) return;
    // Saved direct edits resume through workspace validation. Their logical
    // step and task stay the same even when the transport request changes.
    const accepted = enqueue(async () => (await channel)?.({op: 'accepted', task, attemptId: request.requestId, step: repair ? 'repair' : step,
        ...(request.issueId && {issueId: request.issueId}),
        ...(request.assistantId && {assistantId: request.assistantId}), scoped: !!request.repairPaths, protectedTests, before: source(before), changes: source(changes)}));
    let checked, applied;
    async function advance(previous, command) {
        const receipt = await previous;
        if (receipt?.id) return (await channel)({...command, id: receipt.id, revision: receipt.revision});
    }
    return {
        checked(report, rejected, unavailable, runs) {
            const checks = Object.fromEntries(report.map(({id, status}) => [id, id === unavailable ? 'unavailable' : status]));
            checked = enqueue(() => advance(accepted, {op: 'checked', checks, rejected, ...(runs?.length && {runs})}));
        },
        applied(files) {
            applied = enqueue(() => advance(checked, {op: 'applied', files: source(files)}));
        },
        editorFailure(files) {
            enqueue(async () => {
                const result = await applied;
                if (result?.id) await (await channel)({op: 'regression', id: result.id, reason: 'editor', files: source(files)});
            });
        },
    };
}

export function observeRegression(reason, content, restored) {
    const channel = session();
    if (channel) enqueue(async () => (await channel)?.({op: 'regression', reason, files: workspace(content),
        ...(restored && {restored: workspace(restored)})}));
}

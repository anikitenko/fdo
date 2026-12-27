// The editor owns unsaved buffers and task-level grants. Answer only challenges
// for this submission. No source, grant details or model response crosses back.
export async function guardedRepair(agent, data, current, run) {
    if (!data.repairTask || !data.repairPolicy || !agent.gatewayTask || !agent.on?.streamDelta)
        return run(data);
    const answer = async message => {
        if (message?.type !== 'repair-guard' || message.requestId !== data.requestId) return;
        let decision = false;
        try { decision = await current(message.action, message.manifest); } catch { /* changed or no longer available */ }
        try {
            await agent.gatewayTask({op:'confirmRepairStep', requestId:data.requestId, nonce:message.nonce,
                valid:decision===true, ...(decision==='pause' && {paused:true})});
        } catch { /* The host expires unanswered challenges. */ }
    };
    const off = agent.on.streamDelta(answer);
    try { return await run({...data, guardedRepair:true}); }
    finally {
        if (typeof off === 'function') off();
        else agent.off?.streamDelta?.(answer);
    }
}

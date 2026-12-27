// Presentation only. A live progress event never substitutes for the host's
// final validation result, a grant, an applied snapshot or a developer check.
const phaseLabels={
    reproduce:'Reproducing the original failure', propose:'Preparing a repair',
    validate:'Checking the isolated draft', recover:'Correcting failed checks',
    ready:'Checks passed · ready for review', blocked:'Repair needs attention',
    paused:'Repair paused', stopped:'Repair stopped', failed:'Repair interrupted',
};

export function repairAction(report,run,{closed,applied,historical,stale}={}) {
    if (historical) return 'New verification required';
    if (closed || run?.closedIssue) return 'Repair complete';
    if (applied) return 'Verify the applied changes';
    if (stale) return 'Check the current workspace';
    if (run?.pendingQuestion || run?.pauseRequested || run?.stale || run?.error ||
        ['paused','interrupted','stopped','failed','closed','revised'].includes(run?.status)) return run.progress;
    if (report?.phase==='ready' && report.gates?.some(([id,status])=>id==='publishing' && status==='failed'))
        return 'Ready for local review · existing registry issue';
    if (report?.phase==='recover') {
        const action=report.decisions?.at(-1)?.action;
        if (action==='change') return 'Trying a different approach';
        if (action==='restore') return 'Restoring the strongest draft';
        if (action==='decompose') return 'Separating failing cases';
        if (action==='diagnose') return 'Checking possible causes';
    }
    return phaseLabels[report?.phase] || run?.progress;
}

export function needsRepair(run) {
    return (run?.status==='needs_review' || (run?.status==='failed' && run.noProposal)) && ['paused','blocked'].includes(run.repairReport?.phase);
}

export function lastMeasurement(report) {
    return report?.decisions?.findLast(step=>step.observation?.total>0);
}

export function workspaceState({applied,closed,historical,report,stale}) {
    if (historical) return 'Reopened · previous verification is historical';
    if (closed) return 'Verified and closed';
    if (applied) return 'Applied · verification pending';
    if (stale) return 'Workspace changed · review again';
    if (report?.phase==='paused' && report.reason==='intentional' && report.stagedRevision) return 'Workspace unchanged';
    if (report?.rolledBack && report.rejected && !report.presented) return 'Original workspace retained · no safe draft';
    if (report?.rolledBack) return 'Earlier draft retained · workspace unchanged';
    if (report?.phase==='ready') return 'Saved proposal · workspace unchanged';
    return 'Workspace unchanged';
}

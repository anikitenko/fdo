export const sections = {
    overview: ['Overview', 'home'],
    evidence: ['Memory evidence', 'search-template'],
    opportunities: ['Improvement opportunities', 'lightbulb'],
    inbox: ['Review inbox', 'inbox'],
    map: ['Knowledge map', 'diagram-tree'],
    analytics: ['Learning analytics', 'chart'],
    memory: ['Workspace memory', 'database'],
    history: ['Learning history', 'history'],
    patterns: ['Verified patterns', 'layers'],
    failures: ['Recurring failures', 'issue'],
    capacity: ['Capacity & retention', 'time'],
};

export const latest = entry => entry.history.at(-1);
export const ref = entry => entry.id.slice(0, 8) + ' v' + latest(entry).revision;

const techniques = {
    retry: 'Bound read retries', coalescing: 'Share pending reads', timer: 'Use permitted timers',
    pagination: 'Follow continuation tokens', feature: 'Declare required features',
    registry: 'Recheck registry rules', object: 'Map arguments to fields',
    binding: 'Match constructor bindings', array: 'Preserve collection types',
};
export function sourceTitle(entry) {
    const {outcome, text} = latest(entry);
    if (!outcome) return text;
    if (outcome.claim === 'stale') return 'Invalidated repair';
    if (outcome.rejected) return 'Rejected repair';
    if (outcome.claim !== 'local source pass') return outcome.applied ? 'Applied change' : 'Repair candidate';
    return outcome.initial ? 'Cleared ' + outcome.initial + (outcome.initial === 1 ? ' finding' : ' findings') : 'Local source pass';
}

export function proposals(entries) {
    return entries.flatMap(entry => {
        const {status, outcome, decision, revision} = latest(entry);
        if (entry.release || status !== 'curated' || entry.links?.some(edge => edge.relation === 'contradicts')) return [];
        const plugin = decision?.kind === 'decision' && decision.shortcut;
        if (!plugin && !(outcome?.claim === 'local source pass' && outcome.applied && outcome.checked &&
            !outcome.lineage?.external && !outcome.reversal && !outcome.rejected && outcome.initial > 0 &&
            !outcome.remaining && outcome.checks.publishing === 'passed' && !Object.values(outcome.checks).includes('failed'))) return [];
        const last = entry.reviews?.findLast(event => event.revision === revision)?.action;
        const state = last === 'private' ? 'Private' : last === 'applied' ? 'Applied' : 'Pending';
        return [{entry, state, id: entry.id, revision, destination: plugin ? 'plugin' : 'workspace',
            path: plugin ? '/SKILL.md' : '/AGENTS.md', title: plugin ? decision.text : 'Run a publishing check'}];
    }).sort((a, b) => Number(b.state === 'Pending') - Number(a.state === 'Pending'));
}

// Capture times belong to the original attempts. A later feedback or status
// revision must not move a task into a newer week or count as another check.
export function weeklyOutcomes(entries, failures, now, weeks) {
    const end = new Date(now);
    end.setHours(24, 0, 0, 0);
    const start = new Date(end);
    const recurring = new Set(failures.filter(group => group.occurrences > 1).flatMap(group => group.cases.map(c => c.id)));
    const tasks = new Map();
    for (const entry of entries) {
        const {outcome, status} = latest(entry);
        if (!outcome || status !== 'curated') continue;
        const task = tasks.get(outcome.task) || {};
        if (!task.entry || entry.created >= task.entry.created) task.entry = entry;
        task.recurring ||= recurring.has(entry.id);
        tasks.set(outcome.task, task);
    }
    const rows = [];
    for (let i = 0; i < weeks; i++) {
        const until = start.getTime();
        start.setDate(start.getDate() - 7);
        const selected = [...tasks.values()].filter(({entry}) => entry.created >= +start && entry.created < until);
        const row = {start: +start, end: until - 1, total: 0, passes: 0, recurring: 0, excluded: 0, reversals: 0};
        for (const {entry, recurring} of selected) {
            const {outcome} = latest(entry);
            if (outcome.reversal) row.reversals++;
            if (recurring) row.recurring++;
            if (outcome.checked && outcome.applied && outcome.claim === 'local source pass' && !outcome.rejected &&
                !outcome.reversal && !Object.values(outcome.checks).includes('failed')) {
                row.passes++;
                row.total++;
                row.example = entry.id;
            } else if (outcome.checked && (outcome.rejected || Object.values(outcome.checks).includes('failed'))) {
                row.total++;
            } else row.excluded++;
        }
        rows.unshift(row);
    }
    return rows;
}

export function mapNodes(entry, proposal, view, context) {
    const r = latest(entry);
    const o = r.outcome;
    const strategy = entry.strategy;
    const group = view.failures?.find(g => g.cases.some(c => c.id === entry.id));
    const published = view.library?.outgoing.find(e => e.id === entry.id);
    const evidence = entry.release ? 'Release review withholds this repair. Inspect the measured build before drawing conclusions.' :
        context?.checks?.filter(c => c.id === entry.id && c.revision === r.revision)
        .map(c => c.status + ' · ' + c.reason).join(' · ');
    const checks = o && Object.entries(o.checks).map(([name, status]) => name + ' ' + status).join(' · ');
    const skills = o?.dependencies?.skills;
    const support = entry.evidenceSummary;
    const origins = support ? ' ' + entry.confirmations + ' independent ' + (entry.confirmations === 1 ? 'discovery' : 'discoveries') +
        ' · ' + support.uses + (support.uses === 1 ? ' use.' : ' uses.') : '';
    const description = o?.claim === 'local source pass' ?
        'Registry findings went from ' + o.initial + ' to ' + o.remaining + ' after the ' + o.approach + ' repair.' : r.text;
    const linked = entry.links || [];
    const node = (kind, title, detail, icon, tone, page = 'memory') => ({kind, title, detail, icon, tone, page});
    return [
        o ? node(group ? 'Failure group' : 'Findings', group?.operation || o.initial + ' before repair',
            [group?.kind, o.symptoms.join(', ') || 'No prior registry findings', o.initial + ' → ' + o.remaining].filter(Boolean).join(' · '),
            'issue', 'coral', group ? 'failures' : 'memory') :
            node('Source', r.decision ? 'Developer choice' : 'Local note', r.decision?.context || r.text, 'person', 'sky'),
        o ? node('Checks', o.checked ? (o.rejected ? 'Rejected' : 'Checked locally') : 'Awaiting checks',
            (checks || 'No results recorded') + ' · SDK ' + (o.sdk?.slice(0, 10) || 'unknown') + ' · policy ' + o.policy.slice(0, 10) +
            ' · Assigned skill revisions ' + (skills ? skills.map(s => s.slice(0, 10)).join(', ') || 'none' : 'unknown'),
            'tick-circle', o.rejected ? 'coral' : 'mint') :
            node('Evidence', r.evidence ? 'Supporting source' : 'Revision ' + r.revision, r.evidence || 'No separate evidence supplied.', 'document', 'mint'),
        node(o ? 'Local repair' : r.decision ? 'Decision' : r.kind, sourceTitle(entry),
            description + origins + (o?.lineage?.external ? ' Library assisted. This is not an independent discovery.' : '') +
            (r.status === 'disabled' ? ' Disabled.' : ' ' + (evidence || 'No current eligibility check.')), 'learning', 'iris'),
        proposal ? node(proposal.state === 'Pending' ? 'In review' : proposal.state, proposal.path,
            proposal.title + '. Review the current file, evidence and audience before making a change.', 'document', 'gold', 'inbox') :
            node('Applicability', entry.release ? 'Reuse paused' : r.status === 'disabled' ? 'Disabled' : o?.claim === 'stale' ? 'Stale' : 'Conditions',
                r.decision?.applies || evidence || 'Review the current source and compatibility before reuse.', 'filter', 'gold'),
        entry.release ? node('Release review', 'Historical repair', evidence, 'history', 'gold', 'evidence') :
        strategy ? node(published && !published.stale ? 'Shared pattern' : 'Strategy', techniques[strategy.technique] || strategy.technique,
            'Local strategy · ' + strategy.status + ' · v' + strategy.revision + '. ' +
            (published && !published.stale ? published.audience + ' · ' + published.text : 'Check preconditions and exceptions before reuse.'),
            'layers', 'sky', 'patterns') :
            proposal?.destination === 'workspace' ? node('Skill draft', 'Publishing check',
                'Review the reusable draft separately. Copying a draft does not install or assign it.', 'learning', 'sky', 'inbox') :
            node('History', linked.length ? linked.length + ' related records' : 'Revision ' + r.revision,
                linked.map(l => l.relation + ' · ' + l.id.slice(0, 8) + ' v' + l.revision).join(', ') ||
                r.decision?.reconsider || 'Inspect retained revisions and decisions for this workspace.', 'history', 'sky', 'history'),
    ];
}

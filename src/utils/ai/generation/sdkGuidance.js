// Select only reviewed data. Intent labels participate in lookup, never
// in the behavioral assertions or in host permission decisions.
function relevance(concept, recipes, ids, text) {
    if (ids.has(concept.id)) return 100;
    const mentions = term => text.includes(' ' + term + ' ');
    // Require both leading intent words and a domain or operation from
    // the same recipe. A generic failure or retry alone has no authority.
    if (concept.recipeIds.some(id => {
        const {intent, steps} = recipes.get(id);
        const terms = intent.split(' ');
        return terms.length >= 2 && terms.slice(0, 2).every(mentions) &&
            (mentions(concept.domain) || steps.some(step => mentions(step.action.toLowerCase())));
    })) return 20;
    if (concept.terms.some(mentions)) return 10;
    return 0;
}

export function knowledgeGroups(index, api, task, requiredIds) {
    const guide = index.knowledge;
    if (!guide || !api || !task) return [];
    const byId = rows => new Map(rows.map(row => [row.id,row]));
    const symbols = byId(api.symbols), rules = byId(guide.grammar), recipes = byId(guide.recipes);
    const text = ' ' + (task.toLowerCase().replaceAll('_','-').match(/[a-z0-9-]+/g) || []).join(' ') + ' ';
    const ids = new Set(task.match(/[\w-]+:[a-f0-9]{16}\b|sym:\.(?:\/ui)?:[\w$]+/g) || []);
    // Never resolve symbol spellings a second time outside contract selection.
    const required = new Set(requiredIds);
    const names = new Set(requiredIds.map(id => symbols.get(id).name));
    const compatible = id => !names.has(symbols.get(id).name) || required.has(id);
    const matches = guide.concepts.filter(c => c.symbolIds.every(compatible))
        .map(c => ({c, score:relevance(c,recipes,ids,text) ||
            (c.symbolIds.some(id => ids.has(id) || required.has(id)) ? 5 : 0)}))
        .filter(match => match.score).sort((a,b) => b.score - a.score).slice(0,3);
    return matches.map(({c}) => {
        const refs = new Set(c.evidence);
        const subjects = new Set(c.symbolIds);
        const describe = row => {
            for (const id of row.evidence) refs.add(id);
            subjects.add(row.subject);
            return [row.subject, row.scope, row.receiver + '.' + row.action, 'when=' + row.when,
                'outcome=' + row.outcome, row.evidence.join(' ')].join(' ');
        };
        const lines = c.ruleIds.map(id => {
            const rule = rules.get(id);
            return [id, rule.relation, describe(rule)].join(' ');
        });
        for (const id of c.recipeIds) {
            lines.push('Ordered recipe ' + id);
            recipes.get(id).steps.forEach((step,i) => lines.push((i+1) + '. ' + describe(step)));
        }
        const bindings = [...subjects].map(id => id + ' importKind: ' + symbols.get(id).importKind);
        const citations = guide.sources.filter(e => refs.has(e.id)).map(e =>
            [e.id, e.kind, e.path, e.selector, e.sha256].join(' '));
        return {id:c.id, symbols:c.symbolIds, text:[
            'SDK KNOWLEDGE BEGIN: ' + c.id,
            'Optional reference data from SDK ' + guide.sdk.version + '. Declarations and host policy take precedence. No permissions granted.',
            ...bindings, 'Concept evidence ' + c.evidence.join(' '), ...lines, ...citations,
            'SDK KNOWLEDGE END: ' + c.id,
        ].join('\n')};
    });
}

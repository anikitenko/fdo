import {parse} from '@babel/parser';

// Version 1 deliberately accepts only a standalone, typed continuation loop.
// Compare syntax, never execute submitted code or infer a contract from names.
function shape(content) {
    const program = parse(content, {sourceType: 'module', plugins: ['typescript'], attachComment: false}).program;
    const fn = program.body[0]?.declaration;
    if (program.body.length !== 1 || program.directives.length || program.body[0].type !== 'ExportNamedDeclaration' ||
        fn?.type !== 'FunctionDeclaration' || !fn.id || ['Set', 'Error', 'undefined'].includes(fn.id.name)) return;
    fn.id.name = 'collect';
    return JSON.stringify(fn, (key, value) => ['loc','start','end','extra'].includes(key) ? undefined : value);
}

const signature = `export async function collect<T>(
    fetchPage: (token: string | undefined, signal: AbortSignal) => Promise<{items: T[], nextToken?: string}>,
    signal: AbortSignal
) {
    const items: T[] = [];
    let token: string | undefined;`;
const faulty = shape(signature + `
    do {
        const page = await fetchPage(token, signal);
        if (!page.items.length) break;
        items.push(...page.items);
        token = page.nextToken;
    } while (token);
    return items;
}`);
const repaired = shape(signature + `
    const seen = new Set<string>();
    do {
        signal.throwIfAborted();
        const page = await fetchPage(token, signal);
        signal.throwIfAborted();
        items.push(...page.items);
        token = page.nextToken;
        if (token && seen.has(token)) throw new Error('Repeated token');
        if (token) seen.add(token);
    } while (token);
    return items;
}`);

export function paginationIntent(intent) {
    return /\b(?:paginat\w*|continuation|nextToken|empty pages?)\b/i.test(intent) &&
        !/\b(?:logs?|trace|stdout|stderr|read.only|explain|never|avoid|instead|stop|only|not|offset|reverse|terminate|ignore)\b|n't/i.test(intent);
}

export function pageContract(file, fixed = false) {
    if (!file?.path.endsWith('.ts') || file.content.length > 32000 || !file.content.includes('nextToken')) return false;
    try { return shape(file.content) === (fixed ? repaired : faulty); }
    catch { return false; }
}

export function pageRepair(before, changes) {
    const [file] = changes;
    return changes.length === 1 && pageContract(file, true) &&
        pageContract(before.find(f => f.path === file.path));
}

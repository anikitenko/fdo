import {createHash} from 'node:crypto';
import {parse} from '@babel/parser';
import {z} from 'zod';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const manifestKey = hash('/package.json');
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const fileRef = z.strictObject({key: digest, revision: digest, symbols: digest});
export const dependencySchema = z.strictObject({
    version: z.literal(1), sources: z.array(fileRef).max(128), targets: z.array(digest).max(128),
    sdkImports: z.array(digest).max(256), sdkTypes: z.array(digest).max(256), guideScope: z.array(digest).max(512),
    guidance: z.array(z.strictObject({key: digest, revision: digest})).max(128), tests: digest, skills: z.array(digest).max(50), complete: z.boolean(),
});

const isTest = path => /(?:^|\/)(?:tests?|__tests__)\/|\.(?:spec|test)\.[cm]?[jt]sx?$/.test(path);
const fingerprint = files => hash(files.map(f => hash([f.path, f.content])).sort());
const guide = path => path === '/SKILL.md' || path.endsWith('/AGENTS.md');
const guidance = files => files.filter(f => guide(f.path)).map(f => ({key: hash(f.path), revision: hash(f.content)}));

function guideScope(targets) {
    const scope = new Set([hash('/SKILL.md'), hash('/AGENTS.md')]);
    for (const path of targets) {
        for (let end = path.lastIndexOf('/'); end > 0; end = path.lastIndexOf('/', end - 1)) {
            scope.add(hash(path.slice(0, end + 1) + 'AGENTS.md'));
        }
    }
    return [...scope];
}

function sameGuidance(saved, current, scope) {
    const select = refs => refs.filter(ref => scope.has(ref.key)).map(ref => ref.key + ref.revision).sort();
    return hash(select(saved)) === hash(select(current));
}

export const skillRevisions = skills => skills.map(skill => hash([skill.name, skill.content])).sort();

function inspectFile(file, imports) {
    const symbols = [];
    if (/\.[cm]?[jt]sx?$/.test(file.path)) {
        const body = parse(file.content, {sourceType: 'unambiguous', plugins: ['typescript', 'jsx']}).program.body;
        for (const statement of body) {
            const declaration = statement.declaration || statement;
            if (declaration.id?.name) symbols.push(declaration.id.name);
            for (const part of declaration.declarations || []) if (part.id.name) symbols.push(part.id.name);
            if (imports && statement.type === 'ImportDeclaration' && statement.source.value === '@anikitenko/fdo-sdk') {
                for (const binding of statement.specifiers) {
                    const name = binding.imported?.name || binding.imported?.value;
                    const typeOnly = statement.importKind === 'type' || binding.importKind === 'type';
                    if (name) (typeOnly ? imports.types : imports.values).add(hash(name));
                }
            }
        }
    }
    return {key: hash(file.path), revision: hash(file.content), symbols: hash(symbols.sort())};
}

// Only one-way references enter the existing protected envelope. Failed
// parsing or inaccessible assignments must not break the editor's write.
export function captureDependencies(files, targets, skills = [], changes) {
    const imports = {values: new Set(), types: new Set()};
    const sources = [];
    let complete = Array.isArray(skills);
    for (const file of files) {
        if (!targets.includes(file.path)) continue;
        try { sources.push(inspectFile(file, changes ? null : imports)); }
        catch { complete = false; }
    }
    // Match the original failure, but verify SDK bindings used by the repair.
    for (const file of changes || []) {
        try { inspectFile(file, imports); }
        catch { complete = false; }
    }
    const scope = guideScope(targets);
    const guides = guidance(files);
    if (guides.length > 128 || targets.length > 128 || scope.length > 512 || imports.values.size > 256 ||
        imports.types.size > 256 || new Set(files.map(f => f.path)).size !== files.length) complete = false;
    return {version: 1, complete, sources: sources.slice(0, 128), targets: targets.slice(0, 128).map(hash),
        sdkImports: [...imports.values].slice(0, 256), sdkTypes: [...imports.types].slice(0, 256), guideScope: scope.slice(0, 512),
        guidance: guides.slice(0, 128), tests: fingerprint(files.filter(f => isTest(f.path))),
        skills: skillRevisions(skills || [])};
}

// The index belongs to one lookup. Never cache it across providers, revisions or snapshots.
export function dependencyIndex({files, targets, skills = [], capabilities}) {
    const current = new Map(files.map(file => [hash(file.path), file]));
    const requested = new Set(targets.map(hash));
    const revisions = skillRevisions(skills);
    const live = new Set(revisions);
    const scope = guideScope(targets);
    const guides = guidance(files);
    const api = capabilities?.api && new Set(capabilities.api.map(item => hash(item.name)));
    const types = capabilities?.typeExports && new Set(capabilities.typeExports.map(hash));
    let tests;
    function relevant(refs) {
        return !requested.size || !refs?.complete || refs.targets.some(path => requested.has(path));
    }
    function check(refs, decision = false) {
        if (!refs?.complete) return 'dependencies unverified';
        if (refs.skills.some(key => !live.has(key))) return 'assigned skill changed or revoked';
        if (current.size !== files.length) return 'ambiguous workspace';
        for (const ref of refs.sources) {
            const file = current.get(ref.key);
            if (!file) return 'source missing';
            if (hash(file.content) !== ref.revision) {
                try {
                    if (inspectFile(file).symbols !== ref.symbols) return 'symbol changed or removed';
                } catch { return 'source unavailable'; }
                return 'source changed';
            }
        }
        if ((refs.sdkImports.length && !api) || (refs.sdkTypes.length && (!api || !types))) return 'SDK unavailable';
        if (refs.sdkImports.some(key => !api.has(key)) ||
            refs.sdkTypes.some(key => !api.has(key) && !types.has(key))) return 'SDK export removed';
        if (!decision) {
            tests ??= fingerprint(files.filter(f => isTest(f.path)));
            if (refs.tests !== tests) return 'test evidence changed';
        }
        if (!sameGuidance(refs.guidance, guides, new Set([...scope, ...refs.guideScope]))) return 'applicable guidance changed';
        return null;
    }
    // Capture and lookup both sort the revisions, so assignment order is immaterial.
    function sameSkills(saved) {
        return saved.length === revisions.length && saved.every((key, i) => key === revisions[i]);
    }
    return {relevant, check, sameSkills};
}

// The workspace is bounded to 32 records. Rebuild from decrypted live revisions
// on each read. No second persistent index can outlive deletion or retention.
export function revisionLinks(entries) {
    const links = new Map();
    const active = entries.filter(entry => entry.history.at(-1).status === 'curated');
    for (const entry of active) {
        const last = entry.history.at(-1);
        const outgoing = [];
        for (const other of active) {
            if (other === entry) continue;
            const peer = other.history.at(-1);
            let relation;
            if (last.decision?.shortcut && peer.decision?.shortcut) {
                relation = last.decision.shortcut === peer.decision.shortcut ? 'supports' : 'contradicts';
            }
            if (last.outcome?.claim === 'local source pass' && peer.outcome) {
                if (last.outcome.task === peer.outcome.task && last.outcome.replaces === peer.outcome.candidate) relation = 'supersedes';
                else if (last.outcome.sourceRevision === peer.outcome.sourceRevision && last.outcome.change === peer.outcome.change && last.outcome.sdk === peer.outcome.sdk &&
                    last.outcome.host === peer.outcome.host && last.outcome.policy === peer.outcome.policy) {
                    if (peer.outcome.claim === 'stale') relation = 'contradicts';
                    else if (peer.outcome.claim === 'local source pass') relation = 'supports';
                }
            }
            if (relation) outgoing.push({relation, id: other.id, revision: peer.revision});
        }
        links.set(entry.id, outgoing);
    }
    return links;
}

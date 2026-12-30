import {createHash} from 'node:crypto';
import {parse} from '@babel/parser';
import traverseModule from '@babel/traverse';
import {z} from 'zod';

const traverse = traverseModule.default || traverseModule;
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const manifestKey = hash('/package.json');
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const fileRef = z.strictObject({key: digest, revision: digest, symbols: digest});
const dependencyFields = {
    sources: z.array(fileRef).max(128), targets: z.array(digest).max(128),
    sdkImports: z.array(digest).max(256), sdkTypes: z.array(digest).max(256), guideScope: z.array(digest).max(512),
    guidance: z.array(z.strictObject({key: digest, revision: digest})).max(128), tests: digest, skills: z.array(digest).max(50), complete: z.boolean(),
};
export const dependencySchema = z.discriminatedUnion('version', [
    z.strictObject({version: z.literal(1), ...dependencyFields}),
    z.strictObject({version: z.literal(2), ...dependencyFields, sdkUI: z.literal(true).optional()}),
]);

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

// Exact basenames at any workspace depth. Root package.json is already
// handled by each operation's manifest contract. Nested packages are inputs.
const configNames = new Set(['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock',
    'pnpm-lock.yaml', 'bun.lock', 'bun.lockb', '.fdoignore']);
export function environmentFile({path}) {
    const name = path.slice(path.lastIndexOf('/') + 1);
    return configNames.has(name) || (name === 'package.json' && path !== '/package.json') ||
        /^tsconfig(?:[.][\w.-]+)?[.]json$/.test(name);
}

const root = '@anikitenko/fdo-sdk';
const ui = root + '/ui';

// Follow the imported binding, not its local spelling. Losing track of a
// loader-capable object (including through destructuring) is unresolved.
const loaderExports = new Set(['Module', 'default', 'createRequire', '_load']);
function usesNodeLoader(path) {
    const {node} = path;
    if (node.importKind === 'type' || node.exportKind === 'type' || node.type === 'TSImportType') return false;
    if (node.type === 'ExportNamedDeclaration') return node.specifiers.some(specifier =>
        specifier.exportKind !== 'type' && (!specifier.local || loaderExports.has(specifier.local.name ?? specifier.local.value)));
    if (node.type !== 'ImportDeclaration') return true;
    return node.specifiers.some(specifier => {
        if (specifier.importKind === 'type') return false;
        const name = specifier.imported?.name ?? specifier.imported?.value;
        if (name && !loaderExports.has(name)) return false;
        const binding = path.scope.getBinding(specifier.local.name);
        return !binding || binding.referencePaths.some(ref => {
            const use = ref.parent;
            if (ref.findParent(p => p.isTSType() || p.node.exportKind === 'type')) return false;
            if (name === 'createRequire' || name === '_load') return true;
            if (!['MemberExpression', 'OptionalMemberExpression'].includes(use.type) ||
                use.object !== ref.node) return true;
            const member = use.computed ? use.property.value : use.property.name;
            return !['builtinModules', 'isBuiltin', 'findSourceMap', 'syncBuiltinESMExports'].includes(member);
        });
    });
}

// Capture public bindings before local renaming. Namespace, computed and
// indirect SDK access cannot supply a complete named-export inventory here.
function captureBinding(path, imports) {
    const {node} = path;
    // A loader escaping its direct call can resolve arbitrary modules. Do
    // not mistake local variables or object keys named require for loaders.
    if (node.type === 'Identifier' && (node.name === 'module' || node.name === 'require') &&
        path.isReferencedIdentifier() && !path.scope.getBinding(node.name)) {
        const parent = path.parent;
        if (node.name === 'require' && !(parent.type === 'CallExpression' && parent.callee === node))
            imports.incomplete = true;
        if (node.name === 'module' && !(['MemberExpression', 'OptionalMemberExpression'].includes(parent.type) &&
            parent.object === node && (parent.computed ? parent.property.value : parent.property.name) === 'exports'))
            imports.incomplete = true;
    }
    if (node.type === 'CallExpression' && node.callee.name === 'require' && path.scope.getBinding('require')) return;
    const call = node.type === 'CallExpression' && (node.callee.type === 'Import' || node.callee.name === 'require');
    let source = node.source;
    if (call) source = node.arguments[0];
    if (node.type === 'TSExternalModuleReference') source = node.expression;
    if (node.type === 'TSImportType') source = node.argument;
    const entry = source?.type === 'TemplateLiteral' && !source.expressions.length ? source.quasis[0].value.cooked : source?.value;
    if (typeof entry !== 'string') {
        if (call || node.type === 'ImportExpression') imports.incomplete = true;
        return;
    }
    if (['node:module', 'module'].includes(entry) && usesNodeLoader(path))
        imports.incomplete = true;
    if (entry !== root && !entry.startsWith(root + '/')) return;
    if (![root, ui].includes(entry) || !['ImportDeclaration', 'ExportNamedDeclaration'].includes(node.type) ||
        !node.specifiers.length) {
        imports.incomplete = true;
        return;
    }
    if (entry === ui) imports.sdkUI = true;
    for (const binding of node.specifiers) {
        const original = binding.type === 'ExportSpecifier' ? binding.local : binding.imported;
        const name = original?.name || original?.value;
        if (!name) { imports.incomplete = true; continue; }
        const typeOnly = [node.importKind, binding.importKind, node.exportKind, binding.exportKind].includes('type');
        (typeOnly ? imports.types : imports.values).add(hash([entry, name]));
    }
}

function inspectFile(file, imports) {
    const symbols = [];
    if (/\.[cm]?[jt]sx?$/.test(file.path)) {
        const ast = parse(file.content, {sourceType: 'unambiguous', plugins: ['typescript', 'jsx']});
        if (imports) traverse(ast, {enter(path) { captureBinding(path, imports); }});
        for (const statement of ast.program.body) {
            const declaration = statement.declaration || statement;
            if (declaration.id?.name) symbols.push(declaration.id.name);
            for (const part of declaration.declarations || []) if (part.id.name) symbols.push(part.id.name);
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
    if (imports.incomplete || guides.length > 128 || targets.length > 128 || scope.length > 512 || imports.values.size > 256 ||
        imports.types.size > 256 || new Set(files.map(f => f.path)).size !== files.length) complete = false;
    return {version: 2, complete, ...(imports.sdkUI && {sdkUI: true}),
        sources: sources.slice(0, 128), targets: targets.slice(0, 128).map(hash),
        sdkImports: [...imports.values].slice(0, 256), sdkTypes: [...imports.types].slice(0, 256), guideScope: scope.slice(0, 512),
        guidance: guides.slice(0, 128), tests: fingerprint(files.filter(f => isTest(f.path))),
        skills: skillRevisions(skills || [])};
}

function sdkInventory(capabilities) {
    const entries = capabilities?.entrypoints;
    // Serialized capability summaries intentionally omit host provenance.
    // A flattened prompt copy cannot stand in for an installed inventory.
    if (!Array.isArray(capabilities?.api) || ((capabilities.schemaVersion || entries !== undefined) &&
        !Array.isArray(entries))) return {};
    const api = new Set(), types = new Set();
    const lookup = specifier => {
        const matches = entries?.filter(e => e?.specifier === specifier);
        if (matches?.length === 1 && Array.isArray(matches[0].runtimeExportNames) &&
            Array.isArray(matches[0].typeOnlyExportNames)) return matches[0];
    };
    // Legacy capabilities describe only the root. When an explicit
    // inventory exists, neither a flattened name nor a duplicate can win.
    const base = lookup(root);
    if (entries && !base) return {};
    for (const {name} of capabilities.api) {
        if (!base || base.runtimeExportNames.includes(name)) api.add(hash([root, name]));
    }
    for (const name of capabilities.typeExports || []) {
        if (!base || base.typeOnlyExportNames.includes(name)) types.add(hash([root, name]));
    }
    const widgets = lookup(ui);
    for (const name of widgets?.runtimeExportNames || []) api.add(hash([ui, name]));
    for (const name of widgets?.typeOnlyExportNames || []) types.add(hash([ui, name]));
    return {api, types, available: true, ui: !!widgets};
}

// The index belongs to one lookup. Never cache it across providers, revisions or snapshots.
export function dependencyIndex({files, targets, skills = [], capabilities}) {
    const current = new Map(files.map(file => [hash(file.path), file]));
    const requested = new Set(targets.map(hash));
    const revisions = skillRevisions(skills);
    const live = new Set(revisions);
    const scope = guideScope(targets);
    const guides = guidance(files);
    let tests, inventory;
    function relevant(refs) {
        return !requested.size || !refs?.complete || refs.targets.some(path => requested.has(path));
    }
    function checkSources(refs) {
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
    }
    function checkTestsAndGuidance(refs, decision) {
        if (!decision) {
            tests ??= fingerprint(files.filter(f => isTest(f.path)));
            if (refs.tests !== tests) return 'test evidence changed';
        }
        if (!sameGuidance(refs.guidance, guides, new Set([...scope, ...refs.guideScope]))) return 'applicable guidance changed';
        return null;
    }
    function check(refs, decision = false) {
        const reason = checkSdk(refs, decision);
        if (reason) return reason;
        return checkSources(refs) || checkTestsAndGuidance(refs, decision);
    }
    // An applied candidate is already pinned by its exact workspace digest.
    // Its guide and source bytes may legitimately differ from the baseline.
    function checkSdk(refs, decision = false) {
        if (!refs?.complete || (refs.version !== 2 && !(decision && refs.version === 1 && !refs.targets.length)))
            return 'dependencies unverified';
        if (refs.sdkImports.length || refs.sdkTypes.length) {
            inventory ??= sdkInventory(capabilities);
            if (!inventory.available || (refs.sdkUI && !inventory.ui) ||
                (refs.sdkTypes.length && !capabilities.typeExports)) return 'SDK unavailable';
            if (refs.sdkImports.some(key => !inventory.api.has(key)) ||
                refs.sdkTypes.some(key => !inventory.api.has(key) && !inventory.types.has(key))) return 'SDK export removed';
        }
        return null;
    }
    // Capture and lookup both sort the revisions, so assignment order is immaterial.
    function sameSkills(saved) {
        return saved.length === revisions.length && saved.every((key, i) => key === revisions[i]);
    }
    // A matching contract and SDK fingerprint can retain a counterexample
    // even though v1 cannot establish exact SDK bindings for positive use.
    function matchesLegacyVeto(refs) {
        return refs?.version === 1 && refs.complete && sameSkills(refs.skills) &&
            !checkSources(refs) && !checkTestsAndGuidance(refs, false);
    }
    return {relevant, check, checkSdk, sameSkills, matchesLegacyVeto};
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

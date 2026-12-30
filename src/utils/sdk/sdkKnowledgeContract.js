import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {readSdkBytes} from './sdkProvenance';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const digest = value => sha(JSON.stringify(value));
const limit = 4 * 1024 * 1024;

// Trust anchors from the qualified 1.17.0 archive. The public receipt seals
// the ordered claim approvals and their source witnesses. A locally edited
// graph cannot approve itself by recomputing its own checksums.
const release = {
    schema: '0a2c0719abc089a7a53178f2c0b1f0aad21f758c584e51ce14ae4f132554d10b',
    receipt: '9b400e28c5863bfe68a206a08de7629ae41311bbdbea146787912476fe1c3e48',
    contents: 'f55980a3c4798229afc200732fe0b76003a52eb9faed5272866054b49d8cf471',
    api: '6d8d979f6ab07c696ddb94feda8c13352e629210378e8ac22ceae2219cb21350',
    apiSchema: 'd2cdfc2bb4e5899f6bfbfd4cf013eda7fc4c5f498d0323c3047aed4e4bbf9266',
};

// Recompute the SDK contract over original bytes, independently of mtime
// and of any other installation. Never descend through a directory link.
function contents(root) {
    const names = ['package.json'];
    let count = 0, remaining = 32 * 1024 * 1024;
    function collect(relative) {
        const dir = path.join(root, relative);
        if (fs.realpathSync(dir) !== dir) return false;
        for (const child of fs.readdirSync(dir, {withFileTypes:true})) {
            if (++count > 4096 || child.isSymbolicLink()) return false;
            const name = relative + '/' + child.name;
            if (child.isDirectory()) {
                if (!collect(name)) return false;
            } else if (/\.(?:[cm]?js|d\.ts)$/.test(name)) names.push(name);
        }
        return true;
    }
    if (!collect('dist')) return;
    const hash = createHash('sha256');
    for (const name of names.sort()) {
        const bytes = readSdkBytes(root, name, Math.min(remaining, limit));
        if (!bytes) return;
        remaining -= bytes.length;
        hash.update(name + '\0' + sha(bytes) + '\n');
    }
    return hash.digest('hex');
}

export function knowledgeIdentity(root) {
    const hashFile = name => {
        try {
            const bytes = readSdkBytes(root, 'dist/' + name);
            return bytes && sha(bytes);
        } catch { return null; }
    };
    const files = ['knowledge.json', 'knowledge.schema.json'].map(hashFile);
    try { files.push(contents(root)); } catch { files.push(null); }
    return digest([root, ...files]);
}

function reviewed(guide) {
    const {publicSha256, ...receipt} = guide.snapshot;
    const decisions = ['concepts', 'grammar', 'recipes'].flatMap(kind => guide[kind].map(row =>
        ({kind, id:row.id, claimSha256:digest(row), decision:'accept'})));
    return publicSha256 === release.receipt && digest({receipt, sources:guide.sources}) === publicSha256 &&
        receipt.decisionsSha256 === digest({candidateSha256:receipt.candidateSha256, decisions});
}

function validGraph(root, guide, api) {
    const {concepts, grammar, recipes, sources} = guide;
    const byId = rows => new Map(rows.map(row => [row.id,row]));
    const symbols = byId(api.symbols), refs = byId(sources), rules = byId(grammar), flows = byId(recipes);
    const records = [...concepts,...grammar,...recipes,...sources];
    if (byId(records).size !== records.length || symbols.size !== api.symbols.length) return false;
    const used = new Set(), terms = new Set(), declarations = new Map();
    for (const {id,kind,role,path,selector,sha256,symbolIds} of sources) {
        const evidence = {kind,...(role && {role}),path,selector,sha256,symbolIds};
        if (id !== 'ev-' + digest(evidence).slice(0,24) || !symbolIds.every(key => {
            const s = symbols.get(key);
            return s && key === 'sym:' + s.exportKey + ':' + s.name;
        })) return false;
        if (kind === 'declaration') {
            if (!declarations.has(path)) declarations.set(path,readSdkBytes(root,path));
            const file = declarations.get(path);
            const [,start,end] = /^bytes:(\d+)-(\d+)$/.exec(selector) || [];
            if (!file || !(+start < +end && +end <= file.length) || sha(file.subarray(+start,+end)) !== sha256) return false;
        }
    }
    const cites = row => row.evidence.map(id => { used.add(id); return refs.get(id); });
    function step(row, allowed) {
        return allowed.includes(row.subject) &&
            (symbols.get(row.subject).importKind !== 'type-only' || ['instance','payload','reference'].includes(row.receiver)) &&
            cites(row).some(ref => ref.symbolIds.includes(row.subject));
    }
    for (const c of concepts) {
        for (const term of c.terms) {
            const key = normalizeTerms(term);
            if (!key || terms.has(key)) return false;
            terms.add(key);
        }
        const ids = [...c.symbolIds,...c.relatedSymbolIds], evidence = cites(c);
        if (ids.length !== new Set(ids).size || ids.some(id => !symbols.has(id) || symbols.get(id).deprecated)) return false;
        if (!c.symbolIds.every(id => evidence.some(e => e.kind === 'declaration' &&
            e.path === symbols.get(id).declarationPath && e.symbolIds.includes(id)))) return false;
        if (!c.relatedSymbolIds.every(id => evidence.some(e => e.kind !== 'declaration' &&
            e.symbolIds.includes(id) && c.symbolIds.some(key => e.symbolIds.includes(key))))) return false;
        const links = concepts.filter(row => row.symbolIds.some(id => c.relatedSymbolIds.includes(id))).map(row => row.id).sort();
        if (JSON.stringify(links) !== JSON.stringify(c.relatedConceptIds)) return false;
        for (const id of c.ruleIds) {
            const rule = rules.get(id);
            if (rule?.domain !== c.domain || !step(rule,c.symbolIds)) return false;
            rules.delete(id);
        }
        for (const id of c.recipeIds) {
            const recipe = flows.get(id);
            if (recipe?.domain !== c.domain || !recipe.steps.some(s => c.symbolIds.includes(s.subject)) ||
                !recipe.steps.every(s => step(s,ids))) return false;
            flows.delete(id);
        }
    }
    return !rules.size && !flows.size && used.size === refs.size && [...used].every(id => refs.has(id));
}

const normalizeTerms = text => (text.toLowerCase().replaceAll('_','-').match(/[a-z0-9-]+/g) || []).join(' ');

export function validKnowledge(root, guide, schema, api, files, validatorFor) {
    if (api.schemaVersion !== '1.0.0' || guide.status !== 'generated' ||
        sha(schema) !== release.schema || guide.schemaSha256 !== release.schema ||
        !validatorFor(schema)(guide)) return false;
    const {sdk} = guide;
    return sdk.name === api.package.name && sdk.version === api.package.version &&
        sdk.sdkApiVersion === api.package.sdkApiVersion && sdk.contentsSha256 === api.package.contentsSha256 &&
        sdk.authoringApiSha256 === release.api && sha(files[0].content) === release.api &&
        sdk.authoringSchemaSha256 === release.apiSchema && sha(files[1].content) === release.apiSchema &&
        sdk.contentsSha256 === release.contents && contents(root) === release.contents &&
        reviewed(guide) && validGraph(root,guide,api);
}

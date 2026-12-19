import {parse} from '@babel/parser';
import {z} from 'zod';
import {readPluginAcceptanceCriteria} from '../plugins/authoring/pluginAcceptanceCriteria';
import {readSkillFingerprint} from '../sdk/pluginGuideFingerprint';
import {behaviorDigest, guideDigest} from './evidenceLineage';
import {readExamples, readTest} from './readExamples';
import {lessonText} from './lessonText';

export const readKind = z.enum(['retry', 'coalescing']);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const readRepairSchema = z.strictObject({
    version: z.literal(1), kind: readKind, contract: digest, claim: digest, test: digest, environment: digest,
});

const program = content => parse(content, {sourceType: 'module', plugins: ['typescript'], attachComment: false}).program;
const syntax = tree => JSON.stringify(tree, (key, value) =>
    ['start', 'end', 'loc', 'extra'].includes(key) ? undefined : value);

// The exported name can vary, but it cannot capture a global used in the
// reference implementation. Leave every other identifier and binding intact.
function shape(content) {
    const tree = program(content);
    const fn = tree.body.at(-1)?.declaration;
    const name = fn?.id?.name;
    if (fn?.type !== 'FunctionDeclaration' || !/^[a-z][a-zA-Z0-9_]*$/.test(name || '') ||
        /^(undefined|eval|arguments)$/.test(name)) return {};
    fn.id.name = 'subject';
    return {name, syntax: syntax(tree)};
}

const contracts = Object.fromEntries(Object.entries(readExamples).map(([kind, example]) => {
    const before = shape(example.before).syntax;
    const after = shape(example.after).syntax;
    // Changing the matcher examples, required test or either reviewed wording
    // invalidates earlier evidence even if the taxonomy stays the same.
    const stamp = guideDigest(JSON.stringify([1, before, after, example.test, lessonText(kind, true), lessonText(kind, false)]));
    return [kind, {before, after, stamp}];
}));
export const readStamp = kind => contracts[kind]?.stamp;

function environment(files) {
    const manifest = JSON.parse(files.find(f => f.path === '/package.json')?.content || 'null');
    const compatibility = manifest?.fdo?.compatibility;
    if (![compatibility?.api, compatibility?.sdk, manifest?.dependencies?.['@anikitenko/fdo-sdk']]
        .every(value => typeof value === 'string' && value.trim())) return;
    const config = files.filter(f => /(?:^|\/)(?:[^/]*lock[^/]*|tsconfig[^/]*\.json|\.fdoignore)$/.test(f.path))
        .map(f => guideDigest(JSON.stringify([f.path, f.content]))).sort();
    return guideDigest(JSON.stringify([manifest.dependencies, manifest.devDependencies, manifest.fdo.compatibility, config]));
}

// Require the named acceptance callback to exercise this exact sibling
// module. Validate the imports and the full test, not just a user-chosen title.
function inspect(files, file, sdk) {
    const path = /^(\/(?:[\w-]+\/)*)([\w-]+)\.ts$/.exec(file?.path);
    if (!sdk || !path || file.content.length > 32000 || !file.content.includes('GET')) return;
    // An extensionless test import must have exactly one possible owner.
    const sibling = file.path.slice(0, -3);
    if (files.some(f => f !== file && (f.path === sibling || f.path.startsWith(sibling + '.') ||
        f.path.startsWith(sibling + '/')) && !/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(f.path))) return;
    const {name, syntax: source} = shape(file.content);
    const kind = readKind.options.find(k => source && source === contracts[k].before);
    if (!kind) return;
    const guide = files.find(f => f.path === '/SKILL.md')?.content;
    if (readSkillFingerprint(guide) !== sdk) return;
    const example = readExamples[kind];
    const matches = readPluginAcceptanceCriteria(guide).filter(c => c.testName === example.testName);
    if (matches.length !== 1) return;
    const [criterion] = matches;
    const test = files.find(f => f.path === criterion.testFile);
    if (!test || test.content.length > 32000 || test.path.slice(0, test.path.lastIndexOf('/') + 1) !== path[1]) return;
    const tree = program(test.content);
    if (syntax(tree) !== syntax(program(readTest(example, path[2], name)))) return;
    const stamp = environment(files);
    if (!stamp) return;
    return {name, proof: {version: 1, kind, contract: readStamp(kind), environment: stamp,
        claim: guideDigest(criterion.description.trim()), test: behaviorDigest(tree.body.at(-1).expression.arguments[1])}};
}

export function readRepair(before, changes, sdk) {
    const [change] = changes;
    if (changes.length !== 1 || change.content.length > 32000 || !change.content.includes('GET')) return;
    try {
        const match = inspect(before, before.find(f => f.path === change.path), sdk);
        if (!match) return;
        const applied = shape(change.content);
        if (applied.name === match.name && applied.syntax === contracts[match.proof.kind].after) return match.proof;
    } catch { /* Unknown code remains private. */ }
}

export function verifiedRead(o) {
    const proof = o?.readRepair;
    if (proof && proof.contract === readStamp(proof.kind) && o.checks.acceptance === 'passed' &&
        o.checks.types === 'passed' && o.checks.tests === 'passed' &&
        o.validations?.some(v => v.claim === proof.claim && v.test === proof.test)) return proof.kind;
}

export function readTarget(files, targets, sdk, intent) {
    if (targets.length !== 1 || !intent) return;
    if (/\b(?:write\w*|upload\w*|mutat\w*|post|put|patch|delete|permission\w*|forbidden|unauthori[sz]ed|invalid\w*|accessdenied|denied|40[013])\b/i.test(intent)) return;
    if (/\b(?:logs?|ignore|never|avoid|instead|offset|explain|only|not|disable|unbounded|persist\w*)\b|n't|sdk.{0,24}retr/i.test(intent)) return;
    const retry = /\b(?:retr(?:y|ies|ying)|backoff|throttl\w*)\b/i.test(intent);
    const share = /\b(?:coalesc\w*|deduplicat\w*|in.flight|duplicate reads?)\b/i.test(intent);
    if (retry === share) return;
    try {
        const target = inspect(files, files.find(f => f.path === targets[0]), sdk)?.proof;
        if (target?.kind === (retry ? 'retry' : 'coalescing')) return target;
    } catch { /* Malformed or ambiguous target. */ }
}

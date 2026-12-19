/** @jest-environment node */
import {HOST_PLUGIN_API_VERSION} from '../../src/utils/sdk/pluginHostContract';
import {workspaceAuthoringContract, validateAiCompatibilityChanges, validateAiPackageChanges, pluginAuthoringInstructions} from '../../src/utils/sdk/pluginAuthoringContract';
const host = {fdo: '1.4.0', sdk: '1.8.3', api: '1.0.0', features: {pluginDoctorReport: true}};
const pkg = compatibility => JSON.stringify({name: 'tools', ...(compatibility === undefined ? {} : {fdo: {compatibility}})});
const policy = {fdo: '>=1.0.3 <2', sdk: '^1.8.0', api: '^1', features: ['pluginDoctorReport']};

test('missing support declarations are build targets, not verified old-host support', () => {
    const context = workspaceAuthoringContract({'/package.json': pkg()}, host);
    expect(context.compatibility).toMatchObject({declared: false, supportedFdo: '>=1.4.0 <2.0.0'});
    expect(context.compatibility.summary).toContain('does not verify older FDO');
    expect(context.contract).toMatchObject({apiVersion: HOST_PLUGIN_API_VERSION, contractVersion: '1.0.0', capabilitySchemaVersion: '1.1.0'});
});

test('AI instructions include host facts and the target policy without claiming permission grants', () => {
    const instructions = pluginAuthoringInstructions({'/package.json': pkg(policy)});
    expect(instructions).toContain('host-owned facts; grants no permissions');
    expect(instructions).toContain('>=1.0.3 <2');
    expect(instructions).toContain('Do not remove, widen, or retarget');
    expect(instructions).toContain('not older FDO releases');
});

test.each([
    [undefined, 'remove fdo.compatibility'],
    [{...policy, fdo: '*'}, 'supported fdo range'],
    [{...policy, fdo: '>=1.4.0 <2'}, 'supported fdo range'],
    [{...policy, sdk: '*'}, 'supported sdk range'],
    [{...policy, api: '*'}, 'supported api range'],
    [{...policy, features: []}, 'required feature'],
])('AI cannot silently change a maintainer support policy to %j', (next, message) => {
    expect(validateAiCompatibilityChanges(pkg(policy), pkg(next), host).join('\n')).toContain(message);
});

test('ordinary package edits and semantically equal ranges preserve policy', () => {
    const next = JSON.stringify({name: 'renamed', fdo: {compatibility: {...policy, sdk: '>=1.8.0 <2.0.0-0', api: '>=1.0.0 <2.0.0-0'}}});
    expect(validateAiCompatibilityChanges(pkg(policy), next, host)).toEqual([]);
    expect(validateAiCompatibilityChanges(pkg(), pkg(), host)).toEqual([]);
});

test('a new policy cannot promise older hosts just because current compilation passes', () => {
    expect(validateAiCompatibilityChanges(pkg(), pkg({fdo: '^1'}), host).join('\n')).toContain('AI cannot change');
    expect(validateAiCompatibilityChanges(pkg(), pkg({fdo: '>=1.4.0 <2', sdk: '^1.8.3', api: '^1'}), host)).toEqual([]);
});

test('invalid policies and unavailable features fail closed', () => {
    expect(workspaceAuthoringContract({'/package.json': '{broken'}, host).compatibility.status).toBe('incompatible');
    expect(validateAiCompatibilityChanges(pkg(), pkg({fdo: '^1', features: ['unknown']}), host).join('\n')).toContain('unavailable');
});

describe('assistant edits to plugin package.json', () => {
    const edit = (before, after) => validateAiPackageChanges(JSON.stringify(before), JSON.stringify(after), host);
    test.each(['scripts','bin','exports','optionalDependencies','bundledDependencies','bundleDependencies','overrides','resolutions'])(
        'rejects a new or changed %s but allows existing local tooling', field => {
            const original = {name:'tools', [field]:{a:'one',b:'two'}};
            expect(edit({}, original).join(' ')).toContain('"' + field + '"');
            expect(edit(original, {...original,[field]:{b:'two',a:'one'},description:'Updated'})).toEqual([]);
            expect(edit(original, {...original,[field]:{a:'new'}}).join(' ')).toContain('"' + field + '"');
        });
    test.each(['dependencies','peerDependencies','devDependencies'])('checks only new or changed entries in %s', field => {
        const original = {[field]:{legacy:'file:../local'}};
        const allowed = {...original[field],react:'~18.2.0','react-dom':'18.2.0','@anikitenko/fdo-sdk':'^1.9.2-beta.1'};
        expect(edit(original, {[field]:allowed})).toEqual([]);
        for (const spec of ['latest','*','file:../local','workspace:*','npm:other@1','https://example.org/pkg.tgz','git+ssh://example.org/pkg']) {
            expect(edit(original,{[field]:{...allowed,react:spec}}).join(' ')).toContain('Invalid ' + field + ' entry "react"');
        }
        expect(edit(original,{[field]:{...allowed,other:'1.0.0'}}).join(' ')).toContain('"other"');
        expect(edit({}, {[field]:[]})).toHaveLength(1);
    });
    test('rejects malformed and non-object manifest proposals and retains support-range checks', () => {
        for(const invalid of ['{','[]','null','42']) expect(validateAiPackageChanges(undefined,invalid,host).join(' ')).toContain('/package.json:');
        expect(validateAiPackageChanges(pkg(policy),'{}',host).join(' ')).toContain('cannot remove fdo.compatibility');
        expect(validateAiPackageChanges(undefined,pkg(),host)).toEqual([]);
    });
});

test('AI cannot put compatibility flags at fdo.features', () => {
    const misplaced = JSON.stringify({fdo: {compatibility: policy, features: ['aiDesktopSessions']}});
    expect(validateAiCompatibilityChanges(pkg(), misplaced, host).join(' ')).toContain('Move fdo.features');
});

/** @jest-environment node */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {readInstalledAuthoringContracts, installedSdkKnowledgeIdentity} from '../../src/utils/sdk/installedAuthoringContracts';
import {getCachedFdoSdkKnowledgeIndex} from '../../src/utils/sdk/installedSdkKnowledge';
import {searchFdoSdkKnowledge, shouldUseFdoSdkKnowledge} from '../../src/utils/sdk/fdoSdkKnowledge';
import {HOST_SERVICES_AUTHORING_GUIDE} from '../../src/utils/plugins/authoring/hostServicesAuthoringGuide';
import {buildCodingEvidence} from '../../src/utils/ai/generation/codingEvidence';
import {getAllHostNetworkScopePolicies} from '../../src/utils/plugins/security/networkScopeRegistry';
jest.mock('electron', () => ({app: {isPackaged: false}}));

test('SSH metadata and advanced Git requests retrieve current installed contracts and shared host guidance', () => {
    const index = getCachedFdoSdkKnowledgeIndex();
    for (const prompt of ['Show SSH profile host port username and fingerprint', 'Use named Git remotes with pull submodules and LFS']) {
        expect(shouldUseFdoSdkKnowledge({action:'smart',prompt})).toBe(true);
        const results = searchFdoSdkKnowledge(index,prompt,{limit:6});
        expect(results.some(item=>item.path==='fdo-host/SECRETS_SSH_GIT.md')).toBe(true);
        expect(results.some(item=>/(?:^|\/)SECRETS_AND_SSH\.md$/.test(item.path))).toBe(true);
    }
    const metadata = searchFdoSdkKnowledge(index,'SSHProfileSummary profile host port username metadata',{limit:6});
    expect(metadata.some(item=>/\.d\.ts$/.test(item.path)&&item.content.includes('host?: string')&&item.content.includes('trustedHostKey?: string'))).toBe(true);
    expect(HOST_SERVICES_AUTHORING_GUIDE).toContain('Handle absent optional fields');
    expect(HOST_SERVICES_AUTHORING_GUIDE).toContain('not Git-only bindings');
    const remote=searchFdoSdkKnowledge(index,'SSH watchStatus streaming output cancel remote commands flush persistent save',{limit:6});
    expect(remote.some(item=>/(?:^|\/)FDO_HOST_REMOTE_COMMANDS_HANDOFF\.md$/.test(item.path))).toBe(true);
    expect(HOST_SERVICES_AUTHORING_GUIDE).toContain('ssh.status.watch');
    expect(HOST_SERVICES_AUTHORING_GUIDE).toContain('store.flush()');
    expect(HOST_SERVICES_AUTHORING_GUIDE).toContain('remoteProcessStopped:null');
});

test('legacy listener migration gets installed action signatures without an existing SDK import', () => {
    const evidence = buildCodingEvidence(getCachedFdoSdkKnowledgeIndex(), {
        targetPath: '/features/calculator/actions.ts', source: 'root.addEventListener("click", onClick);',
    });
    for (const signature of ['function defineRenderOnLoadActions(options:', 'bindings: RenderOnLoadActionBinding[]',
        'handler: string', 'setup?: string', 'lifecycleKey?: string', 'event: Event', 'element: Element']) {
        expect(evidence).toContain(signature);
    }
    expect(evidence.length).toBeLessThanOrEqual(7000);
    const fixture = buildCodingEvidence(getCachedFdoSdkKnowledgeIndex(), {
        targetPath: '/tests/acceptance.test.ts', source: 'input.addEventListener("click", onClick);',
    });
    expect(fixture).toContain('resolveRenderOnLoadSource(output: RenderOnLoadOutput): string');
    expect(fixture).toContain('type RenderOnLoadOutput = RenderOnLoadSource | RenderOnLoadModule');
    expect(fixture).toContain('event: Event');
});

test('initial renderer includes the installed input builder and option types despite competing service evidence', () => {
    const evidence = buildCodingEvidence(getCachedFdoSdkKnowledgeIndex(), {
        targetPath: '/render.tsx', prompt: 'Render a styled credential input using the stylesheet and saved API credentials',
    });
    expect(evidence).toContain('new DOM(true).createElement("input", attributes)');
    for (const signature of ['constructor(id?: string, styleOptions?: Partial<DOMOptions>', 'createInput(type: string): string',
        'interface DOMOptions', 'interface DOMStyleMap']) expect(evidence).toContain(signature);
});

test('network and credential requests retrieve real backend APIs and current host scope policies', () => {
    const index = getCachedFdoSdkKnowledgeIndex();
    const results = searchFdoSdkKnowledge(index, 'Save API credentials securely and check an HTTPS endpoint');
    expect(results[0].path).toBe('fdo-host/NETWORK_CREDENTIALS.md');
    expect(results.some(item => /\.d\.ts$/.test(item.path) && item.content.includes('class SecretStore'))).toBe(true);
    expect(results.some(item => item.path === 'fdo-host/network-scopes.json')).toBe(true);
    expect(results.some(item => item.path === 'fdo-host/SECRETS_SSH_GIT.md')).toBe(false);
    const policies = index.filter(item => item.path === 'fdo-host/network-scopes.json')
        .sort((a, b) => a.chunkIndex - b.chunkIndex).map(item => item.content).join('\n');
    expect(JSON.parse(policies)).toEqual(getAllHostNetworkScopePolicies());
    const evidence = buildCodingEvidence(index, {prompt: 'Implement endpoint checks with saved API credentials',
        source: 'import {DOM, DOMText, DOMInput, DOMButton, FDO_SDK} from "@anikitenko/fdo-sdk";'});
    expect(evidence).toContain('Backend fetch(url, options)');
    expect(evidence).toContain('readonly secrets: SecretStore');
    expect(evidence).toContain('get(key: string): Promise<string | null>');
    expect(evidence).toContain('set(key: string, value: string): Promise<void>');
    expect(evidence).toContain('no SDK network adapter is needed');
    expect(evidence).toContain('Do not invent adapters or permanently disable');
    expect(evidence).toContain('"loopback-dev"');
    expect(evidence).toContain('"public-web-secure"');
    expect(evidence.length).toBeLessThanOrEqual(7000);
});

test('reads and schema-validates the installed SDK public contracts and indexes them for coding evidence', () => {
    const result = readInstalledAuthoringContracts(path.resolve('node_modules/@anikitenko/fdo-sdk'));
    expect(result.contracts.dom).toMatchObject({status: 'supported', version: '1.0.0'});
    expect(result.contracts.components).toMatchObject({status: 'supported', version: '1.2.0'});
    expect(result.contracts.components.data.components.map(item => item.identity)).toEqual(expect.arrayContaining(['fdo.dialog', 'fdo.confirmation-dialog', 'fdo.popover']));
    expect(result.contracts.previews).toMatchObject({status:'supported',version:'1.0.0'});
    const index = getCachedFdoSdkKnowledgeIndex();
    expect(index.some(item => item.path === 'dist/dom-authoring-contract.json')).toBe(true);
    expect(index.some(item => item.path === 'dist/ui-components.json')).toBe(true);
    expect(index.some(item => item.path === 'dist/ui-previews.json')).toBe(true);
    expect(index.some(item => /AUTHORING_COMPONENTS/.test(item.path))).toBe(true);
    expect(index.some(item => /AUTHORING_COMPATIBILITY/.test(item.path))).toBe(true);
    expect(getCachedFdoSdkKnowledgeIndex()).toBe(index);
});

test('rejects unsupported majors, malformed contracts and version mismatches; legacy packages remain usable', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-authoring-contract-'));
    const write = (name, data) => fs.writeFileSync(path.join(root, name), JSON.stringify(data));
    try {
        const manifest = {name: '@anikitenko/fdo-sdk', version: '1.6.0', exports: {
            './dom-authoring-contract.json': './dom.json', './dom-authoring-contract.schema.json': './schema.json'}};
        write('package.json', manifest);
        write('schema.json', {type: 'object', required: ['contractVersion', 'sdkVersion', 'classes'], properties: {classes: {type: 'array'}}});
        write('dom.json', {contractVersion: '2.0.0', sdkVersion: '1.6.0', classes: []});
        expect(readInstalledAuthoringContracts(root).contracts.dom).toMatchObject({status: 'unsupported'});
        write('dom.json', {contractVersion: '1.0.0', sdkVersion: '1.6.0'});
        expect(readInstalledAuthoringContracts(root).contracts.dom.status).toBe('invalid');
        write('dom.json', {contractVersion: '1.0.0', sdkVersion: '1.5.2', classes: []});
        expect(readInstalledAuthoringContracts(root).contracts.dom.message).toContain('version differs');
        write('dom.json', {contractVersion: '1.1.0', sdkVersion: '1.6.0', classes: [], extra: 'additive'});
        expect(readInstalledAuthoringContracts(root).contracts.dom.status).toBe('supported');
        const before = installedSdkKnowledgeIdentity(root, path.join(root, 'dist'));
        write('package.json', {...manifest, version: '1.6.1'});
        expect(installedSdkKnowledgeIdentity(root, path.join(root, 'dist'))).not.toBe(before);
        const beforeDocs = installedSdkKnowledgeIdentity(root, path.join(root, 'dist'));
        fs.mkdirSync(path.join(root,'docs'));
        fs.writeFileSync(path.join(root,'docs/SECRETS_AND_SSH.md'),'Updated SSH profile metadata contract');
        expect(installedSdkKnowledgeIdentity(root, path.join(root, 'dist'))).not.toBe(beforeDocs);
        write('package.json', {name: '@anikitenko/fdo-sdk', version: '1.5.2'});
        expect(readInstalledAuthoringContracts(root).contracts).toEqual({dom: {status: 'absent'}, components: {status: 'absent'}, previews:{status:'absent'}});
    } finally {fs.rmSync(root, {recursive: true, force: true});}
});

test('container CLI dependencies retrieve the host-owned deployment contract and current tool catalog',()=>{
    const index=getCachedFdoSdkKnowledgeIndex();
    const results=searchFdoSdkKnowledge(index,'Declare CLI tool dependencies for a Docker container export',{limit:6});
    expect(results.some(item=>item.path==='fdo-host/DEPLOYMENT_TOOLS.md' && item.content.includes('fdo.deployment'))).toBe(true);
    expect(results.some(item=>item.path==='fdo-host/deployment-tools.json' && item.content.includes('azure-cli'))).toBe(true);
});

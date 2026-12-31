import {knowledgeIdentity, validKnowledge} from './sdkKnowledgeContract';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import Module from 'node:module';
import Ajv2020 from 'ajv/dist/2020';
import {valid, major} from 'semver';
import {readSdkBytes, sdkFile, sdkDeclarations, sdkManifest, sdkTargets} from './sdkProvenance';
import {HOST_AUTHORING_CONTRACT_MAJORS} from './pluginHostContract';

const artifacts = {dom: 'dom-authoring-contract', components: 'ui-components', previews: 'ui-previews'};
const authoringApiSchemaMajor = 1;
const validators = new Map();
const validatorFor = source => {
    if (!validators.has(source)) {
        if (validators.size >= 8) validators.clear();
        validators.set(source, new Ajv2020({strict: false}).compile(JSON.parse(source)));
    }
    return validators.get(source);
};

function readExportedJson(resolve, packagePath, packageExports, name) {
    const specifier = `@anikitenko/fdo-sdk/${name}.json`;
    if (!packageExports?.[`./${name}.json`]) return {status: 'absent'};
    const target = packageExports['./' + name + '.json'];
    if (typeof target !== 'string' || !/^\.\/[\w./-]+\.json$/.test(target) ||
        target.slice(2).split('/').some(part => !part || part === '.' || part === '..')) return {status:'invalid'};
    const relative = target.slice(2);
    let content, data;
    try {
        const filename = sdkFile(packagePath, relative);
        if (!filename || resolve.resolve(specifier) !== filename) return {status:'invalid'};
        const bytes = readSdkBytes(packagePath, relative);
        if (!bytes) return {status:'invalid'};
        content = bytes.toString('utf8');
        if (!Buffer.from(content).equals(bytes)) return {status:'invalid'};
        data = JSON.parse(content);
    } catch {return {status:'invalid', message:specifier + ': unreadable JSON'};}
    return {status: 'read', path: relative.split(path.sep).join('/'), content, data};
}

export function readInstalledAuthoringApi(resolve, packagePath, packageManifest, observe) {
    const apiFile = readExportedJson(resolve, packagePath, packageManifest.exports, 'authoring-api');
    observe?.(apiFile);
    if (apiFile.status !== 'read') return apiFile;
    const schemaFile = readExportedJson(resolve, packagePath, packageManifest.exports, 'authoring-api.schema');
    observe?.(schemaFile);
    if (schemaFile.status !== 'read') return {status: 'invalid', message: schemaFile.message || 'Published authoring-api schema export is absent.'};
    const api = apiFile.data;
    if (!valid(api?.schemaVersion)) return {status: 'invalid', message: 'authoring-api.json has an invalid schemaVersion.'};
    if (major(api.schemaVersion) !== authoringApiSchemaMajor) {
        return {status: 'unsupported', version: api.schemaVersion, message: `FDO supports authoring-api schema major ${authoringApiSchemaMajor} only.`};
    }
    if (packageManifest.name !== '@anikitenko/fdo-sdk' || api.package?.name !== packageManifest.name
        || api.package?.version !== packageManifest.version) {
        return {status: 'invalid', message: 'authoring-api.json package identity differs from the installed SDK.'};
    }
    let validate;
    try {validate = validatorFor(schemaFile.content);}
    catch (error) {return {status: 'invalid', message: `Published authoring-api schema is invalid: ${error.message}`};}
    if (!validate(api)) {
        return {status: 'invalid', message: `authoring-api.json failed published schema validation: ${JSON.stringify(validate.errors).slice(0, 700)}`};
    }
    return {status: 'supported', data: api};
}

function readKnowledge(resolve, root, manifest, api, files) {
    if (api.status !== 'supported') return {status:'unavailable'};
    try {
        const knowledge = readExportedJson(resolve,root,manifest.exports,'knowledge');
        if (knowledge.status !== 'read') return {status:knowledge.status};
        const guide = knowledge.data;
        if (guide?.schemaVersion !== '2.0.0') return {status:'unsupported'};
        if (['not_generated','stale'].includes(guide.status)) return {status:guide.status};
        const schema = readExportedJson(resolve,root,manifest.exports,'knowledge.schema');
        if (schema.status !== 'read' || !validKnowledge(root,guide,schema.content,api.data,files,validatorFor))
            return {status:'invalid'};
        return {status:'supported',data:guide};
    } catch { return {status:'invalid'}; }
}

// Read published JSON exports, never execute SDK/frontend or workspace code.
// Contract majors are independent of SDK/handshake/capability versions.
export function readInstalledAuthoringContracts(packagePath) {
    packagePath = fs.realpathSync(packagePath);
    const manifest = sdkManifest(packagePath);
    const resolve = Module.createRequire(path.join(packagePath, 'package.json'));
    const files = [], contracts = {};
    const inputs = [];
    const authoringApi = readInstalledAuthoringApi(resolve, packagePath, manifest, file => inputs.push(file));
    const knowledge = readKnowledge(resolve, packagePath, manifest, authoringApi, inputs);
    for (const [kind, name] of Object.entries(artifacts)) {
        const specifier = `@anikitenko/fdo-sdk/${name}.json`;
        if (!manifest.exports?.[`./${name}.json`]) {contracts[kind] = {status: 'absent'}; continue;}
        // Validation failures intentionally share this boundary with operation failures.
        try {
            const file = readExportedJson(resolve,packagePath,manifest.exports,name);
            const schema = readExportedJson(resolve,packagePath,manifest.exports,name + '.schema');
            if (file.status !== 'read' || schema.status !== 'read') {
                contracts[kind] = {status:'invalid', message:specifier + ' or its schema is unavailable.'};
                continue;
            }
            const {data} = file;
            if (!valid(data.contractVersion) || !HOST_AUTHORING_CONTRACT_MAJORS[kind]?.includes(major(data.contractVersion))) {
                contracts[kind] = {status: 'unsupported', version: data.contractVersion, message: `FDO supports ${kind} authoring contract major ${HOST_AUTHORING_CONTRACT_MAJORS[kind]?.join(', ')} only.`}; continue;
            }
            if (kind !== 'previews' && data.sdkVersion !== manifest.version) {
                //noinspection ExceptionCaughtLocallyJS
                throw new Error('Contract SDK version differs from the installed package.');
            }
            const validate = validatorFor(schema.content);
            if (!validate(data)) {
                //noinspection ExceptionCaughtLocallyJS
                throw new Error('Published contract failed schema validation: ' + JSON.stringify(validate.errors).slice(0, 700));
            }
            if (kind === 'previews' && (contracts.components?.status !== 'supported' || data.componentContractVersion !== contracts.components.version
                || data.cases.some(item => !contracts.components.data.components.some(component => component.identity === item.identity && component.states.includes(item.state))))) {
                    //noinspection ExceptionCaughtLocallyJS
                    throw new Error('Preview cases do not match the installed component contract.');
                }
            contracts[kind] = {status: 'supported', version: data.contractVersion, data};
            files.push({path:file.path,content:file.content});
        } catch (error) {contracts[kind] = {status: 'invalid', message: `${specifier}: ${error.message}`};}
    }
    return {sdkVersion: manifest.version, contracts, authoringApi, knowledge, files};
}

export function installedSdkKnowledgeIdentity(packagePath, distPath) {
    if (!fs.existsSync(packagePath)) return [packagePath, distPath, 'absent'].join('|');
    const root = fs.realpathSync(packagePath);
    const files = ['package.json', 'dist/fdo-sdk.bundle.js', 'dist/authoring-api.json', 'dist/authoring-api.schema.json', 'dist/@types/types.d.ts',
        'docs/SECRETS_AND_SSH.md', 'docs/FDO_HOST_SECRETS_SSH_HANDOFF.md',
        'docs/FDO_HOST_REMOTE_COMMANDS_HANDOFF.md', 'docs/SSH_TERMINALS.md', 'docs/FDO_HOST_TERMINAL_X11_HANDOFF.md',
        ...Object.values(artifacts).flatMap(name => [`dist/${name}.json`, `dist/${name}.schema.json`])];
    try {
        const packageManifest = sdkManifest(root);
        const resolve = Module.createRequire(path.join(packagePath, 'package.json'));
        for (const key of ['.', './ui']) {
            const entry = sdkTargets(packageManifest.exports?.[key]);
            for (const target of [entry?.import, entry?.require, entry?.types]) {
                if (typeof target === 'string' && /^\.\/dist\/[\w./-]+$/.test(target) && !target.split('/').includes('..'))
                    files.push(target.slice(2));
            }
        }
        for (const name of ['authoring-api', 'authoring-api.schema']) {
            if (!packageManifest.exports?.[`./${name}.json`]) continue;
            const filename = fs.realpathSync(resolve.resolve(`@anikitenko/fdo-sdk/${name}.json`));
            const relative = path.relative(packagePath, filename);
            if (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) files.push(relative);
        }
    } catch (_) { /* A missing or invalid export is represented by the package identity and unavailable artifact. */ }
    // A declaration may be re-exported through several intermediate files.
    // File metadata alone cannot identify an in-place runtime replacement.
    const digest = createHash('sha256').update(knowledgeIdentity(root));
    const include = name => {
        try {
            const bytes = readSdkBytes(root, name);
            const content = bytes ? createHash('sha256').update(bytes).digest('hex') : null;
            digest.update(JSON.stringify([name, content]));
        } catch { digest.update(JSON.stringify([name, null])); }
    };
    for (const file of new Set(files)) include(file);
    try {
        for (const file of sdkDeclarations(root)) include(path.relative(root, file));
    } catch { digest.update('declarations unavailable'); }
    return [packagePath, distPath, digest.digest('hex')].join('|');
}

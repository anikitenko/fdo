import fs from 'node:fs';
import path from 'node:path';
import Module from 'node:module';
import Ajv2020 from 'ajv/dist/2020';
import {valid, major} from 'semver';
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
    let filename;
    try {filename = fs.realpathSync(resolve.resolve(specifier));}
    catch (error) {return {status: 'invalid', message: `${specifier}: ${error.message}`};}
    const relative = path.relative(packagePath, filename);
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)
        || path.extname(relative).toLowerCase() !== '.json') {
        return {status: 'invalid', message: `${specifier}: export resolves to an invalid path.`};
    }
    let content, data;
    try {
        content = fs.readFileSync(filename, 'utf8');
        data = JSON.parse(content);
    } catch (error) {return {status: 'invalid', message: `${specifier}: ${error.message}`};}
    return {status: 'read', path: relative.split(path.sep).join('/'), content, data};
}

function readInstalledAuthoringApi(resolve, packagePath, packageManifest) {
    const apiFile = readExportedJson(resolve, packagePath, packageManifest.exports, 'authoring-api');
    if (apiFile.status !== 'read') return apiFile;
    const schemaFile = readExportedJson(resolve, packagePath, packageManifest.exports, 'authoring-api.schema');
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

// Read published JSON exports, never execute SDK/frontend or workspace code.
// Contract majors are independent of SDK/handshake/capability versions.
export function readInstalledAuthoringContracts(packagePath) {
    packagePath = fs.realpathSync(packagePath);
    const manifest = JSON.parse(fs.readFileSync(path.join(packagePath, 'package.json'), 'utf8'));
    const resolve = Module.createRequire(path.join(packagePath, 'package.json'));
    const files = [], contracts = {};
    const authoringApi = readInstalledAuthoringApi(resolve, packagePath, manifest);
    for (const [kind, name] of Object.entries(artifacts)) {
        const specifier = `@anikitenko/fdo-sdk/${name}.json`;
        if (!manifest.exports?.[`./${name}.json`]) {contracts[kind] = {status: 'absent'}; continue;}
        // Validation failures intentionally share this boundary with operation failures.
        try {
            const read = suffix => {
                const filename = resolve.resolve(`@anikitenko/fdo-sdk/${name}${suffix}.json`);
                const relative = path.relative(packagePath, filename);
                if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Contract export resolves outside the installed SDK.');
                return {path: relative.split(path.sep).join('/'), content: fs.readFileSync(filename, 'utf8')};
            };
            const file = read(''), data = JSON.parse(file.content);
            if (!valid(data.contractVersion) || !HOST_AUTHORING_CONTRACT_MAJORS[kind]?.includes(major(data.contractVersion))) {
                contracts[kind] = {status: 'unsupported', version: data.contractVersion, message: `FDO supports ${kind} authoring contract major ${HOST_AUTHORING_CONTRACT_MAJORS[kind]?.join(', ')} only.`}; continue;
            }
            if (kind !== 'previews' && data.sdkVersion !== manifest.version) {
                //noinspection ExceptionCaughtLocallyJS
                throw new Error('Contract SDK version differs from the installed package.');
            }
            const validate = validatorFor(read('.schema').content);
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
            files.push(file);
        } catch (error) {contracts[kind] = {status: 'invalid', message: `${specifier}: ${error.message}`};}
    }
    return {sdkVersion: manifest.version, contracts, authoringApi, files};
}

export function installedSdkKnowledgeIdentity(packagePath, distPath) {
    const files = ['package.json', 'dist/fdo-sdk.bundle.js', 'dist/authoring-api.json', 'dist/authoring-api.schema.json', 'dist/@types/types.d.ts',
        'docs/SECRETS_AND_SSH.md', 'docs/FDO_HOST_SECRETS_SSH_HANDOFF.md',
        'docs/FDO_HOST_REMOTE_COMMANDS_HANDOFF.md', 'docs/SSH_TERMINALS.md', 'docs/FDO_HOST_TERMINAL_X11_HANDOFF.md',
        ...Object.values(artifacts).flatMap(name => [`dist/${name}.json`, `dist/${name}.schema.json`])];
    try {
        const packageManifest = JSON.parse(fs.readFileSync(path.join(packagePath, 'package.json'), 'utf8'));
        const resolve = Module.createRequire(path.join(packagePath, 'package.json'));
        for (const name of ['authoring-api', 'authoring-api.schema']) {
            if (!packageManifest.exports?.[`./${name}.json`]) continue;
            const filename = fs.realpathSync(resolve.resolve(`@anikitenko/fdo-sdk/${name}.json`));
            const relative = path.relative(packagePath, filename);
            if (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) files.push(relative);
        }
    } catch (_) { /* A missing or invalid export is represented by the package identity and unavailable artifact. */ }
    return [packagePath, distPath, ...files.map(file => {
        try {const stat = fs.statSync(path.join(packagePath, file)); return `${file}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;}
        catch {return file + ':absent';}
    })].join('|');
}

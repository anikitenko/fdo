import {knowledgeIdentity} from './sdkKnowledgeContract';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {sdkFile, sdkDeclarations, sdkManifest, sdkTargets} from './sdkProvenance';
import {declarationExports} from './sdkDeclarationExports';
import {runtimeNames} from './sdkRuntimeExports';
import {loadTypeScriptRuntime} from './typeScriptRuntime';
import {readInstalledAuthoringApi} from './installedAuthoringContracts';
import {readRegistrationDecoratorContract} from './installedRegistrationDecorators';
export function installedSdkCapabilities(requireSdk, sdk, {methodSignatures = new Map(), packageRoot} = {}) {
    const entry = requireSdk.resolve('@anikitenko/fdo-sdk');
    const root = packageRoot ?? fs.realpathSync(path.dirname(path.dirname(entry)));
    const manifest = sdkManifest(root);
    const ts = requireSdk('typescript/ast');
    const {API, SymbolFlags, nativeBinary, createFileSystem} = loadTypeScriptRuntime(requireSdk);
    const classes = new Map();
    const signatures = methodSignatures;
    const hash = createHash('sha256');
    // Older inventories did not prove final exports or transitive provenance.
    // Keep the existing digest shape and serialized capability interface.
    hash.update('fdo-installed-sdk/v3');
    hash.update(knowledgeIdentity(root));
    const stamp = (name, bytes) => {
        const digest = createHash('sha256').update(bytes).digest('hex');
        hash.update(JSON.stringify([name, digest]));
        return digest;
    };
    const main = sdkFile(root, entry);
    if (main) stamp('main', fs.readFileSync(main));
    else hash.update('backend unavailable');
    hash.update(JSON.stringify(manifest));
    for (const file of ['dom-authoring-contract.json', 'dom-authoring-contract.schema.json', 'ui-components.json', 'ui-components.schema.json', 'ui-previews.json', 'ui-previews.schema.json']) {
        const artifact = sdkFile(root, 'dist/' + file);
        if (artifact) {hash.update(file); hash.update(fs.readFileSync(artifact));}
    }
    const declarationFiles = sdkDeclarations(root);
    const configPath = path.join(root, '__fdo_capabilities_tsconfig.json');
    const config = JSON.stringify({files: declarationFiles, compilerOptions: {noLib: true, types: [], skipLibCheck: true}});
    const sources = declarationFiles.map(file => {
        const bytes = fs.readFileSync(file);
        stamp(path.relative(root, file).split(path.sep).join('/'), bytes);
        return [file, bytes.toString('utf8')];
    });
    const fileSystem = createFileSystem([...sources, [configPath, config]]);
    const compilerApi = new API({cwd:root, tsserverPath:nativeBinary, runExternalCode:false});
    let snapshot;
    try {
        snapshot = compilerApi.createSnapshot({openProjects: [configPath], fileSystem});
        const project = snapshot.getConfiguredProject(configPath);
        if (!project) throw new Error('TypeScript did not create an SDK inventory project');
        const program = project.program;

        for (const [target] of sources) {
            const ast = program.getSourceFile(target);
            ast.forEachChild(node => {
                if (!ts.isClassDeclaration(node) || !node.name) return;
                signatures.set(node.name.text, node.members.filter(member => ts.isMethodDeclaration(member)
                    && !(member.modifiers || []).some(modifier => [ts.SyntaxKind.PrivateKeyword, ts.SyntaxKind.ProtectedKeyword].includes(modifier.kind)))
                    .map(member => member.getText(ast).replace(/\s+/g, ' ')));
                const properties = node.members.filter(member => (ts.isPropertyDeclaration(member) || ts.isGetAccessorDeclaration(member))
                    && member.name && ts.isIdentifier(member.name)
                    && !(member.modifiers || []).some(modifier => [ts.SyntaxKind.PrivateKeyword, ts.SyntaxKind.ProtectedKeyword].includes(modifier.kind)))
                    .map(member => {
                        /** @type {import('typescript/ast').Node | undefined} */
                        const propertyType = member.type;
                        return {name: member.name.text, type: propertyType?.getText(ast) || 'unknown',
                            static: (member.modifiers || []).some(modifier => modifier.kind === ts.SyntaxKind.StaticKeyword)};
                    });
                classes.set(node.name.text, {properties, methods: node.members.filter(member => ts.isMethodDeclaration(member) && member.name && ts.isIdentifier(member.name) && !(member.modifiers || []).some(modifier => [ts.SyntaxKind.PrivateKeyword, ts.SyntaxKind.ProtectedKeyword].includes(modifier.kind))).map(member => member.name.text),
                    bases: (node.heritageClauses || []).flatMap(clause => clause.types.map(type => type.expression.getText(ast)))});
            });
        }
        const declaredMethods = (name, seen = new Set()) => {
            if (seen.has(name)) return [];
            seen.add(name);
            const entry = classes.get(name);
            return entry ? [...entry.methods, ...entry.bases.flatMap(base => declaredMethods(base, seen))] : [];
        };
        const declaredProperties = (name, seen = new Set()) => {
            if (seen.has(name)) return [];
            seen.add(name);
            const entry = classes.get(name);
            return entry ? [...entry.properties, ...entry.bases.flatMap(base => declaredProperties(base, seen))] : [];
        };
        const api = Object.getOwnPropertyNames(sdk).sort().map(name => {
            const value = Object.getOwnPropertyDescriptor(sdk, name)?.value;
            const prototype = typeof value === 'function' ? Object.getOwnPropertyDescriptor(value, 'prototype')?.value : null;
            const methods = prototype ? Object.getOwnPropertyNames(prototype).filter(key => key !== 'constructor'
                && typeof Object.getOwnPropertyDescriptor(prototype, key)?.value === 'function').sort() : [];
            // Describe services from declarations without invoking runtime getters.
            const properties = [...new Map(declaredProperties(name).reverse().map(item => [`${item.static}:${item.name}`, item])).values()]
                .sort((a, b) => a.name.localeCompare(b.name));
            return {name, methods: [...new Set(classes.has(name) ? declaredMethods(name) : methods)].sort(), properties};
        });
        const declaredExports = declarationExports(ts, project, SymbolFlags, declarationFiles);
        const typesEntry = path.join(root, manifest.types || 'dist/@types/index.d.ts');
        const declared = declaredExports(typesEntry);
        const typeExports = [...declared].filter(([, flags]) => flags.type && !flags.runtime)
            .map(([name]) => name).sort();
        const capabilities = {typeExports, schemaVersion: 1, sdkVersion: manifest.version, fingerprint: '', api,
            registrationDecorators:readRegistrationDecoratorContract(requireSdk, Object.getOwnPropertyNames(sdk), root),
            workspace: {paths: 'virtual absolute paths only', writes: 'approved plan or diagnostic repair scope'},
            permissions: 'Determined by the host runtime; this inventory grants none.'};
        // Host-only evidence. Never execute the frontend bundle or append
        // the SDK export inventory to serialized capability prompts.
        const authoring = readInstalledAuthoringApi(requireSdk, root, manifest, file => {
            if (file.status === 'read') stamp(file.path, file.content);
            else hash.update(file.status);
        });
        hash.update(authoring.status);
        if (authoring.status !== 'absent' || manifest.name === '@anikitenko/fdo-sdk') {
            const publishedFile = name => typeof name === 'string' && /^dist\/[\w@./-]+$/.test(name) &&
                name.split('/').every(part => part && !['..', '.', 'node_modules'].includes(part));
            const runtime = (name, format) => {
                const file = sdkFile(root, name);
                if (!file) {
                    hash.update(JSON.stringify([name, format, 'unavailable']));
                    return;
                }
                const bytes = fs.readFileSync(file);
                return runtimeNames(format, bytes, stamp([name, format], bytes));
            };
            const exports = authoring.status === 'supported' && authoring.data.entrypoints;
            const entrypoints = Array.isArray(exports) ? exports.flatMap(item => {
                if (!['@anikitenko/fdo-sdk', '@anikitenko/fdo-sdk/ui'].includes(item?.specifier) ||
                    !publishedFile(item.dtsPath) || !Array.isArray(item.runtimeExportNames) ||
                    !Array.isArray(item.typeOnlyExportNames) ||
                    !publishedFile(item.jsPaths?.import) || !publishedFile(item.jsPaths?.require)) return [];
                const key = item.specifier === '@anikitenko/fdo-sdk' ? '.' : './ui';
                const published = sdkTargets(manifest.exports?.[key]);
                hash.update(JSON.stringify([key, published]));
                const file = path.join(root, item.dtsPath);
                if (item.exportKey !== key || published?.types !== './' + item.dtsPath ||
                    published.import !== './' + item.jsPaths.import || published.require !== './' + item.jsPaths.require ||
                    !declarationFiles.includes(file) ||
                    (key === '.' && main !== path.join(root, item.jsPaths.require))) return [];
                const esm = runtime(item.jsPaths.import, 'import');
                const cjs = runtime(item.jsPaths.require, 'require');
                if (!esm || !cjs) return [];
                // The host loader can retain an older package resolution.
                // A disagreement with the fresh ordered manifest is unsafe.
                if (packageRoot) {
                    try {
                        if (requireSdk.resolve(item.specifier) !== path.join(root, item.jsPaths.require)) return [];
                    } catch { return []; }
                }
                const flags = file === typesEntry ? declared : declaredExports(file);
                return [{specifier: item.specifier,
                    runtimeExportNames: item.runtimeExportNames.filter(name => flags.get(name)?.runtime &&
                        esm.has(name) && cjs.has(name) && (key !== '.' || Object.hasOwn(sdk, name))),
                    typeOnlyExportNames: item.typeOnlyExportNames.filter(name => flags.get(name)?.type)}];
            }) : [];
            hash.update(JSON.stringify(entrypoints));
            Object.defineProperty(capabilities, 'entrypoints', {value: entrypoints});
        }
        capabilities.fingerprint = hash.digest('hex');
        return capabilities;
    } finally {snapshot?.dispose(); compilerApi.close();}
}
export {readSkillFingerprint, stampSkillFingerprint} from './pluginGuideFingerprint';

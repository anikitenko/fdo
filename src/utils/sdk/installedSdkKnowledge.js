import deploymentTools from '../../../contracts/web-export-tools.json';
import {HOST_SERVICES_AUTHORING_GUIDE, NETWORK_CREDENTIALS_AUTHORING_GUIDE, DEPLOYMENT_TOOLS_AUTHORING_GUIDE} from '../plugins/authoring/hostServicesAuthoringGuide';
import {getAllHostNetworkScopePolicies} from '../plugins/security/networkScopeRegistry';
import {app} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import {getHostPluginNodeModulesPath} from '../plugins/runtime/pluginRuntimeBundle';
import {readSdkBytes} from './sdkProvenance';
import {buildFdoSdkKnowledgeIndex} from './fdoSdkKnowledge';
import {installedSdkKnowledgeIdentity, readInstalledAuthoringContracts} from './installedAuthoringContracts';

let fdoSdkKnowledgeCache = {
    sourcePath: "",
    index: null,
};

// The build, validator, declarations and optional guide must agree on the
// installation. A missing subpath never triggers a search for another SDK.
function resolveFdoSdkPackagePath() {
    const modules = app.isPackaged || app.getAppPath ? getHostPluginNodeModulesPath() : path.resolve('node_modules');
    return fs.realpathSync(path.join(modules, '@anikitenko/fdo-sdk'));
}

export function resolveFdoSdkDistPath() {
    return path.join(resolveFdoSdkPackagePath(), 'dist');
}

function references(root, directory, filter) {
    const files = [];
    function visit(relative) {
        const dir = path.resolve(root, directory, relative);
        if (!fs.existsSync(dir) || fs.realpathSync(dir) !== dir) return;
        for (const entry of fs.readdirSync(dir, {withFileTypes:true})) {
            const name = relative + entry.name;
            if (entry.isDirectory() && directory) visit(name + '/');
            if (!entry.isFile() || !filter.test(name) || /(?:^|\/)(?:SDK_KNOWLEDGE\.md|knowledge(?:\.schema)?\.json)$/i.test(name)) continue;
            const bytes = readSdkBytes(root,path.join(directory,name));
            if (bytes) files.push({path:name,content:bytes.toString('utf8')});
        }
    }
    try { visit(''); } catch { return []; }
    return files;
}

// Recover public identities independently of the searchable index. No
// declarations are supplied here, so required contracts cannot pass selection.
export function installedSdkIdentityIndex() {
    const index = [];
    try {
        const {authoringApi} = readInstalledAuthoringContracts(resolveFdoSdkPackagePath());
        if (authoringApi.status === 'supported') index.authoringApi = authoringApi.data;
    } catch { /* Named imports still identify explicit SDK requirements. */ }
    return index;
}

export function getCachedFdoSdkKnowledgeIndex() {
    const packagePath = resolveFdoSdkPackagePath();
    const distPath = path.join(packagePath, 'dist');
    const sourcePath = installedSdkKnowledgeIdentity(packagePath, distPath);
    if (fdoSdkKnowledgeCache.index && fdoSdkKnowledgeCache.sourcePath === sourcePath) {
        return fdoSdkKnowledgeCache.index;
    }

    const docs = /\.(?:ts|tsx|md|txt|json)$/i;
    const installedAuthoring = readInstalledAuthoringContracts(packagePath);
    const files = [
        {path: 'fdo-host/deployment-tools.json', content: JSON.stringify(deploymentTools)},
        {path: 'fdo-host/DEPLOYMENT_TOOLS.md', content: DEPLOYMENT_TOOLS_AUTHORING_GUIDE},
        {path: 'fdo-host/NETWORK_CREDENTIALS.md', content: NETWORK_CREDENTIALS_AUTHORING_GUIDE},
        {path: 'fdo-host/network-scopes.json', content: JSON.stringify(getAllHostNetworkScopePolicies())},
        {path: 'fdo-host/SECRETS_SSH_GIT.md', content: HOST_SERVICES_AUTHORING_GUIDE},
        ...references(packagePath, 'dist/@types', /\.d\.ts$/),
        ...references(packagePath, '', /^(?:README|CHANGELOG|package\.json)/i),
        ...references(packagePath, 'docs', docs),
        ...references(packagePath, 'examples', docs),
        ...references(packagePath, 'dist/docs', docs),
        ...installedAuthoring.files,
    ];
    const index = buildFdoSdkKnowledgeIndex(files);
    if (installedAuthoring.authoringApi.status === 'supported') {
        Object.defineProperty(index, 'authoringApi', {value: installedAuthoring.authoringApi.data});
    }
    // The declarations remain authoritative even when the guide is absent.
    Object.defineProperty(index, 'currentKnowledge', {value: () =>
        resolveFdoSdkPackagePath() === packagePath && installedSdkKnowledgeIdentity(packagePath, distPath) === sourcePath});
    if (installedAuthoring.knowledge.status === 'supported') {
        Object.defineProperty(index, 'knowledge', {value: installedAuthoring.knowledge.data});
    }
    fdoSdkKnowledgeCache = {
        sourcePath,
        index,
    };
    return index;
}

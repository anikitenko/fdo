'use strict';
const esbuild = require('esbuild');
const path = require('node:path');
const os = require('node:os');
const modules = path.resolve('node_modules');
const host = {
    restricted: true,
    temp: os.tmpdir,
    nodeModules: () => modules,
    environment: () => ({}),
    esbuild: () => esbuild,
};

// Bundle the actual workspace runner and native type checker, replacing
// Electron's packaged dependency resolver with the repository installation.
async function load() {
    const build = await esbuild.build({
        stdin: {
            resolveDir: process.cwd(),
            contents:
                "export {runWorkspaceTests} from './src/utils/plugins/runtime/workspaceTests';" +
                "export {typecheckPluginWorkspace} from './src/utils/sdk/pluginWorkspaceTypecheck';",
        },
        platform: 'node',
        format: 'cjs',
        packages: 'external',
        write: false,
        bundle: true,
        metafile: true,
        plugins: [
            {
                name: 'installed-sdk',
                setup(build) {
                    build.onResolve({ filter: /\/pluginRuntimeBundle$/ }, () => ({
                        path: 'resolver',
                        namespace: 'fixture',
                    }));
                    build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
                        contents: "export function getHostPluginNodeModulesPath(){throw Error('Supply SDK root')}",
                    }));
                },
            },
        ],
    });
    const mod = { exports: {} };
    new Function('module', 'require', build.outputFiles[0].text)(mod, require);
    return {
        inputs: Object.keys(build.metafile.inputs).filter(
            (name) => name !== '<stdin>' && !name.startsWith('fixture:'),
        ),
        execute: (files) => mod.exports.runWorkspaceTests(files, { timeoutMs: 10000 }, host),
        check: (files) => mod.exports.typecheckPluginWorkspace(files, modules),
    };
}
module.exports = { load };

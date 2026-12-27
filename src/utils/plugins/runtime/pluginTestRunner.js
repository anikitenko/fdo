import {app} from 'electron';
import os from 'node:os';
import {ensureExecutableEsbuildBinary, getHostPluginNodeModulesPath, loadHostEsbuild} from './pluginRuntimeBundle';
import {runWorkspaceTests} from './workspaceTests';
export {formatNoPluginTestsMessage, isPluginTestFile, collectPluginWorkspaceFiles} from './workspaceTests';

export function runPluginWorkspaceTests(files = {}, options = {}) {
    return runWorkspaceTests(files, options, {
        temp: () => app.getPath('temp') || os.tmpdir(),
        nodeModules: getHostPluginNodeModulesPath,
        restricted:options.restricted === true,
        environment: () => options.restricted ? {} : process.env,
        esbuild(directory) {
            ensureExecutableEsbuildBinary(directory);
            return loadHostEsbuild(directory);
        },
    });
}

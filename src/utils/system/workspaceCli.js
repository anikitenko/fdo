import {exportWorkspaceApplication} from './workspaceExport';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';
import * as sdk from '@anikitenko/fdo-sdk';
import sdkPackage from '@anikitenko/fdo-sdk/package.json';
import appPackage from '../../../package.json';
import {runFdoCli} from './fdoCli';
import {buildWorkspace} from '../plugins/runtime/buildWorkspace';
import {extractMetadata} from '../plugins/runtime/extractMetadata';
import {runWorkspaceTests} from '../plugins/runtime/workspaceTests';
import {compilePluginDirectory, validatePluginDirectory, readCliWorkspaceFiles} from './cliPluginOperations';
import {checkPublishingDirectory} from '../plugins/publishing/publishingDirectory';
import {withCliLock} from './cliLock';

import {registerFeedback} from '../../../services/feedback/cli.mjs';

const args = process.argv.slice(2);
const compiler = {build: files => buildWorkspace(files, sdk, esbuild, {hostModules: false}), extractMetadata};
const testHost = {
    restricted: true,
    temp: () => process.env.FDO_OPERATION_TEMP || os.tmpdir(),
    esbuild: () => esbuild,
    nodeModules: () => path.dirname(path.dirname(path.dirname(require.resolve('@anikitenko/fdo-sdk/package.json')))),
    environment: () => Object.fromEntries(['PATH', 'SystemRoot', 'TMP', 'TEMP', 'TMPDIR'].filter(key => process.env[key]).map(key => [key, process.env[key]])),
};
if (args.includes('--json') && (args.includes('--version') || args.includes('-V')) && args.length === 2) {
    console.log(JSON.stringify({ok: true, command: 'version', data: {cli: appPackage.version, sdk: sdkPackage.version}}));
} else {
    runFdoCli(args, {
        version: appPackage.version, workspaceOnly: true,
        feedback: (program, report) => registerFeedback(program, report, {cli:appPackage.version, sdk:sdkPackage.version}),
        compile: directory => withCliLock(directory, () => compilePluginDirectory(directory, compiler)),
        validate: directory => validatePluginDirectory(directory, compiler),
        test: async (directory, timeoutMs) => runWorkspaceTests(await readCliWorkspaceFiles(directory), {timeoutMs}, testHost),
        exportApplication: (directory, output, port) => exportWorkspaceApplication(directory, output, port, compiler),
        checkPublishing: checkPublishingDirectory,
    }).then(({exitCode}) => {process.exitCode = exitCode;});
}

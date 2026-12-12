import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {startPluginMcp} from './runtime.mts';

const root = new URL('../../', import.meta.url);
const require = createRequire(import.meta.url);
startPluginMcp(process.argv.slice(2), {
    reference: path => readFile(new URL(path, root), 'utf8'),
    versions: {cli: require('../../package.json').version, sdk: require('@anikitenko/fdo-sdk/package.json').version},
    cliArgs: [fileURLToPath(new URL('dist/cli/fdo.cjs', root))]
}).catch(() => {console.error('FDO MCP startup failed. Check the workspace path and installation.'); process.exitCode = 1;});

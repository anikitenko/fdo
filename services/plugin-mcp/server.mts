import {readFile} from 'node:fs/promises';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {z} from 'zod';
import {authorize, inspect, scaffold, validateStarter, verify} from './workspace.mts';

const root = new URL('../../', import.meta.url);
const refs: [string,string | null,string][] = [
    ['sdk_reference', 'get_sdk_reference', 'plugin-development/skills/fdo-plugin-development/references/implementation.md'],
    ['compatibility', 'get_compatibility_info', 'contracts/plugin-host.json'],
    ['capabilities', 'list_capabilities', 'docs/PLUGIN_CAPABILITY_MODEL.md'],
    ['templates', 'list_templates', 'docs/PLUGIN_TEMPLATES.md'],
    ['guidelines', null, 'plugin-development/skills/fdo-plugin-development/SKILL.md'],
    ['cli', null, 'docs/WORKSPACE_CLI.md']
];
const result = (data: Record<string, unknown>) => ({content: [{type: 'text' as const, text: JSON.stringify(data)}], structuredContent: data});
const fail = (code: string) => ({...result({code}), isError: true});
async function main(args: string[]) {
    if (args.length && (args.length !== 2 || args[0] !== '--workspace')) throw Error();
    const workspace = await authorize(args[1]);
    const server = new McpServer({name: 'fdo-plugin-development', version: '1.0.0'});
    for (const [name, tool, path] of refs) {
        const text = await readFile(new URL(path, root), 'utf8');
        const uri = 'fdo://toolkit/v1/' + name;
        const mimeType = path.endsWith('.json') ? 'application/json' : 'text/markdown';
        server.registerResource(name, uri, {mimeType}, async () => ({contents: [{uri, mimeType, text}]}));
        if (tool) server.registerTool('fdo_' + tool, {
            description: 'Read the official FDO ' + name.replaceAll('_', ' '),
            inputSchema: z.strictObject({}), outputSchema: {uri: z.string(), text: z.string()}
        }, async () => result({uri, text}));
    }
    const shutdown = new AbortController();
    let busy = false;
    function operation<T extends z.ZodRawShape>(name: string, description: string, fields: T, outputSchema: z.ZodRawShape, action: (args: z.infer<z.ZodObject<T>>, signal: AbortSignal) => Promise<ReturnType<typeof result>>) {
        const schema = z.strictObject(fields);
        const successSchema = z.strictObject(outputSchema);
        const responseSchema = successSchema.partial().extend({code: z.string().optional()});
        server.registerTool<typeof responseSchema, typeof schema>('fdo_' + name, {description, inputSchema: schema, outputSchema: responseSchema}, async (args, {signal}) => {
            if (!workspace) return fail('WORKSPACE_UNAUTHORIZED');
            if (busy) return fail('WORKSPACE_BUSY');
            busy = true;
            try {
                const response = await action(args, AbortSignal.any([signal, shutdown.signal]));
                if (!('isError' in response)) successSchema.parse(response.structuredContent);
                return response;
            }
            catch { return fail(signal.aborted ? 'CANCELLED' : 'OPERATION_FAILED'); }
            finally { busy = false; }
        });
    }
    operation('inspect_plugin', 'Inspect the authorized package.json for FDO metadata', {}, {hasFdoManifest: z.boolean()}, async () => result(await inspect()));
    operation('verify_plugin', 'Check source.zip against an independently obtained SHA-256', {
        sha256: z.string().regex(/^[a-f0-9]{64}$/)
    }, {sha256: z.string(), verification: z.literal('checksum')}, async ({sha256}, signal) => result(await verify(sha256, signal)));
    operation('scaffold_plugin', 'Generate the official blank starter as files for review', {
        name: z.string().max(48).regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/)
    }, {template: z.literal('blank'), files: z.record(z.string(), z.string())}, async ({name}, signal) => result(await scaffold(name, signal)));
    operation('validate_plugin', 'Validate the four standard starter inputs using the FDO CLI', {},
        {valid: z.literal(true), inputs: z.array(z.string()), scope: z.literal('starter-inputs')},
        async (_, signal) => result(await validateStarter(signal)));
    for (const name of ['build_plugin','test_plugin','package_plugin','export_plugin','request_publish']) {
        operation(name, 'Requires trusted execution outside this headless server', {}, {code: z.literal('APPROVAL_REQUIRED')}, async () => fail('APPROVAL_REQUIRED'));
    }
    for (const name of ['preview_plugin','stop_preview','get_runtime_logs']) {
        operation(name, 'Requires an authenticated FDO runtime session', {}, {code: z.literal('DESKTOP_UNAVAILABLE')}, async () => fail('DESKTOP_UNAVAILABLE'));
    }
    await server.connect(new StdioServerTransport(process.stdin, process.stdout, {maxBufferSize: 65536}));
    server.server.onclose = () => shutdown.abort();
    process.stdin.once('end', () => shutdown.abort());
    process.once('SIGTERM', () => { shutdown.abort(); process.stdin.destroy(); });

}
main(process.argv.slice(2)).catch(() => {console.error('FDO MCP startup failed. Check the trusted checkout and workspace path.'); process.exitCode = 1;});

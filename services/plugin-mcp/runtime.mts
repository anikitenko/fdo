import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {z} from 'zod';
import {authorize, inspect, publishingLimits, scaffold, validatePublishing, validateStarter, verify} from './workspace.mts';

import {withStore,save,overview} from '../feedback/store.mjs';
import {overviewSchema,overviewFilters} from '../feedback/overview.mts';
import {isAbsolute} from 'node:path';
import type {Readable} from 'node:stream';
import refs from './references.json' with {type:'json'};
import {diagnostics} from '../feedback/diagnostics.mts';
import {draftSchema, parseReport, reportSchema, fingerprint,type FeedbackReport} from '../feedback/contract.mts';

const serverVersion = '1.0.0';
const stdioBufferBytes = 64 * 1024;
// A JSON escape can take six bytes per source byte or path code unit.
// Reserve the normal stdio budget for JSON-RPC framing and file separators.
const publishingBufferBytes = stdioBufferBytes
    + 6 * (publishingLimits.sourceBytes + publishingLimits.files * publishingLimits.pathLength);
const result = (data: Record<string, unknown>) => ({content: [{type: 'text' as const, text: JSON.stringify(data)}], structuredContent: data});
const fail = (code: string) => ({...result({code}), isError: true});
export async function startPluginMcp(args: string[], runtime: {
    reference: (path: string) => Promise<string>;
    cliArgs: string[];
    stdin?: Readable;
    versions: {cli: string; sdk: string};
    onClose?: () => void;
}) {
    const persistent=args.length===6 && args[2]==='--feedback-store' && isAbsolute(args[3]) &&
        args[4]==='--feedback-project' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/.test(args[5]);
    if (args.length && (args[0]!=='--workspace' || (args.length!==2 && !persistent))) throw Error();
    const workspace = await authorize(args[1]);
    const server = new McpServer({name: 'fdo-plugin-development', version:serverVersion});
    for (const [name, tool, path] of refs) {
        if (!name || !path) throw Error('Invalid MCP resource catalog');
        const text = await runtime.reference(path);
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
    server.registerTool('fdo_prepare_feedback_issue', {
        description: 'Prepare a public plugin developer observation for human review on GitHub. Sends nothing.',
        inputSchema: z.strictObject({draft: draftSchema}),
        outputSchema: {url: z.string(), title: z.string().optional(), body: z.string().optional(), privateReporting: z.boolean()}
    }, async ({draft}) => {
        const report = parseReport(draft, true);
        if (report.sensitivity === 'private' || ['security','isolation'].includes(report.category)) {
            return result({url:'https://github.com/anikitenko/fdo/blob/main/SECURITY.md', privateReporting:true});
        }
        const fields = {Category:report.category, Component:report.component, Observation:report.description,
            Expected:report.expected, Observed:report.observed, SDK:report.versions?.sdk, Suggestion:report.suggestion};
        const body = Object.entries(fields).filter(([,v]) => v).map(([k,v]) =>
            '## ' + k + '\n\n    ' + v!.replace(/\r\n?|\n/g,'\n    ')).join('\n\n');
        return result({url:'https://github.com/anikitenko/fdo/issues/new?template=developer_feedback.yml', title:report.title,
            body, privateReporting:false});
    });
    const reports = new Map<string,FeedbackReport>();
    const ref = z.strictObject({id:z.uuid(),title:z.string(),category:z.string()});
    const reference = ({id,title,category}:FeedbackReport) => ({id,title,category});
    operation('collect_diagnostics','Return only the selected tool or runtime versions',{scope:z.enum(['versions','runtime'])},
        {origin:z.literal('automatic'),scope:z.string(),data:z.record(z.string(),z.string())},async ({scope},signal)=>{
            signal.throwIfAborted();
            return result(diagnostics(scope,{mcp:serverVersion,...runtime.versions}));
        });
    if(persistent) operation('get_feedback_overview','Read the configured project overview',overviewFilters.shape,overviewSchema.shape,async(filters,signal)=>{
        signal.throwIfAborted();
        return result(overviewSchema.parse(withStore(args[3],db=>overview(db,filters,{project:args[5]}))));
    });
    operation('list_feedback','List reports created on this connection',{}, {findings:z.array(ref)},async()=>result({findings:[...reports.values()].map(reference)}));
    for (const name of ['inspect_feedback','export_feedback']) {
        operation(name,'Return a sanitized artifact from this connection',{id:z.uuid()},{report:reportSchema},async ({id})=>{
            const report=reports.get(id);
            return report?result({report}):fail('REPORT_UNAVAILABLE');
        });
    }
    operation('find_related_feedback','Find matching deterministic signatures on this connection',{id:z.uuid()},{findings:z.array(ref)},async ({id})=>{
        const report=reports.get(id);
        if (!report) return fail('REPORT_UNAVAILABLE');
        const signature=fingerprint(report);
        return result({findings:[...reports.values()].filter(r=>r.id!==id && fingerprint(r)===signature).map(reference)});
    });
    operation('create_feedback', 'Return a sanitized local report artifact for client review', {draft:draftSchema}, {report:reportSchema},
        async ({draft}, signal) => {
            signal.throwIfAborted();
            if (reports.size>=64) return fail('REPORT_LIMIT');
            if(persistent && draft.project && draft.project!==args[5]) return fail('WORKSPACE_UNAUTHORIZED');
            const report=parseReport(persistent?{...draft,project:args[5]}:draft,true);
            if(persistent) withStore(args[3],db=>save(db,report));
            reports.set(report.id,report);
            return result({report});
        });
    operation('validate_feedback', 'Validate a report without opening the local store', {report:reportSchema}, {valid:z.literal(true)},
        async ({report}, signal) => {signal.throwIfAborted(); parseReport(report); return result({valid:true});});
    operation('request_feedback_submission','Requires a separate maintainer review',{}, {code:z.literal('APPROVAL_REQUIRED')},async()=>fail('APPROVAL_REQUIRED'));
    operation('inspect_plugin', 'Inspect the authorized package.json for FDO metadata', {}, {hasFdoManifest: z.boolean()}, async () => result(await inspect()));
    operation('verify_plugin', 'Check source.zip against an independently obtained SHA-256', {
        sha256: z.string().regex(/^[a-f0-9]{64}$/)
    }, {sha256: z.string(), verification: z.literal('checksum')}, async ({sha256}, signal) => result(await verify(sha256, signal, runtime.cliArgs)));
    operation('scaffold_plugin', 'Generate the official blank starter as files for review', {
        name: z.string().max(48).regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/)
    }, {template: z.literal('blank'), files: z.record(z.string(), z.string())}, async ({name}, signal) => result(await scaffold(name, signal, runtime.cliArgs)));
    operation('validate_publishing', 'Check supplied plugin source against local registry rules. Include all source files and package.json, omit secrets. Does not read the checkout, sign or upload.', {
        files: z.record(z.string().max(publishingLimits.pathLength), z.string().max(publishingLimits.fileLength))
            .refine(files => Object.keys(files).length <= publishingLimits.files)
    }, {valid: z.boolean(), errors: z.array(z.string()), notes: z.array(z.string()), scope: z.literal('supplied-source')},
        async ({files}, signal) => result(await validatePublishing(files, signal, runtime.cliArgs)));
    operation('validate_plugin', 'Validate the four standard starter inputs using the FDO CLI', {},
        {valid: z.literal(true), inputs: z.array(z.string()), scope: z.literal('starter-inputs')},
        async (_, signal) => result(await validateStarter(signal, runtime.cliArgs)));
    for (const name of ['build_plugin','test_plugin','package_plugin','export_plugin','request_publish']) {
        operation(name, 'Requires trusted execution outside this headless server', {}, {code: z.literal('APPROVAL_REQUIRED')}, async () => fail('APPROVAL_REQUIRED'));
    }
    for (const name of ['preview_plugin','stop_preview','get_runtime_logs']) {
        operation(name, 'Requires an authenticated FDO runtime session', {}, {code: z.literal('DESKTOP_UNAVAILABLE')}, async () => fail('DESKTOP_UNAVAILABLE'));
    }
    const stdin = runtime.stdin ?? process.stdin;
    const close = () => {
        if (shutdown.signal.aborted) return;
        shutdown.abort();
        runtime.onClose?.();
    };
    server.server.onclose = close;
    stdin.once('end', close);
    stdin.once('error', close);
    process.once('SIGTERM', () => { close(); stdin.destroy(); });
    const maxBufferSize = workspace ? publishingBufferBytes : stdioBufferBytes;
    await server.connect(new StdioServerTransport(stdin, process.stdout, {maxBufferSize}));
}

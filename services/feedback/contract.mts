import { z } from 'zod';
import { createHash, randomUUID } from 'node:crypto';

export const categories = [
    'sdk-bug',
    'sdk-capability',
    'sdk-usability',
    'sdk-performance',
    'core-defect',
    'runtime-defect',
    'isolation',
    'capability-model',
    'security',
    'cli-defect',
    'cli-automation',
    'mcp-defect',
    'mcp-integration',
    'documentation-gap',
    'documentation-error',
    'template',
    'scaffolding',
    'packaging',
    'artifact-verification',
    'ide-interoperability',
    'git-workspace',
    'tooling-usability',
    'compatibility',
    'repeated-workaround',
    'feature',
    'other',
] as const;
const prose = z.string().min(1).max(2048).regex(/\S/);
const token = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.@/+:-]{0,95}$/);
const refs = z.array(token).max(8);
export const draftSchema = z.strictObject({
    source: z.enum(['human', 'agent', 'ci', 'diagnostic']),
    sourceId: token.optional(),
    project: token.optional(),
    category: z.enum(categories),
    component: token,
    title: prose.max(160),
    description: prose,
    severity: z.enum(['unknown', 'low', 'medium', 'high', 'critical']).default('unknown'),
    repository: z
        .strictObject({ identifier: token, authorized: z.literal(true), revision: token.optional() })
        .optional(),
    runtime: z
        .strictObject({ platform: token.optional(), arch: token.optional(), node: token.optional() })
        .optional(),
    reproductionConfidence: z.enum(['unknown', 'unavailable', 'intermittent', 'repeatable']).optional(),
    sensitivity: z.enum(['unspecified', 'private']).optional(),
    affectedComponents: refs.optional(),
    versions: z
        .strictObject({
            sdk: token.optional(),
            fdo: token.optional(),
            cli: token.optional(),
            mcp: token.optional(),
        })
        .optional(),
    expected: prose.optional(),
    observed: prose.optional(),
    impact: prose.optional(),
    evidence: z
        .strictObject({
            origin: z.enum(['user', 'agent', 'automatic']),
            basis: z.enum(['unknown', 'unavailable', 'inferred', 'observed', 'verified']),
            reproduction: prose.optional(),
            errorCode: token.optional(),
            symbol: token.optional(),
            message: prose.optional(),
            stack: prose.optional(),
            tests: refs.optional(),
            documentation: refs.optional(),
            fixture: token.optional(),
            artifacts: refs.optional(),
            attachments: z.array(z.strictObject({
                reference: token,
                sha256: z.string().regex(/^[0-9a-f]{64}$/),
                bytes: z.number().int().min(0).max(32768),
                inspected: z.literal(true),
            })).max(4).optional(),
        })
        .optional(),
    workaround: prose.optional(),
    limitations: prose.optional(),
    suggestion: prose.optional(),
    regressionTest: prose.optional(),
    affectsOtherProjects: z.boolean().optional(),
});
export const reportSchema = draftSchema.extend({
    schemaVersion: z.literal(1),
    id: z.uuid(),
    createdAt: z.iso.datetime(),
});
export type FeedbackReport = z.infer<typeof reportSchema>;
export const jsonSchema = z.toJSONSchema(reportSchema, { io: 'input' });
export const maxBytes = 32768;

function sanitize(s: string): string {
    return s
        .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/gi, 'REDACTED')
        .replace(/\b(?:gh[pousr]_[\w]+|github_pat_[\w]+|AKIA[A-Z0-9]{16}|sk-[\w-]{16,})\b/g, 'REDACTED')
        .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, '$1REDACTED@')
        .replace(/("(?:password|token|secret|api[_-]?key|authorization)"\s*:\s*")[^"]*"/gi, '$1REDACTED"')
        .replace(/(Authorization:\s*Basic\s+)[\w+/=]+/gi, '$1REDACTED')
        .replace(/(Bearer\s+|(?:password|token|api[_-]?key|secret)\s*[=:]\s*)[^\s"',}]+/gi, '$1REDACTED')
        .replace(/(?:\/(?:Users|home)\/|[A-Za-z]:\\Users\\)[^/\\\s]+/gi, 'HOME')
        .replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '');
}
export function parseReport(input: unknown, draft = false): FeedbackReport {
    if (Buffer.byteLength(JSON.stringify(input) ?? '') > maxBytes) throw Error('Report exceeds 32 KiB');
    let candidate = input;
    if (draft) {
        const result = draftSchema.safeParse(input);
        if (!result.success)
            throw Error('Invalid feedback draft field: ' + result.error.issues[0].path.join('.'));
        candidate = {
            ...result.data,
            schemaVersion: 1,
            id: randomUUID(),
            createdAt: new Date().toISOString(),
        };
    }
    const parsed = reportSchema.safeParse(candidate);
    if (!parsed.success) throw Error('Invalid feedback field: ' + parsed.error.issues[0].path.join('.'));
    const clean = JSON.parse(
        JSON.stringify(parsed.data, (_, v) => (typeof v === 'string' ? sanitize(v) : v)),
    );
    if (Buffer.byteLength(JSON.stringify(clean)) > maxBytes) throw Error('Report exceeds 32 KiB');
    return reportSchema.parse(clean);
}
export function fingerprint(r: FeedbackReport): string {
    const e = r.evidence;
    const norm = (v?: string) => v?.trim().toLowerCase() ?? '';
    const signature =
        e?.errorCode && (e.symbol || e.fixture)
            ? [norm(e.errorCode), norm(e.symbol), norm(e.fixture)]
            : [r.id];
    return createHash('sha256')
        .update(JSON.stringify([1, r.category, norm(r.component), r.versions ?? {}, signature]))
        .digest('hex');
}

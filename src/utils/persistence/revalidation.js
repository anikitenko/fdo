import {z} from 'zod';
import {verifiedProof} from '../ai/gateway/verifiedLessons';
import {revisionOf} from '../ai/gateway/repairHistory';
import {independentSchema} from '../ai/gateway/independentVerification';

const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const revalidationTicket = z.strictObject({
    version: z.literal(1),
    id: z.uuid(),
    revision: z.int().positive(),
    token: z.uuid(),
    capture: z.uuid(),
    request: z.uuid(),
    expires: z.int().positive(),
    source: digest,
    evidence: digest,
    permission: digest,
    verification: digest,
    environment: digest,
});

// A pure transition for a host-owned release control, never an IPC command.
// The host must resolve the release link and fresh authority independently.
// Compare both executions against the original *without* the workaround.
export function releaseAssessment({ticket, current, original, report, now, released}) {
    if (
        !revalidationTicket.safeParse(ticket).success ||
        !revalidationTicket.safeParse(current).success ||
        !Number.isSafeInteger(now) ||
        now < 0 ||
        now >= ticket.expires ||
        Object.keys(ticket).some((key) => ticket[key] !== current[key])
    )
        return 'discarded';
    if (
        released !== true ||
        !verifiedProof.safeParse(original).success ||
        !original.generation ||
        revisionOf(original) !== ticket.evidence ||
        original.before !== ticket.source ||
        original.contract !== ticket.verification ||
        original.after === original.before ||
        !(original.repaired > 0 && original.repaired <= original.criteria) ||
        !independentSchema.safeParse(report).success ||
        report.reason !== 'measured' ||
        report.environment !== ticket.environment ||
        report.revision !== ticket.verification ||
        report.baseline !== ticket.source ||
        report.staged !== ticket.source ||
        report.criteria.length !== original.criteria ||
        new Set(report.criteria.map((c) => c.name)).size !== original.criteria ||
        !report.criteria.every((c) => c.count > 0)
    )
        return 'unresolved';
    if (report.status === 'passed' && report.criteria.every((c) => c.baseline === 'passed' && c.status === 'passed'))
        return 'retired';
    return 'unresolved';
}

// This record is attached to the original encrypted case. It never replaces
// a verification receipt, increments an occurrence, or renews retention.
const artifact = z.strictObject({version:z.string().max(80),digest});
const measurement = z.strictObject({
    request:z.uuid(), at:z.int().positive(), ticket:digest, installation:digest,
    artifact, report:independentSchema,
});
export const releaseRecord = z.strictObject({
    version:z.literal(1), status:z.enum(['linked','unresolved','retired']),
    binding:digest, family:digest, variant:digest, lesson:z.uuid(), revision:z.int().positive(),
    source:digest, workaround:digest, oracle:digest, fix:digest, capture:z.uuid(),
    publication:z.uuid(), reportId:z.uuid(), review:digest,
    repository:z.string().max(160), issue:z.int().positive(), maintainer:z.string().max(96),
    synthetic:z.boolean(), targetVersion:z.string().max(80), targetDigest:digest,
    affected:measurement, latest:measurement.optional(),
    unresolved:z.enum(['incomplete','failed','timeout']).optional(),
});

// Only the host runner may supply report. Compare the full ordered oracle
// including negative controls, and the actual artifact-specific environment.
// The simulation above is deliberately not on the authorization path.
export function measuredControl(report, expected) {
    const {source,workaround,oracle,criteria,runner,environment,affected} = expected;
    return independentSchema.safeParse(report).success && report.reason === 'measured' &&
        report.status === 'passed' && report.source === runner && report.environment === environment &&
        report.revision === oracle && report.baseline === source &&
        report.staged === (affected ? workaround : source) && source !== workaround &&
        report.timeoutMs > 0 && report.timeoutMs <= 3000 && criteria.length > 0 &&
        report.criteria.length === criteria.length && criteria.every(({name,kind,count},i) => {
            const c = report.criteria[i];
            return name === c.name && kind === c.kind && count === c.count && count > 0 &&
                c.status === 'passed' && c.baseline === (affected && i === 0 ? 'failed' : 'passed');
        });
}

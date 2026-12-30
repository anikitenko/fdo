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

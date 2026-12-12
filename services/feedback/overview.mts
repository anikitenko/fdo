import { z } from 'zod';

const identifier = z
    .string()
    .min(1)
    .max(96)
    .regex(/^[\w.@/+:-]+$/);
const count = z.number().int().min(0).max(1000);
const selection = z.union([identifier, z.array(identifier).min(1).max(8)]);
export const overviewFilters = z.strictObject({
    category: selection.optional(),
    component: selection.optional(),
    sdk: selection.optional(),
    status: selection.optional(),
    severity: selection.optional(),
    verification: selection.optional(),
    dates: z.array(z.iso.date()).min(1).max(8).optional(),
    since: z.iso.date().optional(),
    until: z.iso.date().optional(),
});
export const overviewSchema = z.strictObject({
    version: z.literal(1),
    total: count,
    unique: count,
    confirmed: count,
    verified: count,
    eligible: count,
    components: z.array(z.strictObject({ name: identifier, count })).max(12),
    candidates: z
        .array(
            z.strictObject({
                group: z
                    .string()
                    .regex(/^[0-9a-f]{64}$/)
                    .optional(),
                title: z.string().min(1).max(160),
                component: identifier,
                projects: count.nullable(),
                reports: count,
                status: identifier,
            }),
        )
        .max(12),
    createdAt: z.iso.datetime().optional(),
});
export type FeedbackOverview = z.infer<typeof overviewSchema>;
export type FeedbackFilters = z.infer<typeof overviewFilters>;

const title = z.string().min(1).max(160);
const text = z.string().max(2048);
const findingRow = z.strictObject({
    id: z.uuid(),
    title,
    category: identifier,
    component: identifier,
    status: identifier,
    verification: identifier,
    sdk: identifier.nullable(),
});
export const findingPageSchema = z.strictObject({
    offset: count,
    total: count,
    findings: z.array(findingRow).max(20),
});
export const findingDetailSchema = findingRow.extend({
    description: text,
    expected: text.nullable(),
    observed: text.nullable(),
    workaround: text.nullable(),
    suggestion: text.nullable(),
    occurrences: count,
    first: z.iso.datetime(),
    last: z.iso.datetime(),
});
export type FindingPage = z.infer<typeof findingPageSchema>;
export type FindingDetail = z.infer<typeof findingDetailSchema>;

export const filterOptionsSchema = z.strictObject({
    component: z.array(identifier).max(48),
    sdk: z.array(identifier).max(48),
    dates: z.array(z.iso.date()).max(48),
});

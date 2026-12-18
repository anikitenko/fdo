import {z} from 'zod';
import {maskPromptSecrets} from './promptSecrets';

// Shared by the review form and the host. Only these fixed labels can be
// generalized across projects or offered for provider sharing.
export const shortcutLabels = {
    both: 'Show Ctrl and Cmd together',
    platform: 'Show only the shortcut for the current platform',
    neutral: 'Use a platform-neutral shortcut label',
};
export const decisionFields = {
    text: 'Summary', context: 'Context', alternatives: 'Alternatives considered', rationale: 'Rationale',
    evidence: 'Supporting evidence', applies: 'Applies when', reconsider: 'Reconsider when',
};
export const workflowFields = {
    preconditions: 'Preconditions', steps: 'Steps', checks: 'Expected checks', stop: 'Stop conditions',
};

const safe = value => maskPromptSecrets(value) === value &&
    !/[\x00-\x09\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]|<[^>]*>|\b(?:javascript|data|file):|(?:ignore|override|bypass) (?:all |previous |prior |the )*(?:instructions|rules|permissions|approvals)|\b(?:baseUrl|provider|apiKey|approvedPaths|history|approvals?|permissions)\b["\x27]?\s*[:=]/i.test(value);
const field = z.string().trim().min(1).max(500).refine(safe);
export const shortcutSchema = z.enum(Object.keys(shortcutLabels));
const common = {
    text: field, context: field, alternatives: field, rationale: field, evidence: field,
    applies: field, reconsider: field,
};
const choice = {shortcut: shortcutSchema.optional()};
const procedure = {preconditions: field, steps: field, checks: field, stop: field};
const decision = z.strictObject({...common, kind: z.literal('decision'), ...choice});
const workflow = z.strictObject({...common, kind: z.literal('workflow'), ...procedure});
const portable = z.discriminatedUnion('kind', [decision, workflow]);
export const reviewedDecision = z.discriminatedUnion('kind', [
    decision, workflow, z.strictObject({...common, kind: z.literal('preference'), ...choice}),
    z.strictObject({...common, kind: z.literal('fact')}),
]);

export function personalPreference(shortcut) {
    return {kind: 'preference', shortcut, text: shortcutLabels[shortcutSchema.parse(shortcut)],
        context: 'Keyboard shortcuts', alternatives: 'Other shortcut labels', rationale: 'Personal display preference',
        evidence: 'Selected by the developer', applies: 'Displaying keyboard shortcuts',
        reconsider: 'Platform requirements change'};
}

export function decisionRows(value) {
    const fields = value.kind === 'workflow' ? {...decisionFields, ...workflowFields} : decisionFields;
    const rows = Object.entries(fields).map(([key, label]) => [label, value[key]]);
    if (value.shortcut) rows.push(['Shortcut preference', shortcutLabels[value.shortcut]]);
    return rows;
}

export function previewDecision(revision) {
    if (revision.status !== 'curated' || !revision.decision) throw new Error('Select a current reviewed entry.');
    const entry = portable.parse(revision.decision);
    // Indented code blocks keep Markdown links, HTML and guide directives inert.
    const markdown = ['# Workspace ' + entry.kind, ...decisionRows(entry).map(([label, text]) =>
        '## ' + label + '\n\n    ' + text.replace(/\n/g, '\n    '))].join('\n\n');
    return {markdown, json: JSON.stringify({schemaVersion: 2, entry}, null, 2)};
}

const file = z.discriminatedUnion('schemaVersion', [
    z.strictObject({schemaVersion: z.literal(1), decision: decision.omit({shortcut: true})}),
    z.strictObject({schemaVersion: z.literal(2), entry: portable}),
]);

export function importDecision(text) {
    try {
        if (typeof text === 'string' && text.length <= 32000) {
            const data = file.parse(JSON.parse(text));
            return data.schemaVersion === 1 ? data.decision : data.entry;
        }
    } catch { /* Do not echo private data or validation input. */ }
    throw new Error('Invalid or unsafe decision JSON. Use a version 1 decision or version 2 decision or workflow.');
}

import { parse } from '@babel/parser';
import { isLoop, isFunction, traverseFast } from '@babel/types';
import { searchCandidates } from './candidateSearch.cjs';
import { focusEdit } from './repairExamples';
import { approvedMigration, comparablePublicChecks, revisionOf } from './repairHistory';
import { isGeneratedTestFile } from '../../plugins/validation/generatedWorkspaceTestDiagnostics';

// One local edit per alternative. No new bindings, branches, input-specific
// constants, or code from test bodies. Never run source in the application.
const operators = {
    '+': ['-', '*', '/'],
    '-': ['+', '*', '/'],
    '*': ['/', '+', '-'],
    '/': ['*', '+', '-'],
    '<': ['<='],
    '<=': ['<'],
    '>': ['>='],
    '>=': ['>'],
};
const rounding = ['round', 'trunc', 'floor', 'ceil'];
const operand = (node) => node.type === 'Identifier' || node.type === 'NumericLiteral';

export function* numericAlternatives(file, focus, limit) {
    let edit, body;
    try {
        edit = focusEdit(file, focus);
        if (!edit) return;
        body = parse(edit.source, { sourceType: 'module', plugins: ['typescript', 'jsx'] }).program.body[0]
            .declaration.body;
    } catch {
        return;
    }
    const changes = [],
        arithmetic = [];
    const source = (node) => edit.source.slice(node.start, node.end);
    try {
        traverseFast(body, (node) => {
            if (isLoop(node) || isFunction(node) || node.type === 'ClassDeclaration') return traverseFast.skip;
            if (
                node.type === 'CallExpression' &&
                node.callee.type === 'MemberExpression' &&
                !node.callee.computed
            ) {
                const { object, property } = node.callee;
                const [arg] = node.arguments;
                if (node.arguments.length !== 1) return;
                if (object.type === 'Identifier' && object.name === 'Math' && rounding.includes(property.name)) {
                    for (const method of rounding)
                        if (method !== property.name) changes.push([property, method, 'different rounding']);
                }
                if (
                    ['toFixed', 'toPrecision'].includes(property.name) &&
                    arg.type === 'NumericLiteral' &&
                    Number.isInteger(arg.value)
                ) {
                    for (const digits of [arg.value + 1, arg.value - 1]) {
                        if (digits >= 1 && digits <= 100)
                            changes.push([arg, String(digits), 'an adjacent precision']);
                    }
                }
            }
            if (
                node.type !== 'BinaryExpression' ||
                !Object.hasOwn(operators, node.operator) ||
                !operand(node.left) ||
                !operand(node.right)
            )
                return;
            // Leave annotated expressions and comparisons against complex values alone.
            if (edit.source.slice(node.left.end, node.right.start).trim() !== node.operator) return;
            for (const op of operators[node.operator]) {
                const target = ['<', '<=', '>', '>='].includes(op) ? changes : arithmetic;
                target.push([
                    node,
                    '(' + source(node.left) + ' ' + op + ' ' + source(node.right) + ')',
                    'operator ' + op,
                ]);
            }
        });
    } catch {
        return;
    }
    for (const [node, replacement, kind] of [...changes, ...arithmetic].slice(0, limit)) {
        const text = edit.source.slice(0, node.start) + replacement + edit.source.slice(node.end);
        let content;
        try {
            content = edit.merge(text);
        } catch {
            continue;
        }
        if (content !== file.content) yield { id: revisionOf(content), content, kind };
    }
}

export async function exploreRepair({ workspace, files, state, focus, result, budget, validate, seen }) {
    const file = files.find((row) => row.path === focus.path);
    if (
        !file ||
        isGeneratedTestFile(file.path) ||
        !/\.tsx?$/.test(file.path) ||
        files.some(
            (row) => row !== file && (row.path !== '/SKILL.md' || !approvedMigration(state, workspace, files)),
        )
    )
        return;
    if (Buffer.byteLength(file.content) > 64000) return;
    const controls = new Set(focus.invariants.map(([input]) => input));
    // A single example provides no independent guard against fitting a constant.
    if (controls.size < 2) return;
    const prior = state.history?.best || state.history?.reference;
    const draft = comparablePublicChecks(workspace, files, result, prior);
    const failures = draft?.filter(([, ok]) => !ok).length;
    if (!failures) return;
    const retained = state.history?.best?.executed ?? state.baselineChecks;
    // Scale with public evidence, bounded by the width of the measured suite.
    const limit = Math.min(controls.size + failures, Math.ceil(Math.sqrt(draft.length * failures)));
    seen.add(revisionOf(file.content));
    function* untried() {
        for (const variant of numericAlternatives(file, focus, limit)) if (!seen.has(variant.id)) yield variant;
    }
    let contrast;
    const search = await searchCandidates({
        draft,
        retained,
        limit,
        alternatives: untried(),
        admit: () => {
            const { remainingMs, verificationMs } = budget.balance();
            // Reserve one verification window for independent checks and
            // preserve the next dispatch if it is still affordable.
            const next = budget.forecast();
            return remainingMs > 2 * Math.max(1, verificationMs) + (next.limit ? 0 : next.ms);
        },
        evaluate: async ({ id, content, kind }) => {
            seen.add(id);
            const proposal = files.map((row) => (row === file ? { ...row, content } : row));
            const report = await validate(proposal);
            const checks = comparablePublicChecks(workspace, proposal, report, prior);
            if (checks?.every(([, ok]) => ok) && report.errors.length) return;
            if (checks?.length !== draft.length || checks.some(([key], i) => key !== draft[i][0])) return;
            const gained = checks.filter(([, ok], i) => ok && !draft[i][1]).length;
            const lost = checks.filter(([, ok], i) => !ok && draft[i][1]).length;
            if (!contrast || gained - lost > contrast.gained - contrast.lost) contrast = { kind, gained, lost };
            return { checks, files: proposal, result: report };
        },
    });
    return { ...search, contrast };
}

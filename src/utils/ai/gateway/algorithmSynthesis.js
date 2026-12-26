import { parse } from '@babel/parser';
import { getOuterBindingIdentifiers } from '@babel/types';
import { focusEdit } from './repairExamples';
import { revisionOf } from './repairHistory';

const program = (text) => parse(text, { sourceType: 'module', plugins: ['typescript', 'jsx'] }).program;
const globals = ['Number', 'Math', 'BigInt'];
const operations = new Map([
    ['+', 'plus'],
    ['-', 'minus'],
    ['*', 'times'],
]);

// Compile only a closed, pure expression from the original workspace. No
// provider body, example literal or diagnostic is interpolated into a program.
function numericSignature(declaration) {
    const { params } = declaration;
    if (
        declaration.async ||
        declaration.generator ||
        declaration.typeParameters ||
        (declaration.returnType && declaration.returnType.typeAnnotation.type !== 'TSNumberKeyword') ||
        !params.length ||
        params.some(
            (p) =>
                p.optional ||
                p.type !== 'Identifier' ||
                p.typeAnnotation?.typeAnnotation.type !== 'TSNumberKeyword' ||
                !/^[a-zA-Z_$][\w$]*$/.test(p.name) ||
                globals.includes(p.name),
        )
    )
        return;
    return true;
}

function arithmeticPlan(declaration) {
    const { params, body } = declaration;
    if (
        !numericSignature(declaration) ||
        body.directives.length ||
        body.body.length !== 1 ||
        body.body[0].type !== 'ReturnStatement'
    )
        return;
    const names = params.map((p) => p.name);
    const used = new Set(),
        terms = [];
    // Limit the output and the largest possible intermediate exponent by
    // bounding the number of operands, including repeated parameters.
    let leaves = 0;
    function compile(node, negative = false) {
        if (node?.type === 'Identifier' && names.includes(node.name)) {
            if (++leaves > Math.min(16, 2 * names.length)) return;
            terms.push((negative ? '-' : '') + node.name);
            return { native: node.name, exact: 'decimal(' + node.name + ')' };
        }
        if (node?.type !== 'BinaryExpression' || !operations.has(node.operator)) return;
        const left = compile(node.left, negative);
        const right = left && compile(node.right, node.operator === '-' ? !negative : negative);
        if (!right) return;
        used.add(node.operator);
        return {
            native: '(' + left.native + ' ' + node.operator + ' ' + right.native + ')',
            exact: operations.get(node.operator) + '(' + left.exact + ', ' + right.exact + ')',
        };
    }
    const expression = compile(body.body[0].argument);
    if (!expression || !used.size) return;
    return { expression, used, names, terms };
}

// Each template is selected by a replayed public discrepancy. The complete
// workspace validator, not the discrepancy, determines whether it helps.
function signals(focus, plan) {
    let precision = false,
        cancellation = false;
    for (const item of focus.examples || []) {
        if (
            !item.verified ||
            !item.input ||
            item.input.length > 384 ||
            item.actual == null ||
            item.expected == null
        )
            continue;
        const values = JSON.parse(item.input);
        if (!Array.isArray(values) || values.length !== plan.names.length || !values.every(Number.isFinite))
            continue;
        const a = Number(item.actual),
            b = Number(item.expected);
        if (!Number.isFinite(a) || !Number.isFinite(b) || a === b) continue;
        const delta = Math.abs(a - b);
        const scale = Math.max(Math.abs(a), Math.abs(b));
        if (values.some((x) => !Number.isInteger(x)) && delta <= Number.EPSILON * scale * plan.terms.length)
            precision = true;
        if (
            !plan.used.has('*') &&
            plan.terms.length > 2 &&
            delta <= Math.max(...values.map(Math.abs)) * Number.EPSILON * plan.terms.length
        )
            cancellation = true;
    }
    return { precision, cancellation };
}

function decimalBody({ expression, used, names }) {
    const lines = [
        'const nativeValue = ' + expression.native + ';',
        'if (!Number.isFinite(nativeValue) || [' +
            names.join(', ') +
            '].some(value => Math.abs(value) > Number.MAX_SAFE_INTEGER)) return nativeValue;',
        'type Decimal = { units: bigint; power: number };',
        'function decimal(value: number): Decimal {',
        '    const text = value.toExponential();',
        '    const split = text.indexOf("e");',
        '    const digits = text.slice(0, split);',
        '    const dot = digits.indexOf(".");',
        '    const places = dot < 0 ? 0 : digits.length - dot - 1;',
        '    return { units: BigInt(digits.replace(".", "")), power: Number(text.slice(split + 1)) - places };',
        '}',
    ];
    for (const op of used) {
        lines.push('function ' + operations.get(op) + '(left: Decimal, right: Decimal): Decimal {');
        if (op === '*')
            lines.push('    return { units: left.units * right.units, power: left.power + right.power };');
        else
            lines.push(
                '    const power = Math.min(left.power, right.power);',
                '    const a = left.units * 10n ** BigInt(left.power - power);',
                '    const b = right.units * 10n ** BigInt(right.power - power);',
                '    return { units: a ' + op + ' b, power };',
            );
        lines.push('}');
    }
    lines.push(
        'const result = ' + expression.exact + ';',
        'if (result.units === 0n && nativeValue === 0) return nativeValue;',
        'return Number(result.units.toString() + "e" + result.power);',
    );
    return lines;
}

function compensatedBody({ expression, terms }) {
    return [
        'const nativeValue = ' + expression.native + ';',
        'if (!Number.isFinite(nativeValue)) return nativeValue;',
        'let sum = 0;',
        'let correction = 0;',
        'for (const value of [' + terms.join(', ') + ']) {',
        '    const next = sum + value;',
        '    if (!Number.isFinite(next)) return nativeValue;',
        '    correction += Math.abs(sum) >= Math.abs(value) ? (sum - next) + value : (value - next) + sum;',
        '    sum = next;',
        '}',
        'const result = sum + correction;',
        'return result === 0 && nativeValue === 0 ? nativeValue : result;',
    ];
}

export function* synthesizeAlgorithms(original, file, focus) {
    if (!original || !focus.verified || focus.controlsOnly || Buffer.byteLength(original.content) > 64000) return;
    try {
        const base = focusEdit(original, focus),
            target = focusEdit(file, focus);
        if (!base || !target || base.identity !== target.identity) return;
        const declaration = program(base.source).body[0].declaration;
        const plan = arithmeticPlan(declaration);
        if (!plan || !numericSignature(program(target.source).body[0].declaration)) return;
        const bindings = getOuterBindingIdentifiers(program(file.content).body);
        if (globals.some((name) => Object.hasOwn(bindings, name))) return;
        const { precision, cancellation } = signals(focus, plan);
        const header = base.source.slice(0, declaration.body.start);
        for (const [kind, lines] of [
            ['compensated summation', cancellation && compensatedBody(plan)],
            ['decimal coefficients', precision && decimalBody(plan)],
        ]) {
            if (!lines) continue;
            const text = header + '{\n    ' + lines.join('\n    ') + '\n}';
            const generated = program(text).body[0].declaration;
            const locals = getOuterBindingIdentifiers(generated.body.body);
            if (plan.names.some((name) => Object.hasOwn(locals, name))) continue;
            const content = target.merge(text);
            if (content !== file.content && Buffer.byteLength(content) <= 64000)
                yield { id: revisionOf(content), content, kind, synthesized: true };
        }
    } catch {
        /* Ambiguous syntax or an unsupported signature leaves ordinary recovery available. */
    }
}

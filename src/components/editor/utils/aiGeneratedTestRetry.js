import {parse} from '@babel/parser';
import {traverseFast} from '@babel/types';
import {isGeneratedTestFile} from '../../../utils/plugins/validation/generatedWorkspaceTestDiagnostics';

// Only an unapplied scaffold's own new tests are eligible. An implementation
// owner, retained test or unknown result must stay on the normal review path.
export function generatedTestRetryPaths(recovery, results) {
    if (!recovery?.needsDiagnosis || recovery.runnerUnavailable || recovery.reviewTestSetup
        || recovery.paths.length || !recovery.files.some(file => file.path === '/SKILL.md')
        || !results?.length || results.some(item => !item.file || !item.name || item.skipped || item.todo
            || typeof item.passed !== 'boolean')) return [];
    const failed = new Set(results.filter(item => !item.passed).map(item => item.file));
    if (!failed.size || failed.size !== recovery.diagnostics.length) return [];
    const owners = recovery.diagnostics.map(message => /^(\/[^:\n]+): Generated tests failed\b/.exec(message)?.[1]);
    if ([...failed].some(path => !owners.includes(path) || !isGeneratedTestFile(path)
        || recovery.fileOrigins[path] !== 'New in proposal'
        || (recovery.repairScope && !recovery.repairScope.includes(path)))) return [];
    return [...failed];
}

// Permit a fixture or selector correction, never dropping an assertion or
// rewriting an expected value to match the observed failure.
function expectations(source) {
    const ast = parse(source, {sourceType: 'module', plugins: ['typescript', 'jsx']});
    const imports = new Map();
    for (const statement of ast.program.body) {
        if (statement.type !== 'ImportDeclaration' || statement.source.value !== 'node:assert/strict') continue;
        for (const specifier of statement.specifiers) imports.set(specifier.local.name, specifier.imported?.name || 'assert');
    }
    const checks = [];
    traverseFast(ast, node => {
        if (node.type !== 'CallExpression') return;
        const fn = node.callee;
        const method = fn.type === 'Identifier' ? imports.get(fn.name)
            : fn.type === 'MemberExpression' && !fn.computed && imports.has(fn.object.name) && fn.property.name;
        if (!method) return;
        const [actual, ...expected] = node.arguments;
        // Only the element supplying text may change inside a match assertion.
        // Preserve other measured expressions, including calls and predicates.
        const value = actual?.type === 'LogicalExpression' && actual.operator === '??'
            && actual.right.type === 'StringLiteral' && actual.right.value === '' ? actual.left : actual;
        const selector = method === 'match' && expected[0]?.type === 'RegExpLiteral'
            && (value?.type === 'MemberExpression' || value?.type === 'OptionalMemberExpression')
            && !value.computed && value.property.name === 'textContent';
        // The optional message on assert(value, message) and ok(value, message)
        // is diagnostic text. Only the first argument determines the outcome.
        const args = method === 'ok' || method === 'assert' ? node.arguments.slice(0, 1)
            : selector ? expected : node.arguments;
        checks.push([method, selector, ...args.map(arg => source.slice(arg.start, arg.end))]);
    });
    return checks;
}

export function assertGeneratedTestExpectations(before, after) {
    const checks = expectations(before);
    if (!checks.length || JSON.stringify(checks) !== JSON.stringify(expectations(after))) {
        throw new Error('Generated test repair changed assertions or expected values. Review the saved failure. No files were applied.');
    }
}

// A repair explicitly extended to a test may fix its fixture, but must
// retain the original named cases and measured assertions.
export function assertApprovedFixtureRepair(before, after) {
    if (before === after) return;
    function names(source) {
        const ast = parse(source, {sourceType:'module', plugins:['typescript','jsx']});
        const bindings = new Set();
        for (const node of ast.program.body) {
            if (node.type !== 'ImportDeclaration' || node.source.value !== 'node:test') continue;
            for (const spec of node.specifiers) {
                if (spec.type === 'ImportDefaultSpecifier' || ['it', 'test'].includes(spec.imported?.name)) bindings.add(spec.local.name);
            }
        }
        const cases = [];
        traverseFast(ast, node => {
            if (node.type !== 'CallExpression' || !bindings.has(node.callee.name)) return;
            const [title, config] = node.arguments;
            if (title?.type === 'StringLiteral') cases.push([title.value, config?.type === 'ObjectExpression' ? source.slice(config.start, config.end) : '']);
        });
        return cases;
    }
    const original = names(before);
    if (!original.length || JSON.stringify(original) !== JSON.stringify(names(after)))
        throw new Error('The repair changed named tests or their options. No files were applied.');
    assertGeneratedTestExpectations(before, after);
}

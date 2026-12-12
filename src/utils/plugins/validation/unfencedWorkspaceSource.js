import {parse} from '@babel/parser';

function startsWithModuleKeywordAfterLeadingComments(text) {
    let i = 0;

    while (i < text.length) {
        while (i < text.length && /\s/.test(text[i])) i++;

        if (text.startsWith('//', i)) {
            i += 2;
            while (i < text.length && text[i] !== '\n') i++;
            continue;
        }

        if (text.startsWith('/*', i)) {
            i += 2;
            const end = text.indexOf('*/', i);
            if (end === -1) return false;
            i = end + 2;
            continue;
        }

        break;
    }

    if (text.startsWith('import', i)) {
        const next = text[i + 6];
        return !(next && /[A-Za-z0-9_$]/.test(next));
    }
    if (text.startsWith('export', i)) {
        const next = text[i + 6];
        return !(next && /[A-Za-z0-9_$]/.test(next));
    }
    return false;
}

function isModuleStatement(node) {
    if (/^(?:ImportDeclaration|Export)/.test(node.type) || node.type === 'TSExportAssignment'
        || node.type === 'TSImportEqualsDeclaration') return true;
    if (node.type === 'VariableDeclaration') {
        return node.declarations.some(({init}) => init?.type === 'CallExpression'
            && init.callee.type === 'Identifier' && init.callee.name === 'require'
            && init.arguments.length === 1 && init.arguments[0].type === 'StringLiteral');
    }
    const assignment = node.type === 'ExpressionStatement' && node.expression;
    if (assignment?.type !== 'AssignmentExpression' || assignment.operator !== '=') return false;
    const target = assignment.left;
    if (target.type !== 'MemberExpression' || target.computed) return false;
    const moduleExports = member => member.type === 'MemberExpression' && !member.computed
        && member.object.type === 'Identifier' && member.object.name === 'module' && member.property.name === 'exports';
    return moduleExports(target) || moduleExports(target.object)
        || (target.object.type === 'Identifier' && target.object.name === 'exports');
}

// Recognize a whole module without extracting fragments or executing source.
export function isUnfencedWorkspaceModule(text, path) {
    return inspectUnfencedWorkspaceModule(text, path).valid;
}

export function inspectUnfencedWorkspaceModule(text, path) {
    if (typeof text !== 'string' || !/\.[cm]?[jt]sx?$/.test(path)
        || !text.trim() || text.length > 48000
        || /^[ \t]*(?:`{3,}|~{3,}|#{1,6}[ \t]|(?:File|Filename):)/mi.test(text)) return {valid: false};
    try {
        const ast = parse(text, {sourceType: 'module', allowUndeclaredExports: true,
            plugins: [...(/\.[cm]?tsx?$/.test(path) ? ['typescript'] : []),
                ...(/\.[jt]sx$/.test(path) ? ['jsx'] : []), 'decorators-legacy']});
        return {valid: ast.program.body.some(isModuleStatement)
            && !ast.program.body.some(node => node.type === 'ExpressionStatement'
                && ['Identifier', 'StringLiteral'].includes(node.expression.type))};
    } catch (error) {
        // Report syntax only for a recognizable module start, not arbitrary
        // prose. This is diagnostic evidence, never permission to apply it.
        const moduleStart = startsWithModuleKeywordAfterLeadingComments(text);
        return {valid: false, ...(moduleStart ? {syntaxError: String(error.message).slice(0, 500)} : {})};
    }
}

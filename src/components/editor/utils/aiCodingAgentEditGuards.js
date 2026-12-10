import {parse} from '@babel/parser';
import {traverseFast} from '@babel/types';

const GUIDE_PATH = '/skill.md';

export function isPluginGuidePath(path = '') {
    const normalized = `/${String(path || '').replace(/\\/g, '/').replace(/^\/+/, '')}`.replace(/\/+$/, '');
    return normalized.toLowerCase() === GUIDE_PATH;
}

function isNegatedAction(text, actionIndex) {
    const prefix = text.slice(Math.max(0, actionIndex - 32), actionIndex);
    return /(?:\bdo\s+not|\bdon't|\bnever|\bavoid)\s+$/i.test(prefix);
}

function isNegativeGuideMention(text, guideIndex) {
    const prefix = text.slice(Math.max(0, guideIndex - 64), guideIndex);
    return /(?:\bdo\s+not|\bdon't|\bnever|\bavoid|\bwithout)\s+(?:(?:change|changing|edit|editing|modify|modifying|rewrite|rewriting|update|updating|touch|remove|removing|delete|deleting)\s+)?(?:(?:the\s+)?(?:existing|current|approved)\s+)?$/i.test(prefix);
}

export function hasExplicitPluginGuideIntent(prompt = '') {
    const text = String(prompt || '');
    const action = /\b(?:create|write|edit|update|modify|rewrite|repair|fix|migrate|change|revise|replace|remove|delete)\b/gi;
    const guide = /\bSKILL\.md\b|\bplugin\s+guide\b|\bguide(?:\s+(?:file|draft))?\b/gi;
    let actionMatch;
    while ((actionMatch = action.exec(text)) !== null) {
        if (isNegatedAction(text, actionMatch.index)) continue;
        const nextGuide = guide.exec(text);
        if (nextGuide && nextGuide.index >= actionMatch.index && nextGuide.index - actionMatch.index <= 120
            && !isNegativeGuideMention(text, nextGuide.index)) return true;
        guide.lastIndex = 0;
    }
    let guideMatch;
    while ((guideMatch = guide.exec(text)) !== null) {
        const nextAction = action.exec(text.slice(guideMatch.index + guideMatch[0].length));
        if (!nextAction) continue;
        const actionIndex = guideMatch.index + guideMatch[0].length + nextAction.index;
        if (actionIndex - guideMatch.index <= 120
            && !isNegativeGuideMention(text, guideMatch.index)
            && !isNegatedAction(text, actionIndex)) return true;
    }
    return false;
}

export function filterUnrequestedPluginGuideFiles(files = [], existingFiles = [], prompt = '', repairPaths = []) {
    const hasExistingGuide = existingFiles.some(file => isPluginGuidePath(file?.path));
    const explicitlyScoped = hasExplicitPluginGuideIntent(prompt)
        || repairPaths.some(path => isPluginGuidePath(path));
    if (!hasExistingGuide || explicitlyScoped) return {files, blockedPaths: []};
    const blockedPaths = files.filter(file => isPluginGuidePath(file?.path)).map(file => file.path);
    return {
        files: files.filter(file => !isPluginGuidePath(file?.path)),
        blockedPaths,
    };
}

function decodeQuotedValue(value = '') {
    return String(value).replace(/\\([\\'"nrt])/g, (_, escaped) => ({
        '\\': '\\',
        "'": "'",
        '"': '"',
        n: '\n',
        r: '\r',
        t: '\t',
    })[escaped]);
}

function parseExplicitQuotedAssignments(prompt = '') {
    const text = String(prompt || '');
    const matcher = /\b(?:set|update|change|replace)\s+(?:only\s+)?(?:the\s+)?([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)(?:\s+in\s+(\/[^\s,;]+))?\s+(?:to|as|=)\s*(["'])((?:\\.|(?!\3)[\s\S])*?)\3(?=$|[\s.,;!?])/gi;
    const assignments = [];
    let match;
    while ((match = matcher.exec(text)) !== null) {
        if (isNegatedAction(text, match.index)) continue;
        assignments.push({property: match[1], filePath: (match[2] || '').replace(/[.!?]+$/, ''), value: decodeQuotedValue(match[4])});
    }
    return assignments;
}

function propertyName(node, computed) {
    if (node?.type === 'StringLiteral') return node.value;
    if (!computed && node?.type === 'Identifier') return node.name;
}

function bindingPath(node) {
    if (node?.type === 'Identifier') return node.name;
    if (node?.type === 'ThisExpression') return '';
    if (node?.type !== 'MemberExpression') return undefined;
    const base = bindingPath(node.object);
    const key = propertyName(node.property, node.computed);
    if (base !== undefined && key !== undefined) return base ? `${base}.${key}` : key;
}

function contradictsScriptAssignment(ast, {property, value}) {
    const values = [];
    function collect(path, expression) {
        if (!path || !expression) return;
        if (path === property) {
            values.push(expression.type === 'StringLiteral' ? expression.value : undefined);
        } else if (property.startsWith(path + '.') && expression.type === 'ObjectExpression') {
            for (const field of expression.properties) {
                const key = propertyName(field.key, field.computed);
                if (key !== undefined) collect(path + '.' + key, field.value);
            }
        } else if (!property.includes('.') && expression.type === 'ObjectExpression') {
            for (const field of expression.properties) {
                const key = propertyName(field.key, field.computed);
                if (key === property) values.push(field.value?.type === 'StringLiteral' ? field.value.value : undefined);
            }
        }
    }
    traverseFast(ast, node => {
        if (node.type === 'VariableDeclarator') collect(bindingPath(node.id), node.init);
        if (node.type === 'AssignmentExpression' && node.operator === '=') collect(bindingPath(node.left), node.right);
        if (node.type === 'ClassProperty') {
            const key = propertyName(node.key, node.computed);
            collect(key === '_metadata' && property.startsWith('metadata.') ? 'metadata' : key, node.value);
        }
        if (node.type === 'ClassMethod' && node.kind === 'get') {
            const key = propertyName(node.key, node.computed);
            for (const statement of node.body.body) {
                if (statement.type === 'ReturnStatement') collect(key, statement.argument);
            }
        }
    });
    return values.length === 0 || values.every(literal => literal !== undefined && literal !== value);
}

function assignmentContradicted(file, assignment) {
    if (/\.json$/i.test(file.path)) {
        let value;
        try { value = JSON.parse(file.content); } catch { return false; }
        for (const key of assignment.property.split('.')) {
            if (!value || typeof value !== 'object' || !Object.hasOwn(value, key)) return true;
            value = value[key];
        }
        return value !== assignment.value;
    }
    if (!/\.[cm]?[jt]sx?$/i.test(file.path)) return false;
    let ast;
    try {
        ast = parse(file.content, {sourceType: 'unambiguous', allowUndeclaredExports: true,
            plugins: ['typescript', 'jsx', 'decorators-legacy']});
    } catch {
        return false;
    }
    return contradictsScriptAssignment(ast, assignment);
}

export function getExplicitQuotedAssignmentViolations(prompt = '', files = [], defaultPath = '') {
    const assignments = parseExplicitQuotedAssignments(prompt);
    if (!assignments.length) return [];
    const filesByPath = new Map(files.map(file => [file.path, file]));
    return assignments.flatMap(assignment => {
        const filePath = assignment.filePath || defaultPath || (files.length === 1 ? files[0].path : '');
        if (!filePath) return [];
        const candidate = filesByPath.get(filePath);
        if (candidate && !assignmentContradicted(candidate, assignment)) return [];
        return [`${filePath}: Explicit requested value not satisfied: ${assignment.property} must equal ${JSON.stringify(assignment.value)} in the applied source.`];
    });
}
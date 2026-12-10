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
        if (actionIndex - guideMatch.index <= 120 && !isNegatedAction(text, actionIndex)) return true;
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

function findObjectEnd(source, openIndex) {
    let depth = 0;
    let quote = '';
    let escaped = false;
    let lineComment = false;
    let blockComment = false;
    for (let index = openIndex; index < source.length; index += 1) {
        const char = source[index];
        const next = source[index + 1];
        if (lineComment) {
            if (char === '\n') lineComment = false;
            continue;
        }
        if (blockComment) {
            if (char === '*' && next === '/') { blockComment = false; index += 1; }
            continue;
        }
        if (quote) {
            if (escaped) escaped = false;
            else if (char === '\\') escaped = true;
            else if (char === quote) quote = '';
            continue;
        }
        if (char === '/' && next === '/') { lineComment = true; index += 1; continue; }
        if (char === '/' && next === '*') { blockComment = true; index += 1; continue; }
        if (char === '"' || char === "'" || char === '`') { quote = char; continue; }
        if (char === '{') depth += 1;
        if (char === '}' && --depth === 0) return index + 1;
    }
    return -1;
}

function quotedPropertyMatches(objectSource, property, expectedValue) {
    const escapedProperty = property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const matcher = new RegExp(`(?:^|[,{]\\s*)(?:${escapedProperty}|["']${escapedProperty}["'])\\s*:\\s*(["'])((?:\\\\.|(?!\\1)[\\s\\S])*)\\1(?=\\s*[,}])`, 'g');
    let match;
    while ((match = matcher.exec(objectSource)) !== null) {
        if (decodeQuotedValue(match[2]) === expectedValue) return true;
    }
    return false;
}

function findMetadataObjects(source) {
    const patterns = [
        /\b(?:const|let|var)\s+metadata\s*(?::[^=]+)?=\s*\{/g,
        /\b(?:private\s+|public\s+|protected\s+)?(?:readonly\s+)?_metadata\s*(?::[^=]+)?=\s*\{/g,
        /\bget\s+metadata\s*\([^)]*\)\s*(?::[^{}]+)?\{\s*return\s*\{/g,
    ];
    const objects = [];
    patterns.forEach(pattern => {
        let match;
        while ((match = pattern.exec(source)) !== null) {
            const openIndex = source.indexOf('{', match.index + match[0].length - 1);
            const end = findObjectEnd(source, openIndex);
            if (end > openIndex) objects.push(source.slice(openIndex, end));
        }
    });
    return objects;
}

function hasExpectedQuotedAssignment(source, assignment) {
    const propertyParts = assignment.property.split('.');
    const leafProperty = propertyParts[propertyParts.length - 1];
    const directProperty = assignment.property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const directAssignment = new RegExp(`\\b${directProperty}\\s*=\\s*(["'])((?:\\\\.|(?!\\1)[\\s\\S])*)\\1(?=\\s*[;,)}])`, 'g');
    let match;
    while ((match = directAssignment.exec(source)) !== null) {
        if (decodeQuotedValue(match[2]) === assignment.value) return true;
    }
    if (propertyParts.length !== 2 || propertyParts[0] !== 'metadata') return false;
    return findMetadataObjects(source).some(objectSource => quotedPropertyMatches(objectSource, leafProperty, assignment.value));
}

export function getExplicitQuotedAssignmentViolations(prompt = '', files = [], defaultPath = '') {
    const assignments = parseExplicitQuotedAssignments(prompt);
    if (!assignments.length) return [];
    const filesByPath = new Map(files.map(file => [file.path, file]));
    return assignments.flatMap(assignment => {
        const filePath = assignment.filePath || defaultPath || (files.length === 1 ? files[0].path : '');
        if (!filePath) return [];
        const candidate = filesByPath.get(filePath);
        if (candidate && hasExpectedQuotedAssignment(String(candidate.content || ''), assignment)) return [];
        return [`${filePath}: Explicit requested value not satisfied: ${assignment.property} must equal ${JSON.stringify(assignment.value)} in the applied source.`];
    });
}
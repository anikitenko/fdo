import {answerPaths, RepairOrderChanged} from './repairDecision';
// Keep the next numeric shortcut available for the custom answer.
export const MAX_CHOICES = 8;

// A decision suspends the current provider step before its output reaches any
// file parser, repair loop, or automatic apply handler.
const generalDecision = 'Ask the developer only about genuinely ambiguous requirements, user-visible product behavior, or a new permission/file scope. Resolve internal implementation, algorithm, file, API and signature choices yourself from the SDK and workspace. Never ask the developer to look up existing contracts.';
const repairDecision = 'For this approved repair, choose implementation details within the confirmed behavior and scope. STOP and ask the developer only about a genuinely ambiguous requirement, user-visible product behavior, or a new permission/file scope. Use tests and installed SDK contracts to choose algorithms and APIs.';
export const DECISION_RULES = [
    'DEVELOPER DECISIONS — applies before any output format or file generation.',
    'Check supplied SDK declarations, completed source, tests and prior answers first. Facts established there are not developer choices. Use them directly. Never ask the developer to transcribe available APIs or generated code.',
    'When the host offers an approved repair order, coordinating those files is not a developer choice. Use the host revisit format if earlier approved code must change. Never infer permission for any other file.',
    generalDecision,
    'Group all currently known questions together. Return only {"developerDecisions":[{"question":"...","options":["first choice","alternative"]}]}. Ask only about the three allowed categories above. Include meaningful distinct choices, up to eight; use an empty options array for a free-text question. Include the reason and tradeoff in the question or options. Do not request secrets.',
    'If constrained to a different JSON schema, place FDO_ASK: followed by the JSON decision object in a free text field, such as a contract or the first source line. The host discards the entire draft.',
    'Use the normal requested format only when no decisions remain. Follow every explicit developer answer throughout this task, including custom answers. The latest answer overrides conflicting earlier assumptions. Never ask an answered question again. If blocked, explain the specific remaining conflict without reissuing the same decision. Never silently substitute another choice.',
].join('\n');

// A formatting retry must have its own schema. Asking for a question inside
// an edit string again would require the provider to escape two layers of JSON.
export const DECISION_RETRY_SCHEMA = {
    type: 'object', additionalProperties: false, required: ['developerDecisions'],
    properties: {developerDecisions: {type: 'array', minItems: 0, maxItems: 20, items: {
        type: 'object', additionalProperties: false, required: ['question', 'options', 'repairPathsByOption'],
        properties: {
            question: {type: 'string', minLength: 1, maxLength: 2000},
            options: {type: 'array', minItems: 0, maxItems: MAX_CHOICES, items: {type: 'string', minLength: 1, maxLength: 1000}},
            repairPathsByOption: {type: 'array', minItems: 0, maxItems: MAX_CHOICES,
                items: {type: 'array', items: {type: 'string'}}},
        },
    }}},
};

export class CodingDecisionError extends Error {}

const decisionRetry = [
    'QUESTION RECOVERY ONLY. The previous developer question could not be read or asked the developer to choose an internal implementation detail. Re-evaluate the original task and prior answers; recreate only a genuinely ambiguous requirement, user-visible product behavior, or new permission/file-scope question. If none remains, return an empty developerDecisions array.',
    'For this response only, replace all file, edit and review formats with one JSON object. Do not return code, FDO_ASK, Markdown, commentary or a proposed answer.',
    'Use {"developerDecisions":[{"question":"...","options":["...","..."],"repairPathsByOption":[[],[]]}]}. Preserve the available choices and include one path list per choice. Use exact eligible paths only for choices that add files.',
].join('\n');

function unfence(text) {
    return text.trim().replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i, '$1');
}

function findDecision(value) {
    if (typeof value === 'string' && value.trimStart().startsWith('FDO_ASK:')) {
        const parsed = JSON.parse(unfence(value.trimStart().slice('FDO_ASK:'.length)));
        return parsed.developerDecisions || parsed.developerDecision || parsed || {};
    }
    if (!value || typeof value !== 'object') return null;
    if (Object.hasOwn(value, 'developerDecisions')) return value.developerDecisions || {};
    if (Object.hasOwn(value, 'developerDecision')) return value.developerDecision || {};
    // Some file schemas split a pretty-printed marker across source lines.
    if (Array.isArray(value.lines) && value.lines.every(line => typeof line === 'string')
        && value.lines[0]?.trimStart().startsWith('FDO_ASK:')) {
        try {
            return findDecision(value.lines[0]);
        } catch (error) {
            if (!(error instanceof SyntaxError) || value.lines.length === 1) throw error;
            return findDecision(value.lines.join('\n'));
        }
    }
    for (const field of Object.values(value)) {
        const decision = findDecision(field);
        if (decision) return decision;
    }
    return null;
}

export function splitDecisionProgress(text) {
    // A provider can stream a progress sentence immediately before its final
    // decision object. Only strip prose preceding a complete decision envelope.
    // Leave nested schema replies and drafts to the normal parser.
    const start = /(?:\x60{3}(?:json)?\s*)?(?:FDO_ASK:|\{\s*"developerDecisions?"\s*:)/.exec(text);
    if (start?.index && !/[{}]|\x60{3}|FDO_ASK:|^### File:|^<<< SEARCH|^SOLUTION\b|^\s*\[/m.test(text.slice(0, start.index))) {
        return {progress: text.slice(0, start.index).trim(), json: unfence(text.slice(start.index))};
    }
    return {progress: '', json: unfence(text)};
}

export function readCodingDecisions(content, {requireDecision = false} = {}) {
    if (typeof content !== 'string') throw new CodingDecisionError('Expected a text reply.');
    const text = content.trim();
    let decision;
    const partialKey = /^\{\s*"(developerDec\w*)$/.exec(unfence(text))?.[1];
    if (partialKey && 'developerDecisions'.startsWith(partialKey)) {
        throw new CodingDecisionError('The assistant returned malformed decision JSON. No changes were applied.');
    }
    if (text.includes('developerDecision') || text.includes('FDO_ASK:')) {
        const {json} = splitDecisionProgress(text);
        try {
            const value = json.startsWith('FDO_ASK:') ? json : JSON.parse(json);
            // A correction cannot smuggle code through a constrained file
            // field. Only a standalone question envelope can resume a retry.
            const direct = value && (Object.hasOwn(value, 'developerDecision') || Object.hasOwn(value, 'developerDecisions'));
            if ((requireDecision && !direct) || (direct && Object.keys(value).length !== 1)) {
                throw new CodingDecisionError('Expected only developer questions.');
            }
            decision = findDecision(value);
        } catch {
            if (json.includes('FDO_ASK:') || /"developerDecisions?(?:"|$)/.test(json)) {
                throw new CodingDecisionError('The assistant returned malformed decision JSON. No changes were applied.');
            }
        }
    }
    if (decision) {
        const questions = Array.isArray(decision) ? decision : [decision];
        if (!questions.length) {
            if (requireDecision) return [];
            throw new CodingDecisionError('Expected 1–20 developer questions.');
        }
        if (questions.length > 20) throw new CodingDecisionError('Expected 1–20 developer questions.');
        return questions.map(item => validateQuestion(item, requireDecision));
    }
    if (requireDecision) throw new CodingDecisionError('Expected a developer question.');
    return proseDecisions(text);
}

function validateQuestion(decision, correction = false) {
    const {question, options = [], repairPathsByOption: mapping} = decision || {};
    if (typeof question !== 'string' || !question.trim() || question.length > 2000 ||
        !Array.isArray(options) || options.some(option => typeof option !== 'string' || !option.trim() || option.length > 1000) ||
        Object.keys(decision).some(name => !['question', 'options', 'repairPathsByOption'].includes(name)) ||
        (correction && [question, ...options].some(value => /\x60{3}|^### File:|^<<<<<<< SEARCH|^FDO_ASK:/m.test(value)))) {
        throw new CodingDecisionError('Expected a complete developer question.');
    }
    if (mapping !== undefined && (!Array.isArray(mapping) || mapping.length !== options.length ||
        !mapping.every(paths => Array.isArray(paths) && paths.every(path => typeof path === 'string')))) {
        throw new CodingDecisionError('Invalid repair paths for the developer choices.');
    }
    const distinct = new Map();
    options.forEach((option, index) => {
        const label = option.trim().replace(/\s+/g, ' ').toLowerCase();
        const paths = mapping?.[index];
        const existing = distinct.get(label);
        if (!existing) distinct.set(label, {option: option.trim(), paths});
        else if (mapping && JSON.stringify([...paths].sort()) !== JSON.stringify([...existing.paths].sort())) {
            throw new CodingDecisionError('Identical choices have conflicting repair scopes.');
        }
    });
    if (distinct.size > MAX_CHOICES) throw new CodingDecisionError('Too many developer choices.');
    const choices = [...distinct.values()];
    return {question: question.trim(), options: choices.map(choice => choice.option),
        ...(mapping ? {repairPathsByOption: choices.map(choice => choice.paths)} : {})};
}

function proseDecisions(text) {
    // Keep examples, file contents and review reports out of the dialog.
    if (/^(?:\{|\[|FDO_REVISIT:)/.test(text)) return null;
    const prose = text.replace(/^\s*\x60{3}[^\n]*\n[\s\S]*?^\s*\x60{3}\s*$/gm, '');
    const questions = [];
    let current;
    for (const raw of prose.split(/\r?\n/)) {
        const line = raw.trim().replace(/^\*\*(.+)\*\*$/, '$1').replace(/^(?:Question\s*\d*:\s*|\d+[.)]\s+)/i, '');
        if (!line) continue;
        const option = /^(?:[-*•]|\d+[.)]|[A-H][.)])\s+(.+)$/i.exec(raw.trim());
        if (current && option && !line.endsWith('?')) {
            current.options.push(option[1]);
            continue;
        }
        const listPrompt = /^(?:Which|Choose|Select|Do you prefer|Would you prefer)\b.*:$/i.test(line);
        if (!listPrompt && !/^(?:(?:I (?:recommend|suggest)\b|Recommendation:).+|(?:Would |Should |Do you |Which |What |How |Can you |Could you |Is |Are |Where |When |Who |May I |Do we |Will you |Choose ).+\?)$/i.test(line)) {
            current = null;
            continue;
        }
        const pair = /^(?:Do you prefer|Would you prefer|Should (?:I|we) use|Which [^:]+:)\s+([^?,:]+?)\s+or\s+([^?,:]+)\?$/i.exec(line);
        current = {question: line, options: pair && !/\bor\b/i.test(pair[2]) ? pair.slice(1) : []};
        questions.push(current);
    }
    // A heading ending in a colon alone is not a question.
    const meaningful = questions.filter(item => item.options.length || !item.question.endsWith(':'));
    if (!meaningful.length) return null;
    if (questions.length > 20 || /^(\s*\x60{3}|### File:|<<<<<<< SEARCH|--- |SOLUTION\b)/m.test(text)) {
        throw new CodingDecisionError('Expected questions separately from source.');
    }
    // Open questions use the custom field. Never invent product choices.
    return meaningful.map(item => validateQuestion(item));
}

function unreadableQuestion() {
    return new CodingDecisionError('The assistant could not provide a readable question after retrying. No changes were applied. Clarify the remaining choice and retry the current step.');
}

function allowedDeveloperDecision(item) {
    if (!item || typeof item !== 'object' || typeof item.question !== 'string' || !Array.isArray(item.options)) return false;
    const {question, options} = item;
    const text = [question, ...(Array.isArray(options) ? options : [])].join(' ').toLowerCase();
    const scope = /\b(?:permission|permissions|capabilit(?:y|ies)|grant|authorization|access scope|scope change|new scope|outside the approved|additional file|another file|new file|extra file|additional path|another path|new path|expand (?:the )?(?:file )?scope|add (?:a )?(?:new )?file)\b/.test(text);
    const visible = /\b(?:user[- ]visible|user[- ]facing|product behavior|customer[- ]visible|end[- ]user|visible behavior|user experience|\bui\b|\bux\b|screen|buttons?|clipboard|copying|editor|textarea|text editing|syntax highlighting|text selection|re[- ]enter|saved settings|label|notification|message|warning|confirmation|display|show|hide|color|colour|layout|wording)\b/.test(text);
    const ambiguous = /\b(?:ambiguous|ambiguity|unclear|conflicting|conflict|requirement|requirements|specification|acceptance criteria|expected behavior|not specified|unspecified|what should happen|which outcome|whether to|which behavior)\b/.test(text);
    const internal = /\b(?:algorithm|implementation|internal|function|method|signature|api|sdk|module|type|test|testing|refactor|helper|variable|library|dependency|architecture|class)\b/.test(text);
    return scope || visible || (ambiguous && !internal);
}

function requireAllowedDecisionCategories(questions) {
    if (!Array.isArray(questions) || questions.some(question => !allowedDeveloperDecision(question))) {
        throw new CodingDecisionError('Developer questions must concern an ambiguous requirement, user-visible behavior, or a new permission/file scope.');
    }
    return questions;
}

const key = question => String(question || '').trim().replace(/\s+/g, ' ').replace(/[?.!]+$/, '').toLowerCase();

export async function runWithDeveloperDecisions({prompt, answers, run, ask, repairOrder, approvedRecovery=false}) {
    let reminded = false;
    let retriedDecision = false;
    for (;;) {
        const context = answers.length ? '\nBinding developer answers for this task, in order:\n' + JSON.stringify(answers) : '';
        const reminder = reminded ? '\nThe question you just returned is already answered. Apply the recorded answer and return the requested output now.' : '';
        const order = repairOrder ? '\nCurrent host repair paths: ' + JSON.stringify(repairOrder.paths) +
            '. Eligible additions requiring developer approval: ' + JSON.stringify(repairOrder.availablePaths) +
            '. If another eligible file is necessary, ask for approval before changing it. If a decision changes repair scope, supply repairPathsByOption as arrays of exact additional existing workspace paths, one array for each choice. Use [] for a choice that adds no files. Never request the same scope again after an answer.' : '';
        const rules = approvedRecovery && repairOrder ? DECISION_RULES.replace(generalDecision,repairDecision) : DECISION_RULES;
        const task = prompt + '\n\n' + rules + order + context + reminder;
        let result, questions;
        try {
            result = await run(task);
            if (!result.success || typeof result.content !== 'string') return result;
            questions = Object.hasOwn(result, 'questions') ? result.questions : readCodingDecisions(result.content);
            if (questions) requireAllowedDecisionCategories(questions);
        } catch (error) {
            if (!(error instanceof CodingDecisionError)) throw error;
            if (retriedDecision) throw unreadableQuestion();
            retriedDecision = true;
            // Never send the rejected draft back or accept a file in lieu of an answer.
            try {
                const corrected = await run(task + '\n\n' + decisionRetry, DECISION_RETRY_SCHEMA);
                if (!corrected.success) return corrected;
                questions = corrected.questions || readCodingDecisions(corrected.content ?? '', {requireDecision: true});
                requireAllowedDecisionCategories(questions);
            } catch (retryError) {
                // A failed question-only turn must never fall through to a
                // file/output/transport retry that could bypass the question.
                if (retryError?.code === 'AI_RECOVERY_LIMIT') throw retryError;
                throw unreadableQuestion();
            }
        }
        if (!questions) return result;
        const known = new Set(answers.map(item => key(item.question)));
        const pending = questions.filter(({question}) => {
            if (known.has(key(question))) return false;
            known.add(key(question));
            return true;
        });
        if (!pending.length) {
            if (reminded) throw new Error('The assistant repeated an answered question after being reminded. Your answers are retained for this task.');
            reminded = true;
            continue;
        }
        if (answers.length + pending.length > 20) {
            throw new CodingDecisionError('The question limit was reached. Narrow the task and retry with your recorded answers.');
        }
        const batch = repairOrder ? pending.map(item => ({...item, availablePaths: repairOrder.availablePaths})) : pending;
        const submitted = await ask(batch);
        const paths = new Set();
        batch.forEach((item, index) => {
            answers.push({question: item.question, answer: submitted[index]});
            for (const path of answerPaths(item, submitted[index])) paths.add(path);
        });
        if (paths.size) throw new RepairOrderChanged([...paths]);
        reminded = false;
    }
}

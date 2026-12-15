import {answerPaths, RepairOrderChanged} from './repairDecision';
// A decision suspends the current provider step before its output reaches any
// file parser, repair loop, or automatic apply handler.
export const DECISION_RULES = [
    'DEVELOPER DECISIONS — applies before any output format or file generation.',
    'Check supplied SDK declarations, completed source, tests and prior answers first. Facts established there are not developer choices. Use them directly. Never ask the developer to transcribe available APIs or generated code.',
    'When the host offers an approved repair order, coordinating those files is not a developer choice. Use the host revisit format if earlier approved code must change. Never infer permission for any other file.',
    'If you have a question, recommendation, uncertainty, missing requirement, or a choice the developer has not resolved, STOP. Never select an answer or proceed on an assumption.',
    'Group all currently known questions together. Return only {"developerDecisions":[{"question":"...","options":["best choice","alternative","other alternative"]}]}. Provide three distinct, concrete answers, recommended first. Include the reason and tradeoff in the question or options. Do not request secrets.',
    'If constrained to a different JSON schema, place FDO_ASK: followed by the JSON decision object in a free text field, such as a contract or the first source line. The host discards the entire draft.',
    'Use the normal requested format only when no decisions remain. Follow every explicit developer answer throughout this task, including custom answers. The latest answer overrides conflicting earlier assumptions. Never ask an answered question again. If blocked, explain the specific remaining conflict without reissuing the same decision. Never silently substitute another choice.',
].join('\n');

function findDecision(value) {
    if (typeof value === 'string' && value.trimStart().startsWith('FDO_ASK:')) {
        const parsed = JSON.parse(value.trimStart().slice('FDO_ASK:'.length));
        return parsed.developerDecisions || parsed.developerDecision || parsed || {};
    }
    if (!value || typeof value !== 'object') return null;
    if (Object.hasOwn(value, 'developerDecisions')) return value.developerDecisions || {};
    if (Object.hasOwn(value, 'developerDecision')) return value.developerDecision || {};
    for (const field of Object.values(value)) {
        const decision = findDecision(field);
        if (decision) return decision;
    }
    return null;
}

function decisionPayload(text) {
    // A provider can stream a progress sentence immediately before its final
    // decision object. Only strip prose preceding a complete decision envelope.
    // Leave nested schema replies and drafts to the normal parser.
    const start = /(?:\x60{3}(?:json)?\s*)?(?:FDO_ASK:\s*)?\{\s*"developerDecisions?"\s*:/.exec(text);
    if (start?.index && !/[{}]|\x60{3}|FDO_ASK:|^### File:|^<<< SEARCH|^SOLUTION\b|^\s*\[/m.test(text.slice(0, start.index))) {
        text = text.slice(start.index);
    }
    return text.replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i, '$1');
}

export function readCodingDecisions(content) {
    const text = content.trim();
    let decision;
    if (text.includes('developerDecision') || text.includes('FDO_ASK:')) {
        const json = decisionPayload(text);
        try {
            decision = findDecision(json.startsWith('FDO_ASK:') ? json : JSON.parse(json));
        } catch {
            if (json.includes('FDO_ASK:') || /"developerDecisions?"\s*:/.test(json)) {
                throw new Error('The assistant returned malformed decision JSON. No changes were applied.');
            }
        }
    }
    if (decision) {
        const questions = Array.isArray(decision) ? decision : [decision];
        if (!questions.length || questions.length > 20) throw new Error('Expected 1–20 developer questions.');
        return questions.map(validateQuestion);
    }
    return proseDecisions(text);
}

function validateQuestion(decision) {
    const {question, options} = decision || {};
    if (typeof question !== 'string' || !question.trim() || question.length > 2000 ||
        !Array.isArray(options) || options.length !== 3 ||
        options.some(option => typeof option !== 'string' || !option.trim() || option.length > 1000) ||
        new Set(options.map(option => option.trim().toLowerCase())).size !== 3) {
        throw new Error('The assistant returned an incomplete decision. Ask for three distinct choices before continuing.');
    }
    const mapping = decision.repairPathsByOption;
    return {question: question.trim(), options: options.map(option => option.trim()),
        ...(Array.isArray(mapping) && mapping.length === options.length && mapping.every(Array.isArray)
            ? {repairPathsByOption: mapping} : {})};
}

function proseDecisions(text) {
    // Some providers reply with a prose question despite the structured contract.
    const prose = text.split(/^### File:|^<<< SEARCH|^SOLUTION\b/m)[0].replace(/\x60{3}[\s\S]*?\x60{3}/g, '');
    const lines = prose.split('\n').map(part => part.trim()).filter(part =>
        /^(?:I (?:recommend|suggest)\b|Recommendation:|(?:Would you|Should (?:I|we)|Do you (?:want|prefer)|Which |What |How |Can you |Could you |Is it |Are you ).*\?$)/i.test(part));
    if (!lines.length) return null;
    return lines.map(line => ({
        question: line.slice(0, 2000),
        options: [
            'Explain the tradeoffs before I decide',
            'Show me three concrete approaches',
            'Leave this part out of the current change',
        ],
    }));
}

const key = question => String(question || '').trim().replace(/\s+/g, ' ').replace(/[?.!]+$/, '').toLowerCase();

export async function runWithDeveloperDecisions({prompt, answers, run, ask, repairOrder}) {
    let reminded = false;
    for (;;) {
        const context = answers.length ? '\nBinding developer answers for this task, in order:\n' + JSON.stringify(answers) : '';
        const reminder = reminded ? '\nThe question you just returned is already answered. Apply the recorded answer and return the requested output now.' : '';
        const order = repairOrder ? '\nCurrent host repair paths: ' + JSON.stringify(repairOrder.paths) +
            '. Eligible additions requiring developer approval: ' + JSON.stringify(repairOrder.availablePaths) +
            '. If another eligible file is necessary, ask for approval before changing it. If a decision changes repair scope, supply repairPathsByOption as three arrays of exact additional existing workspace paths, one array for each choice. Use [] for a choice that adds no files. Never request the same scope again after an answer.' : '';
        const result = await run(prompt + '\n\n' + DECISION_RULES + order + context + reminder);
        if (!result.success || typeof result.content !== 'string') return result;
        const questions = readCodingDecisions(result.content);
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

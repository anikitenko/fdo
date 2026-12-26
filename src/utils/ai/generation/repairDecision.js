// Only live developer answers can change a scoped repair. Show the effective
// additions beside the answer before submission, including custom answers.
// The guide has its own review flow. Never accept a new or partial path.
export function answerPaths(question, answer) {
    if (!question.availablePaths?.length || !answer) return [];
    const index = question.options.indexOf(answer);
    const explicit = question.repairPathsByOption?.[index];
    if (Array.isArray(explicit)) return question.availablePaths.filter(path => explicit.includes(path));
    // Older providers put exact paths in the option itself. Exclude references
    // which explicitly keep a file out of scope or use it only as evidence.
    return question.availablePaths.filter(path => {
        const position = answer.indexOf(path);
        if (position < 0 || (position && /[\w./-]/.test(answer[position - 1]))) return false;
        const tail = answer.slice(position + path.length);
        if (/^[\w/-]|^\.\w/.test(tail)) return false;
        const clause = answer.slice(0, position).split(/[.!?]\s|\n/).pop() + tail.split(/[.!?]\s|\n/)[0];
        if (!/\b(?:edit|modify|update|change|add|include|included|extend|touch|patch|reissue|wire|fix|repair|write to)\b/i.test(clause)) return false;
        return !/\b(?:not|never|without|exclude|omit|read.only|unchanged|except|skip|only read|reference only|don[’']t|mustn[’']t|shouldn[’']t)\b/i.test(clause);
    });
}

export class RepairOrderChanged extends Error {
    constructor(paths) {
        super('Developer updated the repair order');
        this.paths = paths;
    }
}

// Echo each host-issued identity with the selected option (or custom text)
// and its visible scope. The host recomputes these from its pending batch.
export function decisionPayload({requestId, decisionId, questionIds, questions}, answers) {
    const payload = {requestId, decisionId, answers};
    if (questionIds) payload.selections = questions.map((question, index) => {
        const answer = answers[index].trim();
        return {id: questionIds[index], option: question.options.indexOf(answer), answer,
            paths: answerPaths(question, answer)};
    });
    return payload;
}

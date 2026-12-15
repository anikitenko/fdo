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
        return !/\b(?:not|never|without|exclude|omit|read.only|unchanged|except|skip|only read|reference only|don[’']t|mustn[’']t|shouldn[’']t)\b/i.test(clause);
    });
}

export class RepairOrderChanged extends Error {
    constructor(paths) {
        super('Developer updated the repair order');
        this.paths = paths;
    }
}

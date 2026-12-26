// Admission determines what can be asked, never what may be done. Only the
// host supplies approved paths, eligible additions, sources and SDK symbols.
const key = question => String(question || '').trim().replace(/\s+/g, ' ').replace(/[?.!]+$/, '').toLowerCase()
    .replace(/^(?:which|what) /, 'which ').replace(/\b(?:colour|color)\b/g, 'color')
    .replace(/\b(?:hotkey|keyboard shortcut)\b/g, 'shortcut');

const filePattern = /(?:^|[\s`"'(])((?:\.\/|\/)?[\w./-]+\.[a-z0-9]+)\b/gi;
function mentionedFiles(text) {
    return [...text.matchAll(filePattern)]
        .map(([, path]) => '/' + path.replace(/^(?:\.\/|\/)/, ''));
}

// Conditions explain when the behavior matters. Keep coordinated requests
// separate so a second implementation choice cannot hide in the condition.
function requestedActions(text) {
    const clauses = text.split(/\?\s*|\s+(?:and|or)\s+(?=(?:should|could|may|can|which|what|use|choose|implement)\b)/i);
    return clauses.map(clause => clause.trim()
        .replace(/^(?:if|when|after|before|once) [^,]+,\s*(?=should|what|how|which|may|can|could|would)/i, '')
        .replace(/\s+(?:if|when|after|before|once)\s+.+$/i, '')
        .replace(/\s+(?:on|for|following) (?:a |an |the )?(?:failed|unsuccessful|timed[- ]out)\b.*$/i, ''));
}

function mechanismChoice(text, bareOption = false) {
    // Only treat state vocabulary as technical when selecting a mechanism.
    // Displaying the connection state is a product question.
    const design = /\b(?:react context|(?:local|component|shared|global|react) state|(?:shared|central|global) store|props|reducers?|redux|useState|useContext)\b/i;
    const alternatives = /\b(?:context|state|props|stores?|reducers?)\s+(?:or|vs\.?|versus)\s+(?:context|state|props|stores?|reducers?)\b/i;
    // An outcome such as restoring local state is distinct from selecting
    // local state as the means of implementing a screen.
    const mechanism = design.exec(text);
    if (!mechanism) return alternatives.test(text);
    if (bareOption && mechanism[0] === text.trim()) return true;
    return /\b(?:use|choose|select|prefer|pick|pass|via|using|with|instead of|vs)\b/i.test(text);
}

function implementationChoice(question, options, {files = [], sdkEvidence}) {
    // Ignore explanatory prose following the last question mark.
    const end = question.lastIndexOf('?');
    const actions = requestedActions(end < 0 ? question : question.slice(0, end));
    const implementation = /\b(?:algorithm|implementation|sdk method|helper|signature|function|library|dependency|framework|selector|predicate|module|alias|wrapper|routine|utility|hook|callback|promise|refactor|parameters?|arguments?|return type|data structure|architecture|variable|interface|class|inline it|api call|sdk api)\b/i;
    const subject = /\b(?:which|what|choose|select|pick|use) (?:an? |the )?(?:[\w-]+ ){0,3}(?:api|sdk|handler|method|function|signature)\b/i;
    const selection = /\b(?:which|what|choose|select|confirm|use|pick|prefer)\b[^?]*\b(?:type|api|sdk|handler|method|import|file|path|permission flag)\b/i;
    const lookup = /\b(?:look up|transcribe|(?:(?:can|could|would|will) you (?:provide|paste|find)|where is|what is)\b.*\b(?:sdk|api|handler|type|source|code)|how (?:do|can|should) (?:i|we) (?:implement|wire|code))\b/i;
    const code = /\b\w+(?:\.\w+)*\([^)]*\)|\b(?:map or (?:an? )?object|array or (?:a )?set)\b/i;
    for (const action of actions) {
        const choice = action.replace(filePattern, ' ');
        if (code.test(action) || mechanismChoice(choice) || subject.test(choice) ||
            implementation.test(choice) || lookup.test(choice)) return true;
        if (selection.test(choice) && !/\b(?:show|display|hide|label|wording|see)\b/i.test(choice)) return true;
    }
    const alternatives = options.flatMap(option => requestedActions(option.split(/[.!?]\s/)[0]));
    if (alternatives.some(option => code.test(option) || mechanismChoice(option, true) ||
        implementation.test(option.replace(filePattern, ' ')))) return true;
    if (alternatives.length > 1 && mechanismChoice(alternatives.join(' or '))) return true;

    // Bare symbols can be arbitrary aliases. Resolve them against the actual
    // workspace and contract inventory, never a provider's category label.
    const identifiers = options.map(option => option.trim().replace(/^`|`$/g, ''));
    if (identifiers.length < 2 || !identifiers.every(id => /^[a-z_$][\w$]*$/i.test(id))) return false;
    const unresolved = new Set(identifiers);
    for (const block of sdkEvidence?.blocks || []) unresolved.delete(block.name);
    if (!unresolved.size) return true;
    for (const {content} of files) {
        if (typeof content !== 'string') continue;
        for (const [, name] of content.matchAll(/\b(?:as|const|let|function|class|type|interface)\s+([\w$]+)/g)) {
            unresolved.delete(name);
            if (!unresolved.size) return true;
        }
    }
    return false;
}

function needsAuthority(item, evidence) {
    const {question, options, repairPathsByOption} = item;
    const {paths = [], availablePaths = []} = evidence;
    const mapped = repairPathsByOption?.flat() || [];
    if (mapped.some(path => !availablePaths.includes(path) || paths.includes(path))) return false;
    // A mapped choice can itself ask for more files even under a vague
    // heading. Require both the scope action and a host-eligible path.
    const fileChoice = /\b(?:use|include|edit|modify) (?:both|all|additional|more) files\b/i;
    const explicitExpansion = mapped.length && repairPathsByOption.every((list, i) =>
        !list.length || fileChoice.test(options[i]));
    const heading = explicitExpansion ? question.replace(/\bimplementation\b/gi, '') : question;
    if (implementationChoice(heading, options, evidence)) return false;

    const ask = question.split('?')[0];
    const change = /\b(?:edit|modify|update|change|create|add|include|included|declare|expand|extend|touch|patch|reissue|write to)\b/i;
    const scope = /\b(?:scope|repair order|additional file|new file|another file|extra file|additional path)\b/i;
    if (mapped.length) {
        // An unrelated product option must not carry an invisible scope grant.
        const requested = mentionedFiles(ask);
        const scopeRequest = scope.test(ask) || requested.length ||
            /\b(?:file|manifest|include|features)\b/i.test(ask);
        return repairPathsByOption.every((list, i) => {
            if (!list.length) return true;
            const option = options[i];
            if (/\b(?:no|not|never|without|unchanged|exclude|deny|don['’]t)\b/i.test(option)) return false;
            const named = mentionedFiles(option);
            if (named.length) return change.test(option) && list.every(path => named.includes(path));
            // A generic "yes" cannot approve a different file from the
            // one named in the question, even when both paths are eligible.
            if (requested.length && !list.every(path => requested.includes(path))) return false;
            if (fileChoice.test(option)) return true;
            return scopeRequest && (change.test(option) ||
                (change.test(ask) && /^(yes|allow|approve)$/i.test(option)));
        });
    }
    const files = mentionedFiles(ask);
    if (scope.test(ask)) {
        for (const option of options) if (change.test(option)) files.push(...mentionedFiles(option));
    }
    if (files.length && (change.test(ask) || scope.test(ask))) {
        if (files.every(file => paths.includes(file))) return false;
        return files.some(file => availablePaths.includes(file)) ||
            /\b(?:new file|create|add|edit|modify|update|change|extend|expand|include|touch)\b/i.test(question);
    }
    if (change.test(ask) && /\b(?:already approved|current file|this file|approved file|target file)\b/i.test(ask)) return false;
    if (scope.test(ask) && change.test(ask)) return /\b(?:additional|new|another|extra|outside|beyond)\b/i.test(ask);

    return requestedActions(ask).some(authorityQuestion);
}

function authorityQuestion(ask) {
    // Require a request for an action or an observable outcome. A keyword
    // in the rationale, a category or an option is insufficient.
    if (/\b(?:allow|grant|authorize|enable|request|require|add|obtain|give|need|ask for)\b.*\b(?:access|permissions?|capability|capabilities|privileges?)\b/i.test(ask) ||
        /\b(?:may|can|should|could)\b.*\b(?:access|read from|write to|connect to|upload to|send data to)\b/i.test(ask)) return true;
    if (/\b(?:what should happen|which (?:outcome|behavior|requirement|acceptance criteria)|how long|when should|where should|who (?:can|should)|how often)\b/i.test(ask)) return true;
    // A confirmation, warning or prompt is itself observable even if
    // neither the affected object nor the triggering event is a UI noun.
    if (/\b(?:should|could|would|must|may)\s+(?:(?:the|our) )?(?:app(?:lication)?|ui|system|plugin|editor|we|it)\s+(?:always |also )?(?:confirm|prompt|warn|notify|ask|remember|preserve)\b/i.test(ask)) return true;
    const outcome = /\b(?:(?:user[- ]visible|user[- ]facing|product|visible) behavior|end[- ]user|users?|buttons?|clipboard|copying|editor|textarea|syntax highlighting|text selection|re[- ]enter|saved settings|labels?|notifications?|message|warning|confirmation|modal|inline error|display|show|hide|colou?r|layout|wording|shortcut|hotkey|bindings|offline|sign[- ]in|undo|comment|screen|theme|defaults?|export|save|delete|retain|discard)\b/i;
    return outcome.test(ask) && /\b(?:should|which|what|how|where|when|would|do you|choose|select|prefer|keep|remove|use|show|hide)\b/i.test(ask);
}

export function pendingDecisions(questions, answers, evidence) {
    const known = new Set(answers.map(item => key(item.question)));
    const pending = [];
    let rejected = false;
    for (const item of questions) {
        const id = key(item.question);
        if (known.has(id)) continue;
        if (!needsAuthority(item, evidence)) {
            rejected = true;
            continue;
        }
        known.add(id);
        pending.push(item);
    }
    return {pending, rejected};
}

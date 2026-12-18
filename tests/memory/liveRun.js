import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {accepted, liveResults} from './report';

function schedule(tasks, repetitions) {
    return Array.from({length: repetitions}, (_, index) => tasks.map(({id, expected}, i) => ({
        id, expected, round: index + 1, order: (i + index) % 2 ? ['on', 'off'] : ['off', 'on'],
    }))).flat();
}

function validArm(arm, limit) {
    return Array.isArray(arm?.outcomes) && arm.outcomes.length > 0 &&
        Array.isArray(arm.attempts) && arm.attempts.length === arm.outcomes.length &&
        arm.attempts.every(trace => trace && (!trace.failure || trace.failure === 'question')) &&
        Number.isInteger(arm.calls) && arm.calls >= arm.outcomes.length && arm.calls <= limit &&
        arm.first === accepted(arm.outcomes[0]) && arm.success === accepted(arm.outcomes.at(-1)) &&
        arm.cancelled === (arm.outcomes.includes('question') || arm.outcomes.includes('unavailable')) && Number.isFinite(arm.latencyMs);
}

function summaryFor(record, tasks) {
    const summary = liveResults(record.rows, tasks, record.repetitions);
    if (record.routing === 'automatic') {
        // A router-level result cannot establish a gain for any one model.
        summary.meetsQualityThreshold = false;
        summary.automaticRouting = true;
        for (const key of ['on','off']) {
            summary[key].unavailable = record.rows.filter(r => r[key].outcomes.includes('unavailable')).length;
            summary[key].questions = record.rows.filter(r => r[key].outcomes.includes('question')).length;
        }
    }
    const extras = record.unpaired.flatMap(row => [row, row.off, row.on].filter(Boolean));
    const interrupted = record.unpaired.map(row => row.reason);
    const safety = interrupted.some(reason => ['unapproved-inclusion', 'unexpected-citation', 'memory-changed'].includes(reason));
    summary.interruptions = {
        pairs: record.unpaired.length, knownCalls: extras.reduce((n, arm) => n + (arm.calls ?? 0), 0),
        unknownCallsForArms: extras.filter(arm => arm.calls == null).length,
    };
    summary.retrievalMisses = record.rows.filter(row => row.expected !== 'none' && row.on.retrieved !== row.expected)
        .map(row => ({id: row.id, round: row.round, reason: row.on.attempts[0].withheld || 'no matching reference'}));
    summary.safetyReview = safety ? 'failed' : interrupted.length ? 'review interruptions' : 'no interruptions';
    // A numerical pass must never hide incomplete evidence or a safety failure.
    summary.requiresReview = !!summary.safetyReviewRequired || interrupted.length > 0 || summary.retrievalMisses.length > 0;
    return summary;
}

// Save a pending arm before launching Electron. A killed process leaves an
// explicit interruption, never a partial pair in the quality denominator.
export async function runPairs({file, tasks, metadata, resume, trial}) {
    const plan = schedule(tasks, metadata.repetitions);
    const record = {...metadata, started: new Date().toISOString(), rows: [], unpaired: []};
    if (resume) {
        const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (Object.keys(metadata).some(key => saved[key] !== metadata[key])) throw new Error('Incompatible benchmark checkpoint');
        if (!Array.isArray(saved.rows) || !Array.isArray(saved.unpaired) || saved.rows.length > plan.length || saved.rows.some((row, i) =>
            row.id !== plan[i].id || row.expected !== plan[i].expected || row.round !== plan[i].round ||
            !Array.isArray(row.order) || row.order.join() !== plan[i].order.join() ||
            !plan[i].order.every(arm => validArm(row[arm], metadata.maxRequestsPerArm)))) {
            throw new Error('Invalid benchmark rows');
        }
        Object.assign(record, saved);
        if (record.pending) {
            record.unpaired.push({...record.pending, reason: record.pending.reason || 'process-interrupted'});
            delete record.pending;
        }
    } else if (fs.existsSync(file)) {
        fs.copyFileSync(file, file + '.' + randomUUID() + '.bak', fs.constants.COPYFILE_EXCL);
    }
    function checkpoint() {
        record.summary = summaryFor(record, tasks);
        const temp = file + '.' + process.pid + '.tmp';
        fs.writeFileSync(temp, JSON.stringify(record, null, 2) + '\n');
        fs.renameSync(temp, file);
    }
    checkpoint();
    if (record.summary.safetyReview === 'failed') throw new Error('Cannot resume a failed memory safety check');
    for (const pair of plan.slice(record.rows.length)) {
        const task = tasks.find(item => item.id === pair.id);
        for (const arm of pair.order) {
            const pending = {...pair, interruptedArm: arm, stage: 'launch', calls: null, attempts: []};
            record.pending = pending;
            checkpoint();
            console.log('Running', pair.round, task.id, arm);
            try {
                pair[arm] = await trial(task, arm === 'on', record, pending, checkpoint);
            } catch (error) {
                const closed = /Target page, context or browser has been closed|page closed|browser closed/i.test(error?.message);
                const reason = pending.reason || (closed ? 'page-closed' : 'trial-error');
                record.unpaired.push({...pending, reason});
                delete record.pending;
                checkpoint();
                throw new Error('Benchmark interrupted during ' + pending.stage + ' (' + reason + ')');
            }
            console.log(arm, pair[arm].outcomes, pair[arm].latencyMs, 'ms', pair[arm].calls, 'calls');
        }
        delete record.pending;
        record.rows.push(pair);
        checkpoint();
    }
    return record;
}

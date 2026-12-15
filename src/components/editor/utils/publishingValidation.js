import {publishingOwner} from './publishingIntent';

// Compare findings as a multiset. Line numbers move during edits and a
// new error must not be traded for a different error with the same count.
function additionalErrors(before, after) {
    const remaining = new Map();
    const key = error => error.replace(/:\d+:\d+:/, ':');
    for (const error of before) remaining.set(key(error), (remaining.get(key(error)) || 0) + 1);
    return after.filter(error => {
        const count = remaining.get(key(error));
        if (!count) return true;
        remaining.set(key(error), count - 1);
        return false;
    });
}

export async function readPublishingReport(files, check) {
    try {
        const report = await check?.(files);
        if (Array.isArray(report?.errors) && report.valid === (report.errors.length === 0)
            && report.errors.every(value => typeof value === 'string')) return report;
    } catch {
        // An interrupted IPC request cannot authorize an edit.
    }
    throw new Error('Registry source check unavailable. No AI changes were applied.');
}

export async function validatePublishingChange(before, after, check, newPlugin = false) {
    const report = await readPublishingReport(after, check);
    if (report.valid) return {errors: [], status: 'passed', detail: 'Local registry source check passed. Signing and server checks were not run.'};
    const detail = 'Registry publishing check failed:\n' + report.errors.join('\n');
    if (!newPlugin && before.some(file => file.path === '/package.json')) {
        const baseline = await readPublishingReport(before, check);
        if (!baseline.valid && !additionalErrors(baseline.errors, report.errors).length) {
            return {errors: [], status: 'failed', detail};
        }
    }
    const errors = report.errors.map(message => {
        const owner = publishingOwner(message);
        return owner && after.some(file => file.path === owner) ? owner + ': ' + message : message;
    });
    return {errors, status: 'failed', detail};
}

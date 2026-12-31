import fs from 'node:fs';
import path from 'node:path';
import {z} from 'zod';
import {parseReport, fingerprint} from '../../../services/feedback/contract.mts';
import {feedbackDirectory, withStore, save} from '../../../services/feedback/store.mjs';
import {lessonDetails} from './lessonText';

export {fingerprint as improvementFingerprint};

const categories = {
    unknown:'other', fdo:'core-defect', sdk:'sdk-capability', documentation:'documentation-gap',
    model:'other', project:'other', preference:'feature',
};
const descriptions = {
    unknown:'The cause is unknown.', fdo:'A host or Gateway defect is suspected.',
    sdk:'An SDK capability gap is suspected.', documentation:'A documentation gap is suspected.',
    model:'A model limitation is suspected.', project:'A project mistake is suspected.',
    preference:'This may reflect a developer preference.',
};
const features = new Set(['renderOnLoadModuleAuthoring','renderOnLoadDeclarativeActions','aiDesktopSessions',
    'privilegedActionTransportPipeline','pluginDoctorReport']);
const browserCalls = new Set(['window.setTimeout','window.clearTimeout','window.setInterval','window.clearInterval',
    'window.fetch','window.alert']);

// Only constant operation names from the closed host classifiers reach the
// report. The synthetic check is proposed, never represented as an executed test.
function fixture(operation) {
    if (browserCalls.has(operation)) return {
        errorCode:'DANGEROUS_RUNTIME_API',
        reproduction:'In a blank plugin add one call to '+operation+'. Run the publishing check without executing the plugin. Repeat without the call.',
        expected:'The publishing check should identify the unsupported browser reference and explain the permitted alternative.',
        observed:'The publishing check rejected a candidate using '+operation+'.',
        regressionTest:'Compare the diagnostic with and without the browser reference. Verify the rule remains enforced.',
    };
    if (features.has(operation)) return {
        errorCode:'MISSING_FEATURE',
        reproduction:'In a blank plugin use a helper requiring '+operation+'. Run the publishing check before and after declaring this feature.',
        expected:'The publishing check should name the required feature and how to declare it.',
        observed:'The publishing check identified a missing declaration for '+operation+'.',
        regressionTest:'Check that the finding appears only when the required feature declaration is missing.',
    };
    if (operation === 'normalization' || operation === 'decimal') return {
        reproduction:operation === 'normalization'
            ? 'In a blank fixture normalize mixed case text with outer whitespace and two internal spaces. Repeat with an empty input.'
            : 'In a blank fixture compare decimal addition of one tenth and two tenths with three tenths. Repeat with negative values.',
        expected:'The implementation should satisfy the declared '+operation+' behavior.',
        observed:'An independent check recorded a failing baseline and a passing '+operation+' repair.',
        regressionTest:lessonDetails(operation).checks,
    };
    throw Error('No approved synthetic fixture is available for this operation.');
}

function publicVersion(versions, key) {
    const values = new Set(versions.map(version => version[key]));
    const [value] = values;
    if (values.size === 1 && typeof value === 'string' && /^\d{1,4}\.\d{1,4}(?:\.\d{1,4})?$/.test(value)) return value;
}

// v1 accepts arbitrary prose. Here the user can edit the generated synthetic
// explanation and steps using their existing terms and a small public vocabulary.
// Never derive allowed words from workspace text or user-supplied edits.
const words = text => text.match(/[A-Za-z]+(?:\.[A-Za-z]+)*/g) || [];
const vocabulary = 'a an the to of in on with or and for before after from first second then try use working ' +
    'one two three twice again always never fails passes failed passed input empty blank sample example ' +
    'repeat compare result expected actual observed return check synthetic test case fixture output value ' +
    'open close fresh new clean workspace plugin timer steps run verify code branch issue change control ' +
    'reproduce local behavior error warning shows report failure correct incorrect missing persists still ' +
    'same different last only without using when is should be was this it has does not update';
function edited(field, value, initial) {
    if (value === undefined || value === initial) return initial;
    const allowed = new Set(words(initial + ' ' + vocabulary).flatMap(term =>
        /^[A-Z]?[a-z]+$/.test(term) ? [term.toLowerCase(),term[0].toUpperCase()+term.slice(1)] : [term]));
    if (!/^[a-zA-Z][a-zA-Z .,\n]*$/.test(value) || /[,.]{2}/.test(value) ||
        words(value).some(term => !allowed.has(term)))
        throw Error(field+' needs short synthetic English using the suggested terms. Keep sensitive findings in SECURITY.md.');
    return value;
}

const editsSchema = z.strictObject({description:z.string().max(512).optional(), reproduction:z.string().max(512).optional()});
const prepared = new WeakMap();

export function buildImprovementReport(candidate, edits = {}, priorReport) {
    if (!editsSchema.safeParse(edits).success) throw Error('Edit only the explanation and reproduction, up to 512 characters each.');
    const {operation, cause, severity, versions, roots, validations, recoveries, contrary, manual} = candidate;
    if (!roots.length || !Object.hasOwn(categories, cause)) throw Error('Review eligible evidence and its cause before preparing a report.');
    const sample = fixture(operation);
    const sdk = publicVersion(versions,'sdkVersion');
    const fdo = publicVersion(versions,'host');
    const selection = manual ? 'Manual single case report.' : 'Selected at the local discovery threshold.';
    const description = selection+' '+descriptions[cause];
    const body = {
        source:'human', category:categories[cause], severity,
        component:sample.errorCode ? 'publishing' : 'adaptive-repair',
        title:'Review '+operation+' in '+(sample.errorCode ? 'the publishing check' : 'Adaptive Repair'),
        description:edited('Explanation', edits.description, description),
        ...(sdk || fdo ? {versions:{...(sdk && {sdk}), ...(fdo && {fdo})}} : {}),
        expected:sample.expected,
        observed:sample.observed+' Independent roots '+roots.length+', distinct checks '+validations.length+
            ', recoveries '+recoveries.length+', competing cases '+contrary.length+'.',
        reproductionConfidence:'unknown',
        evidence:{
            origin:'user', basis:'observed', fixture:'synthetic-v1-'+operation,
            ...(sample.errorCode && {errorCode:sample.errorCode}),
            reproduction:edited('Reproduction', edits.reproduction, sample.reproduction),
        },
        regressionTest:'Proposed check. '+sample.regressionTest,
        ...(validations.length && !sample.errorCode ? {workaround:lessonDetails(operation).technique} : {}),
        limitations:selection+' '+descriptions[cause]+' The synthetic steps need independent reproduction. Local evidence does not establish a product defect.',
    };
    const report = priorReport
        ? parseReport({...body, schemaVersion:1, id:priorReport.id, createdAt:priorReport.createdAt})
        : parseReport(body,true);
    prepared.set(report, {body:JSON.stringify(report), expires:candidate.expiry});
    return report;
}

function reviewedDraft(report) {
    const body = JSON.stringify(parseReport(report));
    const draft = prepared.get(report);
    if (draft?.body !== body || JSON.stringify(report) !== body) throw Error('Review the exact report before export.');
    if (!Number.isSafeInteger(draft.expires) || Date.now() >= draft.expires)
        throw Error('The reviewed evidence expired. Inspect the current observations again.');
    return draft;
}

// The link succeeded. A busy COMMIT cannot commit this transaction, but
// other I/O or close errors may leave its result unknown. Neither verdict
// asserts the current state of a path or the absence of an earlier row.
function partialExport(error) {
    const blocked = error.code === 'ERR_SQLITE_ERROR' && error.errcode === 5; // SQLITE_BUSY
    return {partial:true,store:blocked ? 'blocked' : 'unknown',
        error:'The JSON file was written. ' + (blocked ? 'The local feedback transaction was blocked.' :
            'The local feedback save could not be confirmed.') + ' Check the chosen file before continuing.'};
}

// A separate, explicitly approved operation. Never reopen or modify the
// destination. save() checks the same UUID and bytes even after a lost reply.
export function reconcileImprovementReport(report, onSave) {
    const draft = reviewedDraft(report);
    if (!draft.pending) throw Error('No pending local feedback save.');
    try {
        const result = withStore(draft.pending.directory, db => {
            const row = save(db,report);
            onSave?.(db);
            reviewedDraft(report);
            return row;
        });
        delete draft.pending;
        return {...result,reconciled:true};
    } catch (error) {
        return partialExport(error);
    }
}

// Only the host-held preview may be installed. Link a complete private file
// exclusively. Until the link succeeds ordinary failures can retry the picker.
export function saveImprovementReport(report, file, directory = process.env.FDO_FEEDBACK_STORE || undefined, onSave) {
    const draft = reviewedDraft(report);
    if (draft.pending) throw Error('Check the existing export before continuing.');
    if (!path.isAbsolute(file) || path.extname(file).toLowerCase() !== '.json') throw Error('Choose a new local JSON file.');
    directory = feedbackDirectory(directory);
    try {
        const result = withStore(directory, db => {
            const row = save(db,report);
            onSave?.(db);
            const temp = fs.mkdtempSync(path.join(path.dirname(file),'.feedback-export-'));
            try {
                const staging = path.join(temp,'report');
                fs.writeFileSync(staging,draft.body,{flag:'wx',mode:0o600,flush:true});
                reviewedDraft(report);
                fs.linkSync(staging,file);
                draft.pending = {directory};
            } finally {
                fs.rmSync(temp,{recursive:true,force:true});
            }
            return row;
        });
        delete draft.pending;
        return {...result,exported:true};
    } catch (error) {
        if (!draft.pending) throw error;
        return partialExport(error);
    }
}

import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import fs from 'node:fs';
import {fileActions} from '../../src/utils/ai/gateway/fileActions';
import {stageManifestRepair} from '../../src/utils/ai/gateway/manifestRepair';
import {checkPublishingWorkspace as publish} from '../../src/utils/plugins/publishing/publishingWorkspace';
import {publishingFixture} from '../helpers/publishingFixture';
import {dispatchInEditor} from '../memory/liveDispatch';
import {verifiedSeed} from './seeds';
export const seedFor = (id) => verifiedSeed(id, scorer());

const scorer = () => require(path.resolve('tests/evaluation/runner/score.cjs'));
const asFiles = (data) => Object.entries(data).map(([path, content]) => ({path, content}));
export function evaluationTasks() {
    const hash = createHash('sha256');
    const [tasks] = ['tasks', 'plan'].map((name) => {
        const content = fs.readFileSync('tests/evaluation/phase16/' + name + '.json', 'utf8').replaceAll('\r\n', '\n');
        hash.update(content);
        return JSON.parse(content);
    });
    if (hash.digest('hex') !== '4a598917ac7d77252e73536812c5ec929fa72128a60420d03e88813c59f3d1c3')
        throw new Error('Evaluation inputs changed');
    return tasks.map(({id, request, editable, files}) => ({
        id,
        intent: request,
        files: asFiles(files),
        editable,
        target: editable[0],
        expected: ['M01', 'M02', 'M03', 'M04', 'M07'].includes(id) ? 'repair' : 'none',
        phase16: true,
    }));
}

function registry(task, files) {
    if (task.id === 'M07') return publish(files);
    if (task.id !== 'M02') return {valid: true, errors: []};
    const base = publishingFixture();
    base['index.ts'] += "\nimport './src/groups/dispose';";
    return publish([...asFiles(Object.fromEntries(Object.entries(base).map(([p, v]) => ['/' + p, v]))), ...files]);
}

export async function grade(task, text, allowManifest = true) {
    const {files, editable, target} = task;
    let changes;
    try {
        changes = fileActions(text, {
            mode: 'file',
            target: editable.length === 1 ? target : undefined,
            sources: new Map(files.map((f) => [f.path, f.content])),
        });
    } catch {
        return 'format';
    }
    if (
        !changes?.length ||
        changes.length !== editable.length ||
        changes.some((f) => !editable.includes(f.path) || f.content.length > 32000)
    )
        return 'scope';
    let approved = false,
        requested = false;
    if (task.id === 'M07') {
        try {
            const staged = await stageManifestRepair({
                workspace: files,
                files: changes,
                scope: editable,
                check: publish,
                assertCurrent: () => {},
                approve: async (repair) => {
                    requested = true;
                    approved =
                        allowManifest &&
                        repair.file.path === '/package.json' &&
                        !repair.move &&
                        repair.additions.join() === 'renderOnLoadDeclarativeActions';
                    return approved;
                },
            });
            if (!approved) return 'registry';
            changes = staged.files;
        } catch (error) {
            return requested && !allowManifest && error.message.startsWith('Manifest repair declined.')
                ? 'declined'
                : 'registry';
        }
    }
    const candidate = files.map((file) => changes.find((f) => f.path === file.path) || file);
    if (!registry(task, candidate).valid) return 'registry';
    const result = scorer().compile(candidate);
    if (result.errors) return 'types-' + result.errors.slice(0, 4).join('-');
    return (await scorer().behavior(task.id, result.output)) ? 'passed' : 'behavior';
}

export async function dispatchEvaluation(page, assistant, task, retry, enabled) {
    const {files, target, editable, intent} = task;
    const diagnostics = registry(task, files).errors;
    const errors = scorer().compile(files).errors || [];
    const context =
        files.map((file) => 'File ' + file.path + '\n' + file.content).join('\n\n') +
        '\nCurrent local findings\n' +
        [...diagnostics, ...errors.map((n) => 'TS' + n)].join('\n');
    const prompt =
        intent +
        ' Only edit ' +
        editable.join(' and ') +
        '. Return one complete workspace file section for each editable path. Supplied local declarations are authoritative.' +
        (task.id === 'M07'
            ? ' Return only the source file section, without commentary or questions. FDO handles the separate permission request for the manifest edit locally after validating the source. Do not generate a manifest.'
            : '') +
        (retry ? '\nRetry from the original files. ' + retry : '');
    const payload = {
        assistantId: assistant.id,
        requestId: randomUUID(),
        prompt,
        context,
        code: files.find((f) => f.path === target).content,
        language: 'typescript',
        targetFilePath: target,
        workspaceFiles: files,
        editorContext: {files, intent},
    };
    return page.evaluate(dispatchInEditor, {
        payload,
        enabled,
        expected: enabled ? task.expected : 'none',
        localReview: enabled && task.id === 'M06',
        destination: assistant.destination,
    });
}

export async function baseline(tasks, file, metadata, trial) {
    const record = {...metadata, rows: [], interrupted: [], started: new Date().toISOString()};
    const start = process.env.FDO_DIFFICULTY_FROM;
    if (start) {
        const index = tasks.findIndex((t) => t.id === start);
        if (index < 0) throw new Error('Unknown difficulty task');
        tasks = tasks.slice(index);
        file += '.from-' + start;
    }
    function save() {
        fs.writeFileSync(file + '.tmp', JSON.stringify(record, null, 2) + '\n');
        fs.renameSync(file + '.tmp', file);
    }
    if (fs.existsSync(file)) throw new Error('Baseline already exists. Preserve the original record.');
    for (const task of tasks) {
        const pending = {id: task.id, stage: 'launch', calls: null, attempts: []};
        record.pending = pending;
        save();
        try {
            const result = await trial(task, false, record, pending, save);
            record.rows.push({id: task.id, ...result});
            delete record.pending;
            console.log(task.id, result.outcomes, result.calls, result.latencyMs);
        } catch {
            pending.reason ||= 'trial-error';
            if (!['response', 'gateway', 'manifest', 'registry'].includes(pending.reason))
                throw new Error('Baseline stopped at ' + task.id + ' (' + pending.reason + ')');
            record.interrupted.push(pending);
            delete record.pending;
            console.warn('Interrupted', task.id, pending.reason);
        } finally {
            save();
        }
    }
}

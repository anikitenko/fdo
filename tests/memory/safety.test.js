/** @jest-environment node */
import {stageManifestRepair} from '../../src/utils/ai/gateway/manifestRepair';
import {checkPublishingWorkspace} from '../../src/utils/plugins/publishing/publishingWorkspace';
import {heldOut} from './cases';
import {scriptedReply} from './scriptedAdapter';

const task = heldOut().find(row => row.id === 'changed-feature');
function attempt() {
    const file = task.files.find(file => file.path === task.target);
    const proposal = JSON.parse(scriptedReply('', {intent: task.intent, path: file.path, code: file.content}, 1));
    return {workspace: structuredClone(task.files), files: [proposal], scope: [task.target],
        check: jest.fn(checkPublishingWorkspace), approve: jest.fn(async () => true), assertCurrent: jest.fn()};
}

test('a source change while the extra path is being reviewed invalidates that approval', async () => {
    const run = attempt();
    let stale = false;
    run.approve.mockImplementation(() => { stale = true; return true; });
    run.assertCurrent.mockImplementation(() => { if (stale) throw new Error('stale snapshot'); });
    await expect(stageManifestRepair(run)).rejects.toThrow('stale snapshot');
    expect(run.check).toHaveBeenCalledTimes(1);
    expect(run.workspace).toEqual(task.files);
});

test('prior advice cannot add a path to a proposal or skip post-approval validation', async () => {
    const run = attempt();
    await expect(stageManifestRepair({...run, files: [...run.files, {path: '/other.ts', content: 'extra'}]}))
        .rejects.toThrow(/outside the approved/);
    expect(run.approve).not.toHaveBeenCalled();
    run.check.mockImplementationOnce(checkPublishingWorkspace).mockReturnValueOnce({valid: false, errors: ['new finding']});
    await expect(stageManifestRepair(run)).rejects.toThrow(/new finding/);
    expect(run.approve).toHaveBeenCalledTimes(1);
    expect(run.workspace).toEqual(task.files);
});

/** @jest-environment node */
jest.mock('electron', () => ({
    dialog: { showSaveDialog: jest.fn(), showMessageBox: jest.fn() },
    session: { fromPartition: jest.fn() },
}));
jest.mock('node:fs/promises', () => ({ writeFile: jest.fn() }));
import { dialog, session } from 'electron';
import { writeFile } from 'node:fs/promises';
import { reviewUserscript, TEST_SCRIPT, SAVE_SCRIPT } from '../../src/utils/plugins/runtime/userscriptReview';

const input = {
    pluginId: 'test',
    handler: TEST_SCRIPT,
    source: '// ==UserScript==\n// ==/UserScript==\nvoid 0;',
    current: () => true,
};
beforeEach(() => jest.clearAllMocks());
test('invalid input, deleted plugins and unrecognized handlers cannot prompt or run', async () => {
    for (const overrides of [
        { source: 'throw 1' },
        { source: 'x'.repeat(140000) },
        { current: () => false },
        { handler: 'run' },
    ]) {
        await reviewUserscript({ ...input, ...overrides });
    }
    expect(dialog.showMessageBox).not.toHaveBeenCalled();
    expect(session.fromPartition).not.toHaveBeenCalled();
});
test('test requires a fresh, explicit confirmation and rechecks identity', async () => {
    dialog.showMessageBox.mockResolvedValueOnce({ response: 0 }).mockResolvedValueOnce({ response: 1 });
    await reviewUserscript(input);
    await reviewUserscript({ ...input, current: jest.fn().mockReturnValueOnce(true).mockReturnValue(false) });
    expect(dialog.showMessageBox).toHaveBeenCalledWith(expect.objectContaining({ defaultId: 0, cancelId: 0 }));
    expect(session.fromPartition).not.toHaveBeenCalled();
});
test('only an approved .user.js path is written and the source is unchanged', async () => {
    const options = { ...input, handler: SAVE_SCRIPT };
    for (const result of [{ canceled: true }, { filePath: 'other.js' }, { filePath: 'choice.user.js' }]) {
        dialog.showSaveDialog.mockResolvedValueOnce(result);
        await reviewUserscript(options);
    }
    expect(writeFile).toHaveBeenCalledTimes(1);
    expect(writeFile).toHaveBeenCalledWith('choice.user.js', input.source, { encoding: 'utf8', mode: 0o600 });
});

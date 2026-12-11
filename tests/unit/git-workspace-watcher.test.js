/** @jest-environment node */
const fs = require('node:fs');

test('continuous disk edits reach the editor and closing drops pending notifications', () => {
    jest.useFakeTimers();
    const close = jest.fn();
    const watch = jest.spyOn(fs, 'watch').mockReturnValue({ on: jest.fn(), close });
    try {
        jest.isolateModules(() => {
            const { watchWorkspace } = require('../../src/utils/git/workspace/source.cjs');
            const notify = jest.fn();
            const watcher = watchWorkspace(notify);
            watcher.update(['/project'], null);
            const change = watch.mock.calls[0][2];
            change('change', 'index.ts');
            jest.advanceTimersByTime(100);
            change('change', 'render.tsx');
            jest.advanceTimersByTime(80);
            expect(notify).toHaveBeenCalledWith(['file:index.ts', 'file:render.tsx']);
            change('change', 'index.ts');
            watcher.close();
            jest.runOnlyPendingTimers();
            expect(notify).toHaveBeenCalledTimes(1);
            expect(close).toHaveBeenCalledTimes(1);
        });
    } finally {
        watch.mockRestore();
        jest.useRealTimers();
    }
});

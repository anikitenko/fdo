import {applyAiWorkspaceFiles} from './applyAiWorkspaceFiles';
import {filterUnrequestedPluginGuideFiles} from './aiCodingAgentEditGuards';

const stale = 'The proposal, evidence or editor changed. Review a fresh proposal.';

// A proposal is a single explicit, local edit. It never enters AI generation,
// automatic repair capture, skill installation or assistant settings.
export async function applyGuidance({proposal, approvedPath, editor, refresh, current}) {
    const {path, destination, reverse, delta} = proposal;
    if (!current() || !delta || proposal.draftOnly || approvedPath !== path ||
        (destination === 'plugin' ? path !== '/SKILL.md' || !proposal.criteria :
            destination !== 'workspace' || path !== '/AGENTS.md')) throw new Error(stale);
    const before = editor.getFiles();
    const target = before.find(file => file.path === path);
    if (!target || (reverse && !target.content.endsWith(delta))) throw new Error(stale);
    const content = reverse ? target.content.slice(0, -delta.length) : target.content + delta;
    const files = [{path, content}];
    const {blockedPaths} = filterUnrequestedPluginGuideFiles(files, before, '', [approvedPath]);
    if (blockedPaths.length) throw new Error(stale);
    const assertCurrent = () => { if (!current()) throw new Error(stale); };
    const recheck = async () => {
        assertCurrent();
        const fresh = await refresh();
        assertCurrent();
        if (JSON.stringify(fresh) !== JSON.stringify(proposal)) throw new Error(stale);
    };
    await recheck();
    if (!await editor.validate(files, before, assertCurrent)) {
        throw new Error('Workspace validation or plugin tests failed. No guidance was applied.');
    }
    await recheck();
    const point = editor.checkpoint();
    if (!point || point.error) throw new Error('Could not create a restore point. No guidance was applied.');
    applyAiWorkspaceFiles({files, existingFiles: before, assertScope: editor.assertScope,
        write: (name, value) => {
            editor.write(name, value);
            if (editor.getFiles().find(file => file.path === name)?.content !== value) throw new Error('Editor write failed.');
        }});
    return point.version;
}

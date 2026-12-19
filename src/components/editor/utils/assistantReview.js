import {parseAiWorkspacePlanResponse} from './aiCodingAgentPlanResponse';
import {parseAiSearchReplaceResponse, applyAiSearchReplaceBlocks} from './aiCodingAgentSearchReplace';

// A read-only preview. The normal apply pipeline independently parses, checks
// scope, validates the candidate and creates the restore point.
export function previewChanges(text, baseline, target) {
    if (!baseline || !text) return [];
    const before = new Map(JSON.parse(baseline).map(({path, content}) => [path, content]));
    const patch = parseAiSearchReplaceResponse(text);
    const plan = parseAiWorkspacePlanResponse(text);
    if (patch.invalidPaths.length || plan.invalidPaths.length) return [];
    try {
        const files = patch.blocks.length ? [...new Set(patch.blocks.map(block => block.filePath || target))].map(path => {
            if (!before.has(path)) throw new Error('Missing source');
            const blocks = patch.blocks.filter(block => (block.filePath || target) === path);
            return {path, content: applyAiSearchReplaceBlocks(before.get(path), blocks)};
        }) : plan.files;
        return files.filter(file => before.get(file.path) !== file.content)
            .map(file => ({...file, before: before.get(file.path) || ''}));
    } catch {return [];}
}

// Show the entire changed region with two lines of context on each side.
// Bound work to the number of lines, even for a generated replacement file.
export function changedRegion(before, after) {
    const lines = text => text ? text.split('\n') : [];
    const a = lines(before), b = lines(after);
    let start = 0, endA = a.length, endB = b.length;
    while (start < Math.min(endA, endB) && a[start] === b[start]) start++;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {endA--; endB--;}
    return [
        ...a.slice(Math.max(0, start - 2), start).map(line => ['same', '  ' + line]),
        ...a.slice(start, endA).map(line => ['remove', '− ' + line]),
        ...b.slice(start, endB).map(line => ['add', '+ ' + line]),
        ...b.slice(endB, endB + 2).map(line => ['same', '  ' + line]),
    ];
}

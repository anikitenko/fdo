// Apply only the coordinates and context supplied by the provider. A diff
// cannot create, rename or delete a file, or search for a similar hunk.
export function unifiedDiff(text, readSource) {
    const lines = text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
    const files = [];
    let i = 0;
    function requireMatch(ok) {
        if (!ok) throw new Error('Incomplete, conflicting or stale unified diff at line ' + (i + 1));
    }
    while (i < lines.length) {
        const git = /^diff --git a\/(\S+) b\/(\S+)$/.exec(lines[i]);
        if (git) {
            i++;
            if (/^index [0-9a-f]+\.\.[0-9a-f]+(?: \d+)?$/.test(lines[i])) i++;
        }
        const old = /^--- (?:a)?(\/\S+)$/.exec(lines[i++]);
        const next = /^\+\+\+ (?:b)?(\/\S+)$/.exec(lines[i++]);
        requireMatch(old && next && old[1] === next[1] &&
            (!git || (git[1] === git[2] && '/' + git[1] === old[1])));
        const path = old[1];
        const source = readSource(path);
        const original = source.match(/[^\n]*\n|[^\n]+$/g) || [];
        const newline = source.includes('\r\n') ? '\r\n' : '\n';
        const result = [];
        let cursor = 0;
        let lastStart = -1;
        while (lines[i]?.startsWith('@@')) {
            const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: .*)?$/.exec(lines[i++]);
            requireMatch(header);
            const [, oldLine, removed = '1', newLine, added = '1'] = header;
            const start = Number(oldLine) - (Number(removed) ? 1 : 0);
            const end = start + Number(removed);
            requireMatch(start > lastStart && start >= cursor && end <= original.length);
            lastStart = start;
            while (cursor < start) result.push(original[cursor++]);
            requireMatch(result.length === Number(newLine) - (Number(added) ? 1 : 0));
            const outputEnd = result.length + Number(added);
            let changed = false;
            while (cursor < end || result.length < outputEnd) {
                const line = lines[i++];
                requireMatch(/^[ +\-]/.test(line));
                const marker = lines[i] === '\\ No newline at end of file';
                if (marker) i++;
                const value = line.slice(1) + (marker ? '' : newline);
                if (line[0] !== '+') {
                    requireMatch(cursor < end && original[cursor++] === value);
                }
                if (line[0] !== '-') {
                    requireMatch(result.length < outputEnd);
                    result.push(value);
                }
                if (line[0] !== ' ') changed = true;
            }
            requireMatch(changed);
        }
        requireMatch(lastStart >= 0);
        while (cursor < original.length) result.push(original[cursor++]);
        requireMatch(result.every((line, index) => index === result.length - 1 || line.endsWith('\n')));
        files.push({path, content: result.join('')});
    }
    return files;
}

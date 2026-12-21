export function fingerprintText(value) {
    const text = String(value ?? '');
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, '0') + ':' + text.length;
}

export function fingerprintWorkspaceFiles(files = []) {
    return fingerprintText(JSON.stringify((files || [])
        .map(file => [file.path, file.content])
        .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    ));
}

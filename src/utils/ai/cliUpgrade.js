// Only offer fixed commands for identifiable installations. A local project
// dependency or a standalone binary must not trigger a global install hint.
export function cliUpgradeCommand(provider, entrypoint, platform = process.platform) {
    const path = String(entrypoint || '').replaceAll('\\', '/');
    const gemini = provider === 'gemini-cli';
    if (!gemini && provider !== 'codex-cli') return;
    if (platform !== 'win32') {
        if (gemini && /\/Cellar\/gemini-cli\//.test(path)) return 'brew upgrade gemini-cli';
        if (!gemini && /\/Caskroom\/codex\//.test(path)) return 'brew upgrade --cask codex';
    }
    const pkg = gemini ? '@google/gemini-cli' : '@openai/codex';
    const normalized = platform === 'win32' ? path.toLowerCase() : path;
    const prefix = normalized.split('/node_modules/' + pkg + '/');
    if (prefix.length !== 2) return;
    const global = platform === 'win32'
        ? /\/(?:npm|nodejs)$/.test(prefix[0])
        : /\/lib$/.test(prefix[0]);
    if (global) return 'npm install -g ' + pkg + '@latest';
}

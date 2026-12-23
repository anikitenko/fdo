// Keep paths out of shell commands. Only known installation layouts get an upgrade command.
const tools = {
    'gemini-cli': {name: 'gemini', pkg: '@google/gemini-cli'},
    'codex-cli': {name: 'codex', pkg: '@openai/codex'},
};

function windows(tool, path) {
    const prefix = path.toLowerCase().split('/node_modules/' + tool.pkg + '/');
    const npm = prefix.length === 2 && /\/(?:appdata\/roaming\/npm|program files(?: \(x86\))?\/nodejs)$/.test(prefix[0]);
    return {
        platform: 'Windows', shell: 'PowerShell',
        instruction: npm ? 'Open PowerShell in the Windows account that installed the CLI. Update the global npm package.'
            : 'Update the CLI with its Windows installer. Open a new PowerShell window to locate the updated launcher.',
        command: npm ? 'npm.cmd install -g ' + tool.pkg + '@latest' : undefined,
        locate: 'where.exe ' + tool.name,
        select: tool.name === 'gemini' ? 'Select the updated gemini.cmd or Gemini JavaScript entry point.'
            : 'Select the updated codex.exe or npm launcher.',
    };
}

function unixNpm(tool, path) {
    const prefix = path.split('/node_modules/' + tool.pkg + '/');
    if (prefix.length === 2 && /^(?:\/usr(?:\/local)?|\/opt\/homebrew|\/.*\/(?:\.nvm\/versions\/node\/[^/]+|\.npm-global|\.local))\/lib$/.test(prefix[0]))
        return 'npm install -g ' + tool.pkg + '@latest';
}

function macOS(tool, path) {
    let command;
    if (tool.name === 'gemini' && /^\/(?:opt\/homebrew|usr\/local)\/Cellar\/gemini-cli\//.test(path))
        command = 'brew upgrade gemini-cli';
    else if (tool.name === 'codex' && /^\/(?:opt\/homebrew|usr\/local)\/Caskroom\/codex\//.test(path))
        command = 'brew upgrade --cask codex';
    else command = unixNpm(tool, path);
    return {
        platform: 'macOS', shell: 'Terminal',
        instruction: command ? 'Open Terminal and update the CLI using ' + (command.startsWith('brew') ? 'Homebrew.' : 'npm.')
            : 'Use the original macOS installer to update the CLI. Open Terminal to locate the updated executable.',
        command, locate: 'command -v ' + tool.name,
        select: 'In the file picker, press ⌘⇧G and paste the updated executable path.',
    };
}

function linux(tool, path) {
    const command = tool.name === 'gemini' && path.startsWith('/home/linuxbrew/.linuxbrew/Cellar/gemini-cli/')
        ? 'brew upgrade gemini-cli' : unixNpm(tool, path);
    return {
        platform: 'Linux', shell: 'Terminal',
        instruction: command ? 'Open a terminal in the same Linux environment as FDO and update the CLI.'
            : 'Use your distribution’s package manager or the original installer to update the CLI. Locate it in the shell that runs FDO.',
        command, locate: 'command -v ' + tool.name,
        select: 'Select the updated executable in the file picker. If you use a Node version manager, check the active Node version first.',
    };
}

export function cliUpgradeGuide(provider, entrypoint, platform = process.platform) {
    if (!Object.hasOwn(tools, provider)) return;
    const tool = tools[provider];
    const path = String(entrypoint || '').replaceAll('\\', '/');
    switch (platform) {
        case 'win32': return windows(tool, path);
        case 'darwin': return macOS(tool, path);
        case 'linux': return linux(tool, path);
    }
}

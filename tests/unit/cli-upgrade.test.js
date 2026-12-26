import {cliUpgradeGuide} from '../../src/utils/ai/cliUpgrade';

test.each([
    ['darwin', 'codex-cli', '/usr/local/Caskroom/codex/1/codex', 'brew upgrade --cask codex'],
    ['win32', 'codex-cli', 'C:\\Users\\alex\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\bin\\codex.js', 'npm.cmd install -g @openai/codex@latest'],
    ['linux', 'codex-cli', '/work/app/node_modules/@openai/codex/bin/codex.js', undefined],
    ['win32', 'codex-cli', 'C:/Tools/codex.exe', undefined],
])('%s selects a fixed upgrade command for %s at %s', (platform, provider, path, expected) => {
    expect(cliUpgradeGuide(provider, path, platform)?.command).toBe(expected);
});

test.each([
    ['win32', 'Windows', 'PowerShell', 'where.exe'],
    ['linux', 'Linux', 'Terminal', 'command -v'],
    ['darwin', 'macOS', 'Terminal', 'command -v'],
])('%s has a separate recovery path for the Codex CLI', (platform, label, shell, locate) => {
    const guide = cliUpgradeGuide('codex-cli', '/unknown/location', platform);
    expect(guide).toMatchObject({platform: label, shell, locate: locate + ' codex'});
    expect(guide.command).toBeUndefined();
    expect(guide.instruction).toContain(label === 'Linux' ? 'distribution' : label);
});

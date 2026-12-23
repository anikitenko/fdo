import {cliUpgradeCommand} from '../../src/utils/ai/cliUpgrade';

test.each([
    ['darwin', 'gemini-cli', '/opt/homebrew/Cellar/gemini-cli/0.38.0/libexec/lib/node_modules/@google/gemini-cli/bundle/gemini.js', 'brew upgrade gemini-cli'],
    ['darwin', 'codex-cli', '/usr/local/Caskroom/codex/1/codex', 'brew upgrade --cask codex'],
    ['linux', 'gemini-cli', '/usr/local/lib/node_modules/@google/gemini-cli/index.js', 'npm install -g @google/gemini-cli@latest'],
    ['win32', 'codex-cli', 'C:\\Users\\alex\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\bin\\codex.js', 'npm install -g @openai/codex@latest'],
    ['win32', 'gemini-cli', 'C:/Program Files/nodejs/node_modules/@google/gemini-cli/index.js', 'npm install -g @google/gemini-cli@latest'],
    ['linux', 'codex-cli', '/work/app/node_modules/@openai/codex/bin/codex.js', undefined],
    ['darwin', 'gemini-cli', '/opt/homebrew/bin/gemini', undefined],
    ['win32', 'codex-cli', 'C:/Tools/codex.exe', undefined],
])('%s selects a fixed upgrade command for %s at %s', (platform, provider, path, expected) => {
    expect(cliUpgradeCommand(provider, path, platform)).toBe(expected);
});

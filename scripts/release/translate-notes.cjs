'use strict';

const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const run = promisify(execFile);

function releaseHighlights(body) {
    const section = body.split(/^## /m).find(part => /^What['’]s Changed\s*$/m.test(part.split('\n', 1)[0]));
    return (section ?? '').split('\n')
        .map(line => line.match(/^\s*[-*]\s+(.+)/)?.[1]?.split(/\s+by\s+@|\s+https:\/\//)[0]?.trim())
        .filter(Boolean)
        .slice(0, 3)
        .map(line => line.slice(0, 500));
}

async function translateText(text, language, runCommand = run) {
    const input = {Text: text, SourceLanguageCode: 'en', TargetLanguageCode: language};
    const {stdout} = await runCommand('aws', [
        'translate', 'translate-text', '--cli-input-json', JSON.stringify(input),
        '--output', 'json', '--no-cli-pager',
    ], {timeout: 15000, maxBuffer: 65536});
    const result = JSON.parse(stdout);
    if (result.TargetLanguageCode !== language || typeof result.TranslatedText !== 'string') return '';
    return result.TranslatedText.trim();
}

async function translateHighlights(body, {enabled, runCommand, warn = console.warn} = {}) {
    if (!enabled) return '';
    const source = releaseHighlights(body);
    if (!source.length) return '';

    const translations = {};
    await Promise.all(['uk', 'es'].map(async language => {
        try {
            const result = await Promise.all(source.map(text => translateText(text, language, runCommand)));
            if (!result.every(line => line.length > 0 && line.length <= 2000)) throw new Error();
            translations[language] = result;
        } catch {
            warn(`Amazon Translate did not return all release highlights for ${language}. The original notes are still available.`);
        }
    }));
    if (!Object.keys(translations).length) return '';
    const payload = Buffer.from(JSON.stringify({schemaVersion: 1, ...translations}), 'utf8').toString('base64');
    return `<!-- fdo-release-translations:${payload} -->`;
}

module.exports = {translateHighlights};

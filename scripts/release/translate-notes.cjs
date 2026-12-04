'use strict';

function releaseHighlights(body) {
    const section = body.split(/^## /m).find(part => /^What['’]s Changed\s*$/m.test(part.split('\n', 1)[0]));
    return (section ?? '').split('\n')
        .map(line => line.match(/^\s*[-*]\s+(.+)/)?.[1]?.split(/\s+by\s+@|\s+https:\/\//)[0]?.trim())
        .filter(Boolean)
        .slice(0, 3)
        .map(line => line.slice(0, 500));
}

async function translateHighlights(body, {key, fetcher = fetch, warn = console.warn} = {}) {
    if (!key) return '';
    const source = releaseHighlights(body);
    if (!source.length) return '';

    const host = key.endsWith(':fx') ? 'api-free.deepl.com' : 'api.deepl.com';
    const translations = {};
    await Promise.all(['uk', 'es'].map(async language => {
        try {
            const response = await fetcher(`https://${host}/v2/translate`, {
                method: 'POST',
                redirect: 'error',
                headers: {Authorization: `DeepL-Auth-Key ${key}`, 'Content-Type': 'application/json'},
                body: JSON.stringify({text: source, source_lang: 'EN', target_lang: language.toUpperCase()}),
                signal: AbortSignal.timeout(15000),
            });
            if (!response.ok) throw new Error();
            const result = (await response.json()).translations?.map(item => item.text?.trim());
            if (result?.length !== source.length || !result.every(line => typeof line === 'string' && line.length > 0 && line.length <= 2000)) {
                throw new Error();
            }
            translations[language] = result;
        } catch {
            warn(`Could not translate release highlights to ${language}. The original notes are still available.`);
        }
    }));
    if (!Object.keys(translations).length) return '';
    const payload = Buffer.from(JSON.stringify({schemaVersion: 1, ...translations}), 'utf8').toString('base64');
    return `<!-- fdo-release-translations:${payload} -->`;
}

module.exports = {translateHighlights};

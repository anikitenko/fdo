const locations = '170:17 426:17 429:32 479:53 484:46 587:17 618:36 675:35 715:41 798:41 930:56 1013:46 1169:52 1229:56 1290:27 1313:17 1314:17'.split(' ');
const lines = Array(1314).fill('');
lines[0] = "import {defineRenderOnLoadActions} from '@anikitenko/fdo-sdk';";
lines[1] = 'export const view = defineRenderOnLoadActions({handlers: {}, bindings: [], setup: () => {';
const findings = locations.map(location => {
    const [line, column] = location.split(':').map(Number);
    const platform = [479, 484, 715, 1013].includes(line);
    lines[line - 1] = ' '.repeat(column - 1) + (platform ? 'navigator.platform; // shortcut ' + line : 'window.clearTimeout(' + line + ');');
    return 'DANGEROUS_RUNTIME_API: view.ts:' + location + ': Reference to ' + (platform ? 'navigator' : 'window') + ' is forbidden.';
});
lines.push('}});');
const original = lines.join('\n');

module.exports = {locations, findings, lines, original};

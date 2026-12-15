/** @jest-environment jsdom */
import fs from 'node:fs';
import {PUBLISHING_FRONTEND_CALLS} from '../../src/utils/plugins/publishing/registryPolicy/typescript-security';

// Exercise the exact browser distributions shipped by webpack, including UMD
// globals. Only load reviewed host assets, never plugin files or remote scripts.
const bundles = {
    FontAwesome: 'src/assets/js/fa/fontawesome.min.js',
    Split: 'src/assets/js/split-grid.js',
    hljs: 'src/assets/js/hljs/highlight.min.js',
    Notyf: 'src/assets/js/notyf/notyf.min.js',
    goober: 'node_modules/goober/dist/goober.umd.js',
    ace: 'src/assets/js/ace/ace.js',
};

test.each(Object.entries(bundles))('shipped %s exposes each approved library entry point', (name, file) => {
    window.eval(fs.readFileSync(file, 'utf8'));
    const entries = PUBLISHING_FRONTEND_CALLS.filter(({path}) => path[0] === 'window' && path[1] === name);
    expect(entries.length).toBeGreaterThan(0);
    for (const {path} of entries) {
        expect(window).toHaveProperty(path.slice(1), expect.any(Function));
    }
});

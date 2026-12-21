'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const catalog = require('./catalog.json');
const {fileTypes, getIconForFile, getIconForFolder, getIconForOpenFolder} = require('./index.cjs');
const icons = require('./artwork.cjs');
const paths = require('./paths.cjs');

test('every registered type resolves from its own names or extensions without collisions', () => {
    assert.ok(fileTypes.length > 100);
    assert.equal(new Set(fileTypes).size, catalog.length);
    const names = new Set();
    for (const {id, names: fixed = [], extensions = []} of catalog) {
        if (id !== 'default') assert.ok(fixed.length + extensions.length > 0);
        const target = 'file_' + id + '.svg';
        assert.ok(icons.has(target));
        for (const name of [...fixed, ...extensions.map(suffix => 'example.' + suffix)]) {
            assert.ok(!names.has(name), name);
            names.add(name);
            assert.equal(getIconForFile('src/' + name), target, name);
            assert.equal(getIconForFile('C:\\project\\' + name.toUpperCase()), target, name);
        }
    }
});
test('handles special names, compound suffixes, folder state and arbitrary input', () => {
    for (const [name, id] of Object.entries({
        '.env.local':'env','README.md':'md','README.png':'image','tsconfig.build.json':'config',
        'vite.config.ts':'config','server.spec.mts':'test','Button.test.tsx':'test','index.d.ts':'types','Dockerfile.dev':'docker',
        'constructor':'default','__proto__':'default','something.unknown':'default',
    })) assert.equal(getIconForFile(name), 'file_' + id + '.svg');
    for (const name of ['src','dist','node_modules','docs','tests','images','.git','constructor','__proto__']) {
        const closed = getIconForFolder(name), open = getIconForOpenFolder(name);
        assert.ok(icons.has(closed) && icons.has(open));
        assert.notEqual(icons.get(closed), icons.get(open));
    }
});
test('logic and component siblings have different silhouettes even without color', () => {
    const shape = name => icons.get(getIconForFile(name)).match(/ d="[^"]+"/g);
    const [ts,tsx,js,jsx] = ['logic.ts','View.tsx','logic.js','View.jsx'].map(shape);
    assert.equal(new Set([ts,tsx,js,jsx].map(d => d.join(''))).size,4);
    // The component frame and detached diamond are shared, never the language mark.
    assert.deepEqual(tsx.slice(0,2),jsx.slice(0,2));
    for (const plain of [ts,js]) assert.ok(!plain.includes(tsx[1]));
});

test('all SVGs use local geometry and distinct marks', () => {
    const signatures = new Set();
    for (const [name,svg] of icons) {
        assert.match(svg,/viewBox="0 0 24 24"/);
        assert.doesNotMatch(svg,/<(?:script|text|image|foreignObject)|href=|url\(|undefined/i);
        // Color alone must never distinguish two file types.
        const signature = svg.replace(/<title>.*?<\/title>/,'').replace(/#[a-f0-9]{6}/gi, '');
        assert.ok(!signatures.has(signature),name);
        signatures.add(signature);
    }
    const types = fs.readFileSync(path.join(__dirname,'react.d.ts'),'utf8');
    for (const name of Object.keys(paths)) assert.ok(types.includes("'" + name + "'"));
});

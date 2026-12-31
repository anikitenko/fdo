/** @jest-environment node */
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('HtmlWebpackPlugin minifies HTML and preserves plugin resources and non-default script types', () => {
    const output = fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-webpack-html-'));
    try {
        // Use native resolution for the plugin's require() and the minifier's ESM import.
        execFileSync(process.execPath, ['-e', `
            const webpack = require('webpack');
            const HtmlWebpackPlugin = require('html-webpack-plugin');
            webpack({
                mode: 'production',
                entry: {},
                // Match the gallery. A second Webpack minimizer would mask the plugin output.
                optimization: {minimize: false},
                output: {path: process.argv[1]},
                plugins: [new HtmlWebpackPlugin({templateContent:
                    '<!DOCTYPE html><html><head><style type="text/css">body{margin:0}</style></head>' +
                    '<body><!-- removable --><p>one    two</p>' +
                    '<script type="text/javascript" defer src="static://assets/plugin.js"></script>' +
                    '<script type="module" src="view.js"></script></body></html>'
                })],
            }, (error, stats) => {
                if (error) throw error;
                if (stats.hasErrors()) throw new Error(stats.toString({all:false, errors:true}));
            });
        `, output]);
        const html = fs.readFileSync(path.join(output, 'index.html'), 'utf8');
        expect(html).not.toContain('removable');
        expect(html).toContain('<p>one two</p>');
        expect(html).toContain('<style>');
        expect(html).not.toContain('text/javascript');
        expect(html).toContain('static://assets/plugin.js');
        expect(html).toContain('type="module"');
    } finally {
        fs.rmSync(output, {recursive: true, force: true});
    }
});

'use strict';
const fs = require('node:fs');
const path = require('node:path');
const paths = require('./paths.cjs');
const artwork = require('./artwork.cjs');

function writeIcons(directory, {check = false, actions = true} = {}) {
    const icons = new Map(artwork);
    if (actions) for (const [name, d] of Object.entries(paths)) {
        icons.set(name + '.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>\n`);
    }
    if (!check) fs.mkdirSync(directory, {recursive:true});
    for (const [file, svg] of icons) {
        const target = path.join(directory,file);
        if (!check) fs.writeFileSync(target,svg);
        else if (fs.readFileSync(target,'utf8') !== svg) throw new Error('Regenerate ' + file);
    }
    for (const file of fs.readdirSync(directory)) {
        if (!icons.has(file) && (actions || file.endsWith('.svg'))) throw new Error('Unexpected icon output ' + file);
    }
    console.log(`${check ? 'Verified' : 'Generated'} ${icons.size} FDO icons`);
}
exports.writeIcons = writeIcons;
if (require.main === module) writeIcons(path.join(__dirname,'svg'), {check:process.argv.includes('--check')});

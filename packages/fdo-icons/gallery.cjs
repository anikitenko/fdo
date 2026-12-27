'use strict';
const {writeFileSync} = require('node:fs');
const {join} = require('node:path');
const icons = require('./artwork.cjs');
const {getIconForFile, getIconForOpenFolder} = require('./index.cjs');
const paths = require('./paths.cjs');
const catalog = require('./catalog.json');

const card = (name, title, svg, keywords = '') =>
    `<li data-search="${name} ${keywords}" title="${name}.svg">${svg}<span>${title}</span></li>`;
const actions = Object.entries(paths).map(([name, d]) => card(name,name.replace(/[A-Z]/g, c => ' ' + c.toLowerCase()).replace(/^./, c => c.toUpperCase()),
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`));
const folders = [...icons].filter(([name]) => name.startsWith('folder_')).map(([name, svg]) =>
    card(name.slice(0,-4),name.slice(7,-4).replace('_opened',' · open'),svg));
const files = catalog.map(({id,title,names=[],extensions=[]}) =>
    card('file_'+id,title,icons.get('file_'+id+'.svg'), [...names,...extensions.map(ext=>'.'+ext)].join(' ')));
const sections = [['Interface', actions], ['Folders', folders], ['Files', files]];
// Show adjacent filenames at the requested density, resolved exactly as in the editor.
const comparison = ['logic.ts','View.tsx','logic.js','View.jsx'].map(name =>
    `<span>${icons.get(getIconForFile(name))}${name}</span>`).join('');
const examples = [
    ['src', 'index.ts', 'render.tsx', 'render.test.tsx', 'render.d.ts', 'theme.css', 'logo.svg'],
    ['rose-calculator', 'AGENTS.md', 'package.json', 'package-lock.json', 'tsconfig.json', '.env.local', '.gitignore'],
    ['dist', 'index.js', 'index.js.map', 'Dockerfile', 'compose.yml', 'deploy.sh', 'build.log'],
];
const preview = examples.map(([folder, ...names]) =>
    `<div class="tree"><b>${icons.get(getIconForOpenFolder(folder))}${folder}</b>
     ${names.map(name => `<div>${icons.get(getIconForFile(name))}${name}</div>`).join('')}</div>`).join('');
const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>FDO Icons</title><style>
:root{color-scheme:dark;--bg:#14171c;--card:#1d2128;--line:#363e49;--ink:#ecf0f6;--muted:#abb8c9;--teal:#62e2c4;--violet:#c1a8ff}
:root.light{color-scheme:light;--bg:#f6f8fa;--card:#fff;--line:#dae1e8;--ink:#192532;--muted:#536276;--teal:#007466;--violet:#6745ad}
body{background:var(--bg);color:var(--ink);font:14px/1.5 system-ui,sans-serif;margin:0 auto;padding:clamp(16px,4vw,46px);max-width:1160px}
header,nav{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
h1{font-size:28px;letter-spacing:-.8px;margin:0}strong{color:var(--teal)}output{color:var(--muted)}
nav{border-bottom:1px solid var(--line);padding:16px 0;position:sticky;top:0;background:var(--bg)}
input,select,button{border:1px solid var(--line);color:var(--ink);background:var(--card);border-radius:9px;padding:9px 12px;font:inherit}
input{flex:1;min-width:140px}button{cursor:pointer;color:var(--teal)}
:focus-visible{outline:2px solid var(--teal);outline-offset:2px}
h2{font-size:16px;margin:22px 0 10px}small{color:var(--violet);padding-left:8px}
ul{list-style:none;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,163px),1fr));gap:6px}
li{display:flex;align-items:center;gap:10px;background:var(--card);padding:10px;border-radius:8px;font-size:13px;overflow-wrap:anywhere}
li:hover{box-shadow:inset 0 0 0 1px var(--teal)}svg{color-scheme:inherit!important;flex:none;width:var(--size,20px);height:var(--size,20px)}
#compare{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,155px),1fr));gap:8px;padding-top:16px}
#compare span{display:flex;align-items:center;gap:12px;background:var(--card);padding:14px 18px;border-radius:10px;font-weight:550}
#preview{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,232px),1fr));gap:12px;padding:16px 0}
.tree{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px}
.tree b,.tree div{display:flex;align-items:center;gap:9px;padding:4px 8px;overflow-wrap:anywhere}
.tree div{margin-left:16px;padding-left:18px;border-left:1px solid var(--line)}
.tree div:hover{background:color-mix(in srgb,var(--teal) 13%,transparent)}
[hidden]{display:none}footer{color:var(--muted);padding:18px 0}
</style><header><h1><strong>FDO</strong> Icons</h1><output aria-live="polite"></output></header>
<nav><input type="search" aria-label="Search icons" placeholder="Search icons, filenames or extensions…">
<select aria-label="Icon size"><option>16</option><option selected>20</option><option>24</option><option>32</option></select>px
<button type="button">Light theme</button></nav>
<div id="compare">${comparison}</div>
<div id="preview">${preview}</div>
${sections.map(([title,items])=>`<section><h2>${title}<small>${items.length}</small></h2><ul>${items.join('')}</ul></section>`).join('')}
<footer>FDO Icons · MIT · © 2026 Oleksandr Nykytenko</footer>
<script>
const root=document.documentElement, input=document.querySelector('input');
document.querySelector('button').onclick=e=>{e.target.textContent=root.classList.toggle('light')?'Dark theme':'Light theme'};
document.querySelector('select').onchange=e=>root.style.setProperty('--size',e.target.value+'px');
input.oninput=()=>{
 const query=input.value.trim().toLowerCase();
 document.getElementById('compare').hidden=Boolean(query);
 document.getElementById('preview').hidden=Boolean(query);
 let count=0;
 for(const section of document.querySelectorAll('section')){
   let visible=0;
   for(const item of section.querySelectorAll('li')){
     item.hidden=!(item.dataset.search+' '+item.textContent).toLowerCase().includes(query);
     if(!item.hidden)visible++;
   }
   section.hidden=!visible;
   section.querySelector('small').textContent=visible;
   count+=visible;
 }
 document.querySelector('output').textContent=count+' icons';
};
input.oninput();
</script></html>`;
writeFileSync(join(__dirname,'gallery.html'),html);

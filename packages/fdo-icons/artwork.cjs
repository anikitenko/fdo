'use strict';
// Original FDO geometry. The artwork is self-contained, including letterforms.
// Use the whole 24-unit grid. The diagonal cuts echo the FDO mark.
const catalog = require('./catalog.json');
const icons = new Map();
const ink = '#152334', teal = '#12b69e', sky = '#409fef', violet = '#9971f5';
const gold = '#f7af37', rose = '#f26486', slate = '#859ab4', coral = '#f5784b', cyan = '#2ebcce';
const mint = '#78efd1', ice = '#a6dfff', lilac = '#d1baff', sun = '#ffe19a';
const solid = (d, color) => `<path fill="${color}" d="${d}"/>`;
const line = (d, color, w = 2.5) => `<path fill="none" stroke="${color}" stroke-width="${w}" d="${d}"/>`;
const dot = (x, y, r, color) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}"/>`;
const box = (x, y, w, h, color, r = 2) =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${color}"/>`;

// The presentation attribute stays usable in non-browser SVG readers.
// In browsers the owning surface chooses the palette via color-scheme.
const light = new Map([
    [teal,'#008774'], [sky,'#1375c6'], [violet,'#7950d2'], [gold,'#be7105'],
    [rose,'#d73b61'], [slate,'#667992'], [coral,'#cf5425'], [cyan,'#10849a'],
    [mint,'#18a78c'], [ice,'#4196cc'], [lilac,'#9973e1'], [sun,'#da9012'],
    [ink,'#101927'],
]);
function add(id, title, shape) {
    if (!shape || /[<>&]/.test(title)) throw new Error('Invalid icon ' + id);
    shape = shape.replace(/(fill|stroke)="(#[0-9a-f]{6})"/g, (attr, key, color) =>
        light.has(color) ? `${attr} style="${key}:light-dark(${light.get(color)},${color})"` : attr);
    icons.set(id + '.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" style="color-scheme:light dark" stroke-linecap="round" stroke-linejoin="round"><title>${title}</title>${shape}</svg>\n`);
}

// JSX is a separate component silhouette. Keep the diamond detached at 16 px.
const component = color => solid('M1 7l3-3h7l7 7v11H1Z',color)
    + solid('M14 5l5-5 5 5-5 5Z',violet)
    + solid('M20 14l3-3v8l-3 3Z',lilac);
const bracket = (color, w = 3) => line('M7 6l-5 6 5 6m10-12 5 6-5 6', color, w);
const gem = (a, b) => solid('M1 9l6-7h10l6 7-11 13Z', a) + solid('M1 9h22L12 22Z', b)
    + solid('M7 9l5-7 5 7-5 13Z', a);
const stack = (top, base) => solid('M1 7l11-5 11 5-11 5Z', top)
    + solid('M1 12l3-1.5 8 3.6 8-3.6 3 1.5-11 5Zm0 5 3-1.5 8 3.6 8-3.6 3 1.5-11 5Z', base);
const cube = (top, left, right) => solid('M2 7l10-5 10 5-10 5Z', top)
    + solid('M2 9l9 4.6V23l-9-5Z', left) + solid('M22 9l-9 4.6V23l9-5Z', right);
const cog = color => solid('M9 2h6l1 3 3-1 3 5-2 3 2 3-3 5-3-1-1 3H9l-1-3-3 1-3-5 2-3-2-3 3-5 3 1Z', color)
    + dot(12,12,5,ink);
const database = (color, top) => solid('M3 8q9 5 18 0v4q-9 5-18 0Zm0 7q9 5 18 0v4q-9 6-18 0Z',color)
    + solid('M3 5a9 3 0 1 0 18 0A9 3 0 1 0 3 5',top);
const paper = color => solid('M4 2h11l5 5v15H4Z',color) + solid('M14 2v6h6Z',ink);
const terminal = color => box(1,4,22,16,color,3) + line('M5 9l4 3-4 3',ink);
const artwork = {
    default: paper(slate) + line('M8 12h8m-8 5h5',ink,2),
    // Languages and components. A clipped panel distinguishes UI from logic.
    ts: solid('M1 8l5-5h17l-5 5h-4v9l-5 5V8Z',sky) + solid('M16 21l6-6v6Z',lilac),
    tsx: component(sky) + solid('M4 9h10v3h-3.5v7h-3V12H4Z',ink),
    js: solid('M8 8l5-5h8v10a9 9 0 0 1-18 0h5a4 4 0 0 0 8 0V8Z',gold) + solid('M2 8l5-5v5Z',sun),
    jsx: component(gold) + solid('M7 9h7v5a5 5 0 0 1-10 0h3a2 2 0 0 0 4 0v-2H7Z',ink),
    types: line('M6 3H3v18h3M18 3h3v18h-3',slate) + line('M8 8h8m-4 0v9',sky,3),
    test: line('M8 3h8m-6 0v7L3 21h18l-7-11V3',violet,2.6)
        + solid('M8 15h8l4 6H4Z',lilac) + dot(18,9,2,mint),
    story: solid('M4 2h16v21l-8-6-8 6Z',rose) + solid('M10 6l6 4-6 4Z',ink),
    vue: solid('M1 5h6l5 10 5-10h6L12 23Z',teal) + solid('M8 6l4-4h5l-4 4Z',mint),
    svelte: solid('M1 13 11 2h12l-5 5h-5l-5 6Zm22-2L13 22H1l5-5h5l5-6Z',coral) + dot(12,12,2,sun),
    astro: solid('M2 18 10 2h4l8 16-10-5Z',violet) + solid('M8 17h8l-4 6Z',coral),
    html: bracket(coral) + line('M14 3l-4 18',sun,3),
    css: line('M9 3 5 21M19 3l-4 18',violet,3.4) + line('M4 8h17M3 16h17',lilac,3),
    scss: solid('M3 5h8v8H3Zm10 6h8v8h-8Z',rose) + line('M4 16v4h6M14 4h6v4',lilac),
    sass: solid('M1 17 9 3l4 4-8 14Zm8 4L19 4l4 4-8 13Z',rose) + dot(5,5,2,lilac),
    less: line('M8 4 2 12l6 8',sky,3) + line('M12 9h9m-9 6h7',ice,3),
    stylus: solid('M4 14 17 1l6 6-13 13-9 3Z',teal) + line('M5 14l5 5M15 4l5 5',ink,2),
    svg: solid('M2 2l16 4 2 9-5 5-9-2Z',gold) + line('M3 3l7 7',ink,2)
        + dot(11,11,3,ink) + line('M14 22l8-8',sun,3),
    xml: bracket(teal,3.5) + dot(12,12,2.5,mint),
    graphql: line('M12 4 3 19h18ZM3 19l9-6 9 6M12 4v9',rose,2)
        + dot(12,4,3,rose) + dot(3,19,3,rose) + dot(21,19,3,rose) + dot(12,13,2.5,lilac),
    hbs: line('M2 8v7q4 6 10-3 6 9 10 3V8',coral,3) + dot(12,6,3,sun),
    ejs: bracket(gold) + line('M10 15l4-6',sun,2.6),
    pug: solid('M2 3l6 3h8l6-3v11l-6 7H8l-6-7Z',slate) + dot(7,11,2,ink) + dot(17,11,2,ink) + box(9,15,6,3,ink),
    liquid: solid('M12 1Q3 11 3 14a9 9 0 0 0 18 0Q21 11 12 1Z',sky) + line('M7 15q1 3 4 3',ice),
    php: solid('M2 8l6-4h14v12l-6 4H2Z',violet) + line('M8 17l2-9h5q4 5-2 5H9',ink),
    python: line('M5 19h10a3.5 3.5 0 0 0 0-7H9',gold,5) + line('M17 5H9a3.5 3.5 0 0 0 0 7h3',sky,5) + dot(17,5,1,ink),
    ruby: gem(rose,'#b73760'),
    rust: cog(coral) + solid('M9 16V8h6l1 4-2 1 2 3h-3l-2-3v3Z',sun),
    go: line('M3 8h6m-8 5h5m-2 5h4',ice,2.4) + solid('M8 20l7-16 8 8-8 8 2-6Z',cyan),
    java: solid('M2 10h15v6a6 6 0 0 1-6 6H8a6 6 0 0 1-6-6Z',coral) + line('M17 11q9 0 1 6',coral,3) + line('M8 6l3-4m3 4 2-3',sun),
    kotlin: solid('M3 7l5-5v20H3Zm7 5 7-9h6l-8 9 8 9h-6Z',violet) + solid('M10 12h5l8 9h-6Z',rose),
    swift: solid('M1 6l14 7-5-9 13 7-9 10-1-5Z',coral) + solid('M2 18l7-1-4 4Z',sun),
    dart: solid('M2 9 22 2l-7 20-4-10Z',sky) + solid('M2 9l9 3L22 2Z',ice),
    c: line('M19 6a9 9 0 1 0 0 12',sky,4.5) + solid('M14 14l4-4h5l-4 4Z',ice),
    cpp: line('M13 5a8 8 0 1 0 0 14',sky,3.4) + line('M11 10v5m-2.5-2.5h5M20 10v5m-2.5-2.5h5',ice,2.4),
    header: line('M5 7v13m14-13v13M5 13h14',slate,3.4) + solid('M2 5l3-4h17l-3 4Z',teal),
    objc: line('M13 5a8 8 0 1 0 0 14',sky,3.4) + dot(16,12,5,ice) + dot(16,12,2,ink),
    csharp: line('M13 5a8 8 0 1 0 0 14',violet,3.4) + line('M14 7l-2 10m8-10-2 10M10 10h12M9 14h12',lilac,2),
    fsharp: solid('M2 21V3h14l-4 4H6v4h5l-4 4H6v6Z',sky) + line('M15 10l-2 10m8-10-2 10m-8-7h11m-12 4h11',ice,2),
    scala: solid('M4 5l16-3v5L4 10Zm0 7 16-3v4L4 16Zm0 6 16-3v4L4 22Z',rose),
    groovy: line('M19 6a9 9 0 1 0 1 11v-5h-7',teal,3.5) + dot(6,6,3,mint),
    lua: solid('M14 2a10 10 0 1 0 8 13A9 9 0 0 1 14 2Z',sky) + dot(18,6,3,ice),
    r: line('M5 20V4h8a5 5 0 1 1 0 10H5m7 0 6 6',sky,3.5) + dot(20,18,2,ice),
    perl: dot(12,12,10,slate) + dot(12,12,7,ink) + dot(10,10,4,ice),
    elixir: solid('M14 1C-7 18 9 26 19 20Z',violet) + solid('M14 1q-8 18 5 19Z',lilac),
    erlang: line('M20 17a9 9 0 1 1 0-10l-5 5H4',rose,3.5),
    haskell: line('M3 4l6 8-6 8m7-16 11 16',violet,3) + line('M16 6h5m-2 5h3',lilac),
    clojure: line('M8 3a10 10 0 0 0 0 18m8-18a10 10 0 0 1 0 18',teal,3) + dot(12,12,4,mint),
    julia: line('M16 9v6a6 6 0 0 1-12 0',violet,4) + dot(16,3,2.5,mint) + dot(9,6,2.5,lilac),
    zig: solid('M1 8l4-5h17L11 16h12l-4 5H2L13 8Z',gold) + solid('M2 15l5-5H2Z',sun),
    ocaml: line('M3 18V9q4-10 9 0 5-10 9 0v9',gold,3.5) + dot(12,16,3,sun),
    solidity: solid('M2 11 12 1l10 10Zm0 2h20L12 23Z',slate) + solid('M7 11l5-10 5 10Zm0 2h10l-5 10Z',ice),
    assembly: line('M7 2v20m10-20v20M2 7h20M2 17h20',slate,2) + box(4,4,16,16,slate) + box(8,8,8,8,ink,1),
    wasm: solid('M2 3h7q3 9 6 0h7v18H2Z',violet) + line('M6 12l3 5 3-4 3 4 3-5',ink,2.4),

    // Tooling and infrastructure.
    shell: terminal(teal) + line('M12 15h6',ink),
    powershell: solid('M5 4h18l-4 16H1Z',sky) + line('M9 8l4 4-6 4m6 0h4',ink),
    batch: box(1,2,19,14,slate) + box(3,5,21,17,ink) + box(5,7,18,14,slate) + line('M9 11l4 3-4 3',ink),
    json: line('M9 3c-7 0 0 9-7 9 7 0 0 9 7 9M15 3c7 0 0 9 7 9-7 0 0 9-7 9',gold,3) + dot(12,12,2,sun),
    yaml: line('M4 4v14h6M4 10h6',violet,3) + line('M9 4h12m-7 6h7m-7 8h5',lilac,3),
    toml: line('M7 3H3v18h4m10-18h4v18h-4',coral,3) + line('M8 9h8m-8 6h5',sun,2.6),
    ini: line('M7 3H3v18h4m10-18h4v18h-4',slate,3) + dot(12,8,2,ice) + line('M12 13v4',ice,3),
    config: cog(slate) + dot(12,12,2.7,mint),
    env: line('M3 7h18M3 17h18',gold,3) + dot(8,7,4,gold) + dot(16,17,4,gold) + dot(8,7,1.6,ink) + dot(16,17,1.6,ink),
    package: cube(mint,teal,violet) + solid('M6 5l3-1.5 10 5-3 1.5Z',ink),
    lock: line('M7 11V8a5 5 0 0 1 10 0v3',gold,3) + box(3,10,18,12,gold,3) + line('M12 15v3',ink,3),
    git: line('M6 5v14M18 5q0 7-6 7t-6 6',coral,3) + dot(6,5,3.5,coral) + dot(6,19,3.5,coral) + dot(18,5,3.5,sun),
    docker: solid('M1 14h22l-5 7H5Z',sky) + solid('M3 8h5v4H3Zm7 0h5v4h-5Zm7 0h5v4h-5Zm-7-6h5v4h-5Z',ice),
    compose: stack(ice,cyan),
    terraform: solid('M2 8l6-3 5 3-6 3ZM2 10l5 3v9l-5-3Zm7 3 5-3v9l-5 3Z',violet) + solid('M16 5l6-3v10l-6 3Z',lilac),
    hcl: solid('M2 6l7-4v8l-7 4Zm13 8 7-4v8l-7 4Z',slate) + line('M7 19 17 5',ice,3),
    bicep: solid('M6 20a5 5 0 1 1 0-10 7 7 0 0 1 14 1q7 6-2 9Z',sky) + solid('M8 16l4-6h5l-4 6Z',ice),
    nix: line('M12 2v20M3 7l18 10M3 17 21 7',sky,3) + dot(12,12,4,ice),
    make: solid('M2 18 15 5l4 4L6 22Z',gold) + solid('M7 5l4-4 11 11-4 4Z',sun),
    cmake: line('M13 4a8 8 0 1 0 0 16',sky,3.5) + solid('M9 13l8-8 4 4-8 8Z',ice) + line('M16 4l6 6',violet,3),
    gradle: solid('M2 16h6v6H2Zm7-7h6v13H9Zm7-7h6v20h-6Z',teal) + line('M3 9l6-6',mint,3),
    maven: solid('M2 22 7 7l7-5h8l-2 7-8 3 6 1-5 4H8Z',rose) + line('M2 22 14 7',sun,2),
    pipeline: line('M6 6h11v12H7',teal,3) + box(1,2,8,8,mint) + box(13,14,9,8,teal) + dot(5,18,3,violet),
    editor: box(1,3,22,18,sky,3) + box(8,7,12,11,ink,1) + line('M4 7v6',ice,2),
    diff: line('M7 3v10M2 8h10',teal,3.6) + line('M12 18h10',rose,3.6),
    log: line('M9 5h12M9 12h12M9 19h8',slate,3) + dot(3,5,2,teal) + dot(3,12,2,teal) + dot(3,19,2,gold),
    key: line('M4 20l10-10M6 18l3 3m1-7 3 3',gold,3.5) + dot(16,8,7,gold) + dot(17,7,2.5,ink),
    cert: solid('M6 10h12l2 13-8-5-8 5Z',violet) + dot(12,9,8,teal) + line('M8 9l3 3 5-6',ink),

    // Data, documentation and media.
    sql: database(sky,ice),
    sqlite: database(cyan,mint) + line('M13 21l9-11',ink,5) + line('M13 21l9-11',lilac,3),
    csv: box(1,3,22,18,teal,3) + line('M2 9h20M2 15h20M8 8v13m7-13v13',ink,2),
    tsv: line('M4 4v16M12 4v16M20 4v16',cyan,4) + line('M4 5v2m8-2v2m8-2v2',ice,4),
    parquet: solid('M2 3h9v12H2Zm11 6h9v12h-9Z',violet) + solid('M13 3h9v4h-9ZM2 17h9v4H2Z',lilac),
    proto: line('M5 18V6h14v12',gold,3) + box(1,14,8,8,gold) + box(15,14,8,8,gold) + box(8,2,8,8,sun),
    notebook: box(4,2,17,20,coral,3) + line('M2 8h5M2 16h5',sun,3) + line('M11 8h6m-6 5h4',ink,2),
    md: solid('M1 19V5h3l4 6 4-6h3v14h-4v-7l-3 4-3-4v7Z',sky) + solid('M18 5h4v8h2l-4 6-4-6h2Z',ice),
    mdx: solid('M1 19V5h3l4 6 4-6h3v14h-4v-7l-3 4-3-4v7Z',violet) + line('M17 9l5 6m0-6-5 6',lilac,2.2),
    text: line('M3 5h18M3 12h15M3 19h10',slate,3),
    rst: solid('M2 8l5-5h16l-5 5Z',teal) + line('M4 13h15M4 19h10',slate,2.8),
    asciidoc: line('M4 4h16M4 10h16',sky,3) + line('M4 16h11M4 21h7',ice,2),
    tex: solid('M2 3h16v4h-6v13H8V7H2Z',slate) + line('M15 13l6 8m0-8-6 8',ice),
    pdf: paper(rose) + line('M2 18q10-2 10-12-4 9 10 12',ink,2.6),
    doc: paper(sky) + line('M8 8h2m-2 5h8m-8 4h8',ink,2),
    sheet: box(2,2,20,20,teal) + line('M2 9h20M10 15h12M9 2v20',ink,2) + box(4,4,3,3,mint,1),
    slides: line('M12 15v5m-4 1h8',slate,3) + box(1,3,22,14,coral) + solid('M10 6l6 4-6 4Z',ink),
    license: solid('M2 5l10-4 10 4c0 10-4 14-10 18C6 19 2 15 2 5Z',teal) + line('M7 11l4 4 6-7',ink,3),
    guide: solid('M1 4q5-2 10 2v16q-5-4-10-2Z',violet) + solid('M23 4q-5-2-10 2v16q5-4 10-2Z',lilac) + solid('M16 4l4-1v10l-2-2-2 2Z',teal),
    changelog: line('M3 10a9 9 0 1 1 1 7M3 4v6h6',teal,2.8) + line('M12 7v6l4 2',mint),
    image: box(1,3,22,18,teal,3) + solid('M2 19l7-10 5 7 3-4 5 7Z',ink) + dot(17,8,2.5,sun),
    gif: box(1,3,18,14,violet) + solid('M5 19h16V7h2v15H5Z',lilac) + solid('M8 6l6 4-6 4Z',ink),
    icon: solid('M12 1l4 7 7 1-5 6 1 7-7-4-7 4 1-7-5-6 7-1Z',gold) + dot(12,12,3,sun),
    psd: solid('M1 10l8-8h14l-8 8Z',ice) + solid('M1 16l4-4h11l4-4h3l-8 8Z',sky) + solid('M1 22l4-4h11l4-4h3l-8 8Z',violet),
    audio: line('M3 10v4M12 3v18M21 10v4',violet,3) + line('M7.5 6v12m9-11v10',lilac,3),
    video: box(1,5,15,14,rose,3) + solid('M18 9l5-4v14l-5-4Z',coral) + solid('M6 8l6 4-6 4Z',ink),
    font: line('M3 20 10 4l7 16M6 14h8',violet,3.3) + line('M20 5v9',lilac,2.8),
    model: cube(sun,coral,rose),
    shader: solid('M10 2Q11 12 21 13 11 14 10 23 9 14 0 13 9 12 10 2Z',gold) + solid('M19 0l1.5 4L24 5.5 20.5 7 19 11l-1.5-4L14 5.5 17.5 4Z',lilac),
    archive: box(3,2,18,20,gold,3) + solid('M10 2h4v3h-4Zm3 3h4v3h-4Zm-3 3h4v3h-4Z',ink) + box(9,13,7,6,ink,1),
    binary: line('M14 7l4-3v16',slate,3.5) + box(1,3,11,18,ice,5) + box(5,7,3,10,ink),
    executable: solid('M5 2l17 10L5 22Z',teal) + solid('M5 2v20l6-10Z',mint),
    library: box(2,3,5,18,cyan,1) + box(9,3,4,18,teal,1) + solid('M14 5l4-2 5 16-4 2Z',ice),
    map: solid('M1 6l7-4v16l-7 4Zm15 0 7-4v16l-7 4Z',slate) + solid('M8 2l8 4v16l-8-4Z',ice),
    http: line('M3 7h18l-5-5',teal,3) + line('M21 17H3l5 5',lilac,3),
    rss: line('M4 4a16 16 0 0 1 16 16M4 11a9 9 0 0 1 9 9',coral,3.4) + dot(5,19,3,gold),
};

for (const {id, title} of catalog) {
    if (!/^[a-z]+$/.test(id) || !Object.hasOwn(artwork,id)) throw new Error('Missing icon ' + id);
    add('file_' + id, title, artwork[id]);
}

// The tab stays put. The front edge tilts forward and brightens on expansion.
const folders = {
    default: ['Folder', slate, ice, ''],
    src: ['Source', teal, mint, 'M10 12l-3 3 3 3m5-6 3 3-3 3'],
    dist: ['Build output', gold, sun, 'M7 15h10m-3-3 3 3-3 3'],
    node: ['Dependencies', teal, mint, 'M9 15l3.5-3 3.5 3-3.5 3Z'],
    test: ['Tests', violet, lilac, 'M8 15l3 3 6-6'],
    docs: ['Documentation', sky, ice, 'M8 13h9m-9 4h6'],
    git: ['Git', coral, sun, 'M10 12v6m6-6q0 3-6 3'],
    assets: ['Assets', violet, lilac, 'M7 18l4-6 3 4 2-2 2 4'],
};
for (const [id, [title, base, highlight, d]] of Object.entries(folders)) {
    const back = solid('M1 19V5l2-2h6l3 3h8v13Z',base);
    const detail = d ? line(d,ink,2.2) : '';
    const closed = solid('M1 9h20v10l-2 2H1Z',base);
    const open = solid('M1 21 5 9h18l-4 12Z',highlight);
    const seam = solid('M1 8h20v2H1Z',ink);
    add('folder_' + id, title, back + closed + seam + detail);
    add('folder_' + id + '_opened', title + ' (open)', back + seam + open + detail);
}
module.exports = icons;

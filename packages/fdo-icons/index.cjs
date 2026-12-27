'use strict';
const catalog = require('./catalog.json');
const byName = new Map();
const byExtension = new Map();
for (const {id, names = [], extensions = []} of catalog) {
    for (const filename of names) byName.set(filename, id);
    for (const suffix of extensions) byExtension.set(suffix, id);
}

const FOLDERS = {
    src: 'src', source: 'src', lib: 'src', app: 'src', components: 'src',
    dist: 'dist', build: 'dist', out: 'dist', release: 'dist',
    node_modules: 'node',
    test: 'test', tests: 'test', __tests__: 'test', spec: 'test', e2e: 'test',
    docs: 'docs', doc: 'docs', documentation: 'docs',
    '.git': 'git', '.github': 'git',
    assets: 'assets', images: 'assets', img: 'assets', static: 'assets', public: 'assets',
};

const base = name => String(name ?? '').split(/[\\/]/).pop().toLowerCase();

function getIconForFile(name) {
    const file = base(name);
    if (byName.has(file)) return 'file_' + byName.get(file) + '.svg';
    if (file === '.env' || file.startsWith('.env.')) return 'file_env.svg';
    if (/^(?:ts|js)config.*\.json$/.test(file)) return 'file_config.svg';
    if (/^readme(?:\.md)?$/.test(file)) return 'file_md.svg';
    if (/^(dockerfile|containerfile)\./.test(file)) return 'file_docker.svg';
    // Prefer a compound suffix such as .test.ts or .d.ts before .ts.
    const last = file.lastIndexOf('.');
    if (last < 0) return 'file_default.svg';
    const compound = file.slice(file.lastIndexOf('.', last - 1) + 1);
    return 'file_' + (byExtension.get(compound) || byExtension.get(file.slice(last + 1)) || 'default') + '.svg';
}

function getIconForFolder(name) {
    const folder = base(name);
    return 'folder_' + (Object.hasOwn(FOLDERS, folder) ? FOLDERS[folder] : 'default') + '.svg';
}

function getIconForOpenFolder(name) {
    return getIconForFolder(name).replace(/\.svg$/, '_opened.svg');
}

exports.getIconForFile = getIconForFile;
exports.getIconForFolder = getIconForFolder;
exports.getIconForOpenFolder = getIconForOpenFolder;
exports.fileTypes = Object.freeze(catalog.map(({id}) => id));

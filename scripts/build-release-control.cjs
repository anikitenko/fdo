// Offline release rehearsal only. Both standalone scanners include the
// registry TypeScript parser. Never patch the installed registry policy.
const esbuild = require('esbuild');
const path = require('node:path');
const fs = require('node:fs');
const {createHash} = require('node:crypto');
const root = path.resolve(__dirname, '..');
const policy = 'src/utils/plugins/publishing/registryPolicy';
const file = path.join(root, policy, 'fdo-features.js');

function build(directory) {
    const affected = fs.readFileSync(file, 'utf8');
    const fixed = affected
        .replace('const condition = ts.isIfStatement', 'let condition = ts.isIfStatement')
        .replace('if (!condition ||', 'while (condition && ts.isParenthesizedExpression(condition)) condition = condition.expression;\n        if (!condition ||');
    if (affected === fixed) throw Error('Host checker no longer matches this release control');
    const digests = {};
    for (const [variant, source] of Object.entries({affected, fixed})) {
        const target = path.join(directory, variant);
        // The scanner never receives expected results or criterion identities.
        const entry = source + `
const inputs = JSON.parse(process.argv[2]);
const results = inputs.map(([code, features]) => checkFdoFeatures(
    new Map([['index.ts', code]]), 'index.ts', {compatibility:{features}}));
process.stdout.write(JSON.stringify(results));
`;
        const bytes = esbuild.buildSync({
            absWorkingDir:root,stdin:{contents:entry,resolveDir:path.dirname(file),sourcefile:'feature-scanner.js'},
            bundle:true, platform:'node',format:'cjs',target:'node24',minify:true,write:false,
        }).outputFiles[0].contents;
        fs.mkdirSync(target, {recursive:true});
        fs.writeFileSync(path.join(target,'control.cjs'), bytes, {flag:'wx'});
        digests[variant] = createHash('sha256').update(bytes).digest('hex');
    }
    return digests;
}

if (require.main === module) {
    if (process.argv.length !== 3) throw Error('Pass an empty output directory');
    console.log(build(path.resolve(process.argv[2])));
}
module.exports = build;

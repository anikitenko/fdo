// Load the pinned ESM sources with the checkout's installed compiler.
const { createRequire } = require('node:module');
const fromRoot = createRequire(process.cwd() + '/package.json');
function loadSource(file) {
    const bundle = fromRoot('esbuild').buildSync({
        entryPoints: [file],
        platform: 'node',
        format: 'cjs',
        bundle: true,
        write: false,
        // Bundle the SDK too so a dynamic import cannot resolve from another tree.
        external: ['electron'],
    });
    const mod = { exports: {} };
    new Function('module', 'require', bundle.outputFiles[0].text)(mod, fromRoot);
    return mod.exports;
}
function fixtureRole() {
    const { verificationRoles } = loadSource('src/utils/ai/gateway/protectedVerification.js');
    const text = fromRoot('./tests/fixtures/plugin-issues/decimal-regression.cjs');
    const { role, evidence } = verificationRoles([
        {
            path: '/logic.ts',
            content: 'export function add(a: number, b: number): number { return a + b; }\n\n',
        },
        { path: '/decimal.test.ts', content: text },
    ]).get('/logic.ts');
    const count = (label) => evidence.filter((s) => s.includes(label)).length;
    return { role, comparisons: count('unresolved comparison'), uses: count('unresolved use') };
}
module.exports = { fixtureRole, loadSource };

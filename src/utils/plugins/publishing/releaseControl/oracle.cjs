// Closed, synthetic input vocabulary. Only these public literals and the one
// feature bit are visible to the scanner child. No workspace code is evaluated.
const source = [
    "import {getSdkFeatureFlags, createPluginDoctorReport} from '@anikitenko/fdo-sdk';",
    'export function doctor(diagnostics: Parameters<typeof createPluginDoctorReport>[0]) {',
    '    if ((getSdkFeatureFlags().pluginDoctorReport)) return createPluginDoctorReport(diagnostics);',
    '}',
    '',
].join('\n');

function fixture() {
    return [
        {path:'/index.ts',content:source},
        {path:'/package.json',content:JSON.stringify({
            name:'release-control',version:'1.0.0',author:'Fixture',description:'Synthetic release control',source:'index.ts',
            dependencies:{'@anikitenko/fdo-sdk':'1.17.0'},fdo:{compatibility:{fdo:'*',sdk:'^1.17.0',api:'*'}},
        })},
    ];
}
module.exports = {source,fixture};

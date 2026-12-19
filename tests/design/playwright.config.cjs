const path = require('node:path');
module.exports = {
    testDir: __dirname,
    testMatch: '**/gallery.spec.cjs',
    outputDir: path.resolve(__dirname, '../../test-results-design/verification'),
    workers: 1,
    use: {channel: 'chromium', reducedMotion: 'reduce'},
};

'use strict';
const path = require('node:path');
const {writeIcons} = require('../packages/fdo-icons/build.cjs');
writeIcons(path.resolve(__dirname, '../src/assets/icons/files'), {
    check: process.argv.includes('--check'), actions: false,
});

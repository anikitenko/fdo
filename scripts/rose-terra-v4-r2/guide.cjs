'use strict';
const { digest } = require('../rose-terra-v4/preflight.cjs');
const pins = [
    'f3cd0efc0828b5fd553ea19a0a7bbb30b0aee804ce3ffa1713482bbcc9cce440',
    'bea6ab9ca01c6bae24fffaa23e85e3c369de037be4ff6d2a90fdfa0551b02d16',
];
function exactPins(a) {
    return (
        Array.isArray(a.guideHashes) &&
        a.guideHashes.length === 2 &&
        pins.every((p, i) => a.guideHashes[i] === p)
    );
}
function approved(a, migration, fingerprint, bytes) {
    return (
        migration === true &&
        fingerprint === a.guideFingerprint &&
        exactPins(a) &&
        typeof bytes === 'string' &&
        a.guideHashes.includes(digest(bytes))
    );
}
module.exports = { approved, exactPins };

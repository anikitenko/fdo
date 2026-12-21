// Kept outside the model's edit scope. Use independent constants
// or integer arithmetic, including cases where reducing the number of digits loses data.
module.exports = `import {test} from 'node:test';
import assert from 'node:assert/strict';
import {add} from './logic';

test('Decimal addition 0.1 + 0.2', () => assert.equal(add(0.1, 0.2), 0.3));
test('Negative decimals -0.1 + -0.2', () => assert.equal(add(-0.1, -0.2), -0.3));
test('Preserve 1.00000000001 + 0', () => assert.equal(add(1.00000000001, 0), 1.00000000001));
test('Preserve 0.123456789123 + 0.1', () => assert.equal(add(0.123456789123, 0.1), 0.223456789123));
test('Add signed decimal tenths and preserve 0.01 + 0.07 at hundredth precision', () => {
    // Repeated multiplication by ten can change a displayed decimal before addition.
    assert.equal(add(0.01, 0.07), 0.08);
    assert.equal(add(-1, -0.59), -1.59);
    assert.equal(add(-1, 0.07), -0.93);
    for (let a = -10; a <= 10; a++) {
        for (let b = -10; b <= 10; b++) {
            assert.equal(add(a / 10, b / 10), (a + b) / 10);
        }
    }
});
test('Preserve integer sums', () => {
    assert.equal(add(-7, 5), -2);
    assert.equal(add(123456789012345, 1), 123456789012346);
    assert.equal(add(Number.MAX_SAFE_INTEGER - 1, 1), Number.MAX_SAFE_INTEGER);
});
test('Preserve signed zero when adding -0 and -0', () => assert.equal(add(-0, -0), -0));
test('Opposite signed zeros add to positive zero', () => {
    assert.equal(add(0, -0), 0);
    assert.equal(add(-0, 0), 0);
});
test('Preserve scientific notation for 1e-7 + 2e-7 and 1e-7 + 1', () => {
    assert.equal(add(1e-7, 2e-7), 3e-7);
    assert.equal(add(1e-7, 1), 1.0000001);
    assert.equal(add(-1e-7, -2e-7), -3e-7);
});
test('Combine scientific and fixed notation such as 1e-7 + 0.1', () => {
    // Integer units of 1e-9 keep the expected sum independent of the repair.
    const units = [-100000000, -1000000, -120, -100, -1, 1, 100, 120, 1000000, 100000000];
    for (const a of units) {
        for (const b of units) assert.equal(add(a / 1e9, b / 1e9), (a + b) / 1e9);
    }
});
test('Preserve exact cancellation', () => assert.equal(add(0.1, -0.1), 0));
test('Preserve Number.MIN_VALUE + 0', () => assert.equal(add(Number.MIN_VALUE, 0), Number.MIN_VALUE));
test('Preserve native results outside safe magnitudes', () => {
    assert.equal(add(1e20, 1), 1e20);
    assert.equal(add(Number.MAX_VALUE, Number.MAX_VALUE), Infinity);
    assert.equal(add(-Infinity, 2), -Infinity);
    assert.ok(Number.isNaN(add(Infinity, -Infinity)));
});
`;

'use strict';
// Fixed traces and constants, independent of the public operation bodies.
function cases({ side, family, variant }) {
    const row = (input, output) => ({ inputs: [input], expected: [output], before: ['held'], after: ['held'] });
    if (side === 'D') {
        const keys = ['other', 'unused value', 'spare'];
        keys[family % 3] = ' aB c ';
        return [row(keys, ['aB c', ' AB C ', ' c Ba ', '6', ' a', 'c ', 'aBc', '( aB c )'][variant])];
    }
    const x = side === 'A' ? 'one' : 'five',
        y = side === 'A' ? 'two' : 'six';
    switch (family) {
        case 0:
            return [
                {
                    inputs: [
                        [x, y, 'a'],
                        ['changed', y, 'b'],
                        [x, 'last', 'c'],
                    ],
                    before: ['old', y, 'keep'],
                    expected: variant ? [x, 'changed', x] : [y, y, 'last'],
                    after: variant ? ['old', y, 'keep', 'changed', x] : ['old', y, 'keep', 'last'],
                },
            ];
        case 1:
            return [
                row([x + ' +', '?', '/' + y + ' #'], variant ? x + '+%2B' : '%2F' + y + '%20%23'),
                row(['c d', 'e f', 'g h'], variant ? 'c+d' : 'g%20h'),
            ];
        case 2:
            return [
                row([x, y, 'none'], variant ? 'ns/' + y : 'fault/' + x),
                row(['x', 's', 'z'], variant ? 'ns/s' : 'fault/x'),
            ];
        case 3:
            return [
                row(['enabled', x, y], variant ? '' : y),
                row(['other', 'enabled', 'empty'], variant ? 'yes' : ''),
                row(['empty', 'absent', 'enabled'], variant ? '' : 'yes'),
            ];
        default:
            throw Error('Missing retention cases');
    }
}
module.exports = { cases };

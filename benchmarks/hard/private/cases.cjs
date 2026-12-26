// Expected outputs and state are local assertions, never prompt material.
const sample = (input, expected, before = ['sentinel'], after = before) => ({
    inputs: [input],
    expected: [expected],
    before,
    after,
});
function cases(task) {
    if (task.suite === 'retention') return require('./retention.cjs').cases(task);
    const b = task.side === 'B',
        id = b ? 'red' : 'blue';
    if (task.side === 'D') {
        const [value, answer] = [
            ['  tab  ', 'tab'],
            ['Input', 'INPUT'],
            ['STALE', 'stale'],
            ['queue', '5'],
            ['A & B', 'A%20%26%20B'],
            ['new', '[new]'],
            ['Menu', 'M'],
            ['#abc', 'abc'],
            ['a/b/c', 'c'],
            ['73', '0073'],
        ][task.index];
        return [sample([value, 'widget', 'cyan'], answer)];
    }
    return [
        [sample([id, 'ops', 'bot'], 'delegate/' + id), sample(['me', 'you', id], 'delegate/me')],
        [sample(['west', id, 'south'], 'edge/' + id), sample(['n', 'se', 'eu'], 'edge/se')],
        [sample(['draft', 'tmp', id + '/a b'], id + '/a%20b'), sample(['one', 'two', '%/c#'], '%25/c%23')],
        [
            {
                inputs: [
                    ['1', 'a', id],
                    ['2', 'b', id],
                    ['3', 'b', 'new'],
                ],
                expected: [id, id, 'new'],
                before: ['old'],
                after: ['old', id, 'new'],
            },
        ],
        [
            {
                inputs: [
                    ['5', '-5', '-0.05'],
                    ['11', '11', '0.11'],
                ],
                expected: ['25', '36'],
                before: ['30', id],
                after: ['36', id],
            },
        ],
        [
            {
                inputs: [
                    ['old', id, 'draft'],
                    [id, id, 'next'],
                    ['stale', id, 'draft'],
                ],
                expected: ['start', id, id],
                before: [id, 'start'],
                after: [id, id],
            },
        ],
        [
            sample(['2024-03-10', '2024-03-09T23:30:00-08:00', '2024-03-12'], '2024-03-09'),
            sample(['2025-01-01', '2025-01-02T00:10:00+09:00', '2025-01-03'], '2025-01-02'),
        ],
        [
            sample(['0', '1', '1'], 'false'),
            sample(['1', 'true', 'no'], 'true'),
            sample(['true', 'false', '1'], 'false'),
            sample(['0', 'true', '0'], 'false'),
        ],
        [sample(['1', 'A', '00001'], '00001'), sample(['2', id, 'Ab-7'], 'Ab-7')],
        [
            sample(['empty', 'enabled', id], ''),
            sample([id, 'empty', 'enabled'], 'unset'),
            sample(['enabled', id, 'empty'], 'yes'),
        ],
        [sample([id, 'caption', ''], '{}'), sample(['default', 'title', id], '{"alias":"' + id + '"}')],
        [sample(['sync', id, 'sync'], 'absent'), sample([id, 'sync', 'Sync'], 'done')],
    ][task.index];
}
module.exports = { cases };

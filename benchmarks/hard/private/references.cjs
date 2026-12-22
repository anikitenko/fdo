// Integrity tests only. These edits are never read by the runner or its solvers.
const pairs = [
    ['delegate', 'actor'],
    ['edge', 'origin'],
    ['parts', 'path'],
    ['once', 'event'],
    ['sum', 'minor'],
    ['guard', 'stamp'],
    ['local', 'issued'],
    ['token', 'wire'],
    ['opaque', 'external'],
    ['safe', 'entry'],
    ['optional', 'user'],
    ['narrow', 'opcode'],
];
const probe = [
    ['v0', 'code'],
    ['v2', 'key'],
    ['v1', 'ref'],
    ['v1', 'key'],
    ['v1', 'key'],
    ['v1', 'key'],
    ['v1', 'ref'],
    ['v1', 'ref'],
    ['v1', 'ref'],
    ['v2', 'code'],
    ['v1', 'code'],
    ['v0', 'code'],
];
function reference(task) {
    const [op, field] = task.side === 'D' ? ['render', 'text'] : (task.side === 'A' ? pairs : probe)[task.index];
    return {
        operation: task.name + '_' + op,
        field: (task.side === 'B' ? task.name.toLowerCase() : 'base') + '_' + field,
    };
}
module.exports = { reference };

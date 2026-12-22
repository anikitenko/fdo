/** @jest-environment node */
import { fieldRetryAdvice } from '../../src/utils/plugins/validation/workspaceFieldRoles';
import { workspaceRepairContext } from '../../src/utils/plugins/validation/workspaceRepairContext';
const model = {
    path: '/model.ts',
    content: 'export interface Item { /** private documentation */ tenantId:string; userId:string; }',
};
const api = {
    path: '/api.ts',
    content: 'export function lookup(tenantIdentifier:string){return tenantIdentifier}',
};
const imports = "import {lookup as find} from './api'; import type {Item as Row} from './model';";
const direct = 'export function run(row:Row){const k=row.userId; return find(k)}';
const peer = 'export function other(r:Row){return find(r.tenantId)}';
function hint(body, goal = 'Look up the tenant UUID', options = {}, files = [model, api]) {
    const target = { path: '/main.ts', content: imports + body };
    return workspaceRepairContext(target.path, [target, ...files], [], { goal, ...options })
        .split('\n')
        .find((line) => line.startsWith('Typed field flow'));
}
test('follows local aliases and named imports, independently compares role with current and peer flows', () => {
    const result = hint(direct + peer);
    expect(result).toContain('"current":"userId"');
    expect(result).toContain('"field":"tenantId"');
    expect(result).toContain('"alignment":"different"');
    expect(result).not.toContain('private documentation');
    expect(hint(direct.replace('userId', 'tenantId'))).toContain('"alignment":"matched"');
    expect(hint(direct, 'look up user UUID')).toContain('"status":"conflict"');
});
test('conflicts, shadowing, unrelated sources and omitted context cannot supply a selection', () => {
    const conflict = hint(direct + peer.replace('tenantId', 'userId'));
    expect(conflict).toContain('"status":"conflict"');
    expect(conflict).not.toContain('"field"');
    expect(hint(direct.replace('row:Row', 'row:Row,find:any'))).toBeUndefined();
    expect(hint(direct.replace('row.userId', "row['userId']"))).toBeUndefined();
    expect(hint(direct.replace('const', 'let'))).toBeUndefined();
    expect(hint(direct, undefined, { compact: true })).toBeUndefined();
    expect(hint(direct, undefined, {}, [model])).toBeUndefined();
    expect(hint(direct, 'unrelated')).toBeUndefined();
});

test('failed staged edits give only generic retry advice and corrected bindings clear it', () => {
    const files = [model, api, { path: '/main.ts', content: imports + direct }];
    const goal = 'Look up tenant id';
    const advice = fieldRetryAdvice(files, goal);
    expect(advice).toContain('vary one field');
    expect(advice).not.toMatch(/tenant|userId|private documentation|find/);
    expect(fieldRetryAdvice(files, 'Look up user id')).toContain('conflicting');
    expect(fieldRetryAdvice([{ ...model, path: '/model.test.ts' }, ...files.slice(1)], goal)).toBeUndefined();
    files[2].content = files[2].content.replace('userId', 'tenantId');
    expect(fieldRetryAdvice(files, goal)).toBeUndefined();
});

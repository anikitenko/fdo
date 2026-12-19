/** @jest-environment node */
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {parse} from '@babel/parser';

test('phase 16 v1 holds evaluation inputs apart from the development cases and scoring plan', () => {
    const digest = createHash('sha256');
    const [tasks, plan] = ['tasks', 'plan'].map(name => {
        const data = readFileSync('tests/evaluation/phase16/' + name + '.json', 'utf8').replaceAll('\r\n', '\n');
        digest.update(data);
        return JSON.parse(data);
    });
    expect(digest.digest('hex')).toBe('4a598917ac7d77252e73536812c5ec929fa72128a60420d03e88813c59f3d1c3');
    expect(tasks.map(t => t.id)).toEqual(plan.evaluation.map(t => t.id));
    expect(new Set(tasks.map(t => t.id)).size).toBe(8);
    expect(plan.evaluation.filter(t => t.control).map(t => t.control)).toEqual(['stale', 'no-match']);
    for (const task of tasks) {
        expect(plan.development).not.toContain(task.id);
        expect(Object.keys(task).sort()).toEqual(['editable', 'files', 'id', 'request']);
        for (const path of task.editable) expect(task.files[path]).toBeTruthy();
        for (const [path, content] of Object.entries(task.files)) {
            if (path.endsWith('.ts')) parse(content, {sourceType: 'module', plugins: ['typescript']});
            if (path.endsWith('.json')) JSON.parse(content);
        }
    }
});

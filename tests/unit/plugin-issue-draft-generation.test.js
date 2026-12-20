/** @jest-environment node */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {resolvePluginIssueDraftGeneration} from '../../src/utils/persistence/pluginIssueDraftGeneration';

let dir;

beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-plugin-issue-draft-gen-'));
});

afterEach(() => {
    fs.rmSync(dir, {recursive: true, force: true});
});

test('resume reuses the persisted draft generation and a fresh start replaces it', () => {
    const first = resolvePluginIssueDraftGeneration(dir, 'Rose Calculator', true);
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(resolvePluginIssueDraftGeneration(dir, 'Rose Calculator', false)).toBe(first);
    const next = resolvePluginIssueDraftGeneration(dir, 'Rose Calculator', true);
    expect(next).toMatch(/^[0-9a-f-]{36}$/);
    expect(next).not.toBe(first);
    expect(resolvePluginIssueDraftGeneration(dir, 'Rose Calculator', false)).toBe(next);
    expect(resolvePluginIssueDraftGeneration(dir, 'Other Draft', false)).not.toBe(next);
});

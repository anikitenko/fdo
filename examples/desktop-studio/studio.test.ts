import test from 'node:test';
import assert from 'node:assert/strict';
import { renderStudio } from './render';

test('new sessions require an application and a connection', () => {
    const html = renderStudio();
    for (const id of ['target', 'choice', 'prompt']) {
        assert.ok(html.includes('for="' + id + '"'));
        assert.ok(html.includes('id="' + id + '"'));
    }
    assert.match(html, /id="start"[^>]*disabled/);
    assert.match(html, /id="chat"[^>]*hidden/);
    assert.match(html, /aria-label="Sessions"/);
});
test('full screen images start off and cancellation is available', () => {
    const html = renderStudio();
    assert.match(html, /id="vision"[^>]*type="checkbox"/);
    assert.doesNotMatch(html, /id="vision"[^>]*checked/);
    assert.match(html, /id="cancel"/);
    assert.match(html, /aria-live="polite"/);
});

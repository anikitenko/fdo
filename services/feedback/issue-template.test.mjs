import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load } from 'js-yaml';
import { draftFields, feedbackTemplate } from '../../examples/developer-insights/github.ts';

test('the plugin draft matches the labeled repository issue template field for field', () => {
    const name = new URL(feedbackTemplate).searchParams.get('template');
    const template = load(
        readFileSync(new URL('../../.github/ISSUE_TEMPLATE/' + name, import.meta.url), 'utf8'),
    );
    assert.deepEqual(template.labels, ['dev-feedback']);
    assert.deepEqual(
        template.body
            .filter((field) => field.id)
            .map((field) => [field.id, field.attributes.label, field.type, !!field.validations?.required]),
        draftFields.filter(([id]) => id !== 'title'),
    );
});

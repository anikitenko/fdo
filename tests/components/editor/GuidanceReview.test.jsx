import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import GuidanceReview from '../../../src/components/editor/GuidanceReview';

const marker = '<!-- fdo-guidance-v1 ' + 'a'.repeat(64) + ' -->';
const rule = 'Run fdo validate . --publishing --json before publishing.';
const evidence = {host: '1.2.3', sdk: 'sdk-1', policy: 'policy-1', revision: 7,
    successes: ['one v2', 'two v3'], failed: 1, exceptions: ['old v1 · failed or rejected'], uses: 5, validations: 3};

function renderReview({reverse = false, destination = 'workspace', proposal, keepPrivate = jest.fn()} = {}) {
    const editor = {scope: () => 'same', baseline: () => 'same', getFiles: () => [], write: jest.fn()};
    const invoke = jest.fn(async input => {
        const instruction = rule + (input.detailed ? ' Resolve remaining registry findings.' : '');
        const delta = input.destination === 'skill' ?
            '---\nname: fdo-publishing-check\ndescription: Verify registry source rules.\n---\n\n' + instruction +
                '\nSigning and uploading require separate authorization.\n' :
            '\r\n\r\n' + marker + '\r\n- ' + instruction + '\r\n';
        return {proposal: proposal || {
            path: input.destination === 'skill' ? 'fdo-publishing-check/SKILL.md' : '/AGENTS.md',
            draftOnly: input.destination === 'skill', delta, evidence: reverse ? undefined : evidence, sdk: 'sdk-1',
        }};
    });
    const cancel = jest.fn();
    render(<GuidanceReview draft={{reverse, id: 'repair', destination}} source={reverse ? null : <strong>Cleared 3 findings</strong>}
        editor={editor} token="v1" invoke={invoke} keepPrivate={keepPrivate} done={jest.fn()} cancel={cancel}/>);
    return {editor, invoke, keepPrivate, cancel};
}

test('the proposed rule comes first, with exact reversal marker and source details available on demand', async () => {
    const {editor, keepPrivate} = renderReview();
    const preview = await screen.findByText('+ ' + rule);
    expect(preview).toBeVisible();
    expect(preview.compareDocumentPosition(screen.getByText('Cleared 3 findings')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText(/2 independent local source passes/)).toHaveTextContent('5 observed tasks · 3 distinct behavioral checks');
    expect(screen.getByText(/1 failed or rejected attempt/)).toHaveTextContent('old v1 · failed or rejected');
    expect(screen.getByLabelText('Full diff')).not.toBeVisible();
    fireEvent.click(screen.getByRole('button', {name: 'Exact file change'}));
    expect(screen.getByLabelText('Full diff')).toBeVisible();
    expect(screen.getByLabelText('Full diff').textContent).toBe('+ \n+ \n+ ' + marker + '\n+ - ' + rule);
    fireEvent.click(screen.getByRole('button', {name: 'Source details'}));
    expect(screen.getByText(/Source revision v7/)).toHaveTextContent('FDO 1.2.3 · SDK sdk-1 · policy policy-1');
    expect(screen.getByText(/Passing sources · one v2, two v3/)).toBeVisible();
    expect(screen.getByRole('button', {name: 'Validate and apply rule'})).toBeDisabled();
    fireEvent.click(screen.getByRole('button', {name: 'Keep private'}));
    expect(keepPrivate).toHaveBeenCalledTimes(1);
    expect(editor.write).not.toHaveBeenCalled();
});

test('verification and audience changes reset approval and expose the exact skill contents', async () => {
    const {editor, invoke} = renderReview();
    fireEvent.click(await screen.findByLabelText(/I approve only/));
    fireEvent.click(screen.getByLabelText('Include the verification step'));
    expect(await screen.findByText('+ ' + rule + ' Resolve remaining registry findings.')).toBeVisible();
    expect(screen.getByLabelText(/I approve only/)).not.toBeChecked();
    fireEvent.click(screen.getByLabelText(/I approve only/));
    fireEvent.change(screen.getByLabelText('Guidance destination'), {target: {value: 'skill'}});
    expect(await screen.findByText('name: fdo-publishing-check')).toBeVisible();
    expect(screen.getByLabelText('Proposed diff')).toHaveTextContent('Signing and uploading require separate authorization.');
    expect(screen.getByLabelText(/I reviewed this draft/)).not.toBeChecked();
    expect(screen.getByRole('button', {name: 'Copy skill draft'})).toBeDisabled();
    expect(screen.queryByRole('button', {name: 'Validate and apply rule'})).toBeNull();
    expect(invoke.mock.lastCall[0]).toMatchObject({destination: 'skill', detailed: true});
    expect(editor.write).not.toHaveBeenCalled();
});

test('reversal shows only the removal for approval with the exact original addition available', async () => {
    const {cancel, keepPrivate} = renderReview({reverse: true});
    expect(await screen.findByText('- ' + rule)).toBeVisible();
    expect(screen.getByLabelText('Full diff').textContent).toContain('- ' + marker);
    expect(screen.queryByLabelText('Guidance destination')).toBeNull();
    expect(screen.queryByLabelText('Include the verification step')).toBeNull();
    expect(screen.getByRole('button', {name: 'Validate and reverse'})).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/I approve only/));
    expect(screen.getByRole('button', {name: 'Validate and reverse'})).toBeEnabled();
    fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(keepPrivate).not.toHaveBeenCalled();
});

test.each([
    [{existing: {conflict: true, location: '/SKILL.md line 7', rule: 'Use native labels.'}}, /Resolve conflicting guidance/],
    [{draftOnly: true, delta: '- Use native labels.\n'}, /Draft only/],
])('blocked plugin guidance cannot be approved or copied', async (proposal, message) => {
    renderReview({destination: 'plugin', proposal: {...proposal, path: '/SKILL.md', evidence: {...evidence, shortcut: 'native'}}});
    expect(await screen.findByText(message)).toBeVisible();
    expect(screen.getByText('Reviewed workspace decision')).toBeVisible();
    expect(screen.queryByRole('checkbox', {name: /I approve only/})).toBeNull();
    expect(screen.queryByRole('button', {name: /Validate and|Copy skill/})).toBeNull();
    expect(screen.getByRole('button', {name: 'Keep private'})).toBeVisible();
});

test('a workspace change before approval clears consent and never writes the stale proposal', async () => {
    const {editor, invoke} = renderReview();
    const consent = await screen.findByLabelText(/I approve only/);
    fireEvent.click(consent);
    editor.baseline = () => 'newer';
    const apply = screen.getByRole('button', {name: 'Validate and apply rule'});
    fireEvent.click(apply);
    expect(await screen.findByRole('alert')).toHaveTextContent('Review the current workspace again.');
    expect(consent).not.toBeChecked();
    expect(apply).toBeDisabled();
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(editor.write).not.toHaveBeenCalled();
});

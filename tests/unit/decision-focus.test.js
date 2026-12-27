/** @jest-environment node */
import {pendingDecisions} from '../../src/utils/ai/generation/decisionAdmission';

// New examples only. Keep the original development / held-out split frozen.
const pairs = [
    ['Should the UI show a warning for a failed clipboard API call?',
        'Should I use a callback for a failed clipboard API call to show a warning?'],
    ['Should the screen restore local state or start fresh?',
        'Should the screen use a shared store or component state?'],
    ['Should the UI use a modal or an inline error when the clipboard API call fails?',
        'Should we use context or a reducer for the error modal?'],
    ['Should the UI confirm before deleting an account?',
        'Should I use a helper to confirm before deleting an account?'],
    ['Should the application show an error if the clipboard API call fails?',
        'Which clipboard API call should I use to show an error?'],
    ['Should the screen remember the last selection when React state resets?',
        'Should I use React context or state for the screen?'],
    ['If the clipboard API call fails, should the application show an error?',
        'If the clipboard API call fails, should I use a callback to show an error?'],
    ['Should we prompt before removing a saved profile?',
        'Should we use a reducer or props for the profile screen?'],
    ['When sdk.copy() fails, should the editor warn the user?',
        'Should I call sdk.copy() to handle the clipboard button?'],
    ['Should the app warn users when the helper throws?',
        'Should I use a helper to warn users when the upload fails?'],
    ['Should the editor preserve draft text after the save method returns?',
        'Should the editor use local state or a shared store to preserve draft text?'],
    ['Should we request clipboard permission if the SDK method fails?',
        'Which SDK method should request clipboard permission?'],
    ['Should the screen show the connection state?',
        'Should the screen use context or props to show the connection state?'],
    ['Should the app ask for confirmation before calling removeAccount()?',
        'Should I implement the confirmation screen with a hook?'],
    ['Should the app display a message when the API call fails?',
        'Should the app display a message when the API call fails, and should I use a helper?'],
];

for (const [outcome, mechanism] of pairs) {
    test.each([[true, outcome], [false, mechanism]])('admit=%s %s', (allow, question) => {
        const item = {question, options: []};
        expect(pendingDecisions([item], [], {})).toEqual({pending: allow ? [item] : [], rejected: !allow});
    });
}

test.each([
    [true, ['Show an error if the clipboard API call fails', 'Stay silent']],
    [false, ['React context', 'Local state']],
    [false, ['Use a reducer', 'Pass props']],
])('classify the alternatives under the same heading %#', (allow, options) => {
    const item = {question: 'Which screen behavior should users see?', options};
    expect(pendingDecisions([item], [], {}).pending).toEqual(allow ? [item] : []);
});

test.each([['/view.ts', false], ['/sync.ts', true]])('scope stays host-controlled for %s', (path, allow) => {
    const item = {question: 'May I edit ' + path + ' if the clipboard API call fails?', options: []};
    const evidence = {paths: ['/view.ts'], availablePaths: ['/sync.ts']};
    expect(pendingDecisions([item], [], evidence).pending).toEqual(allow ? [item] : []);
});

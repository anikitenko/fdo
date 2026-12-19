// No network, provider libraries, previous trial, test oracle or memory store.
// The scripts return indices into a closed set of authored fixture solutions.
function solve(input) {
    const {source, intent, advice, feedback, repeat, path} = input;
    const seed = [...source + intent].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 997, 21) + repeat;
    const careful = input.model === 'A';
    const adaptive = feedback.includes('local behavior') || feedback.includes('compiler') || feedback.includes('publishing');
    const recognized = /declared object|collection|permitted global timer/.test(advice);
    let choice = seed % (careful ? 2 : 4) === 0 ? 2 : 1;
    if (recognized) choice = !careful && seed % 5 === 0 ? 1 : 2;
    if (feedback && (adaptive || seed % 3 === 0)) choice = 2;
    if (intent.includes('shortcut')) choice = advice.includes('platform-neutral') || careful ? 2 : 3;
    return {path, choice};
}
function adapter(model, input) {
    if (model === 'A') return solve({...input, model});
    if (model === 'B') return JSON.parse(JSON.stringify(solve(JSON.parse(JSON.stringify({...input, model})))));
    throw Error('Live models are outside this offline protocol');
}
module.exports = {adapter};

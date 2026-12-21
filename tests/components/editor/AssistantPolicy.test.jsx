import {act, renderHook} from '@testing-library/react';
import useAssistantPolicy from '../../../src/components/editor/useAssistantPolicy';
import {cleanSettings, policyKeys, previewContext, profileName, resolveSettings, routeFor, teamFor} from '../../../src/components/editor/utils/assistantPolicy';

const models = ['primary', 'reviewer'].map((id,i) => ({id, model: 'model-' + i, name: id,
    purpose: 'coding', provider: 'ollama', baseUrl: 'http://localhost:11434', default: !i}));
const hooks = () => renderHook(({workspace, assistants}) => useAssistantPolicy(workspace, assistants),
    {initialProps: {workspace:'sandbox_a', assistants: models}});
afterEach(() => localStorage.clear());

it('pins equal values and inherits each property independently, including false', () => {
    const value = resolveSettings([{draftFiles: false, mode:'reviewer'}, {checks:false, secondary:'peer'}, {draftFiles:true, mode:'reviewer'}]);
    expect(value).toMatchObject({checks:false, draftFiles:true, mode:'reviewer', secondary:'peer', origin:{mode:2, draftFiles:2, checks:1, secondary:1, read:0}});
    expect(profileName(value)).toBe('Custom');
    expect(cleanSettings({read:'yes', checks:false, mode:'unknown', consent:true, token:'secret'})).toEqual({checks:false});
});
it('propagates saved levels to other tasks, isolates workspaces and discards task pins on reopening', () => {
    const one = hooks(), two = hooks();
    act(() => one.result.current.update({checks:false, mode:'fallback'}, 0));
    act(() => one.result.current.update({checks:true, secondary:'reviewer'}, 1));
    act(() => one.result.current.update({mode:'solo', retry:true}, 2));
    expect(one.result.current.value).toMatchObject({mode:'solo', checks:true, retry:true});
    expect(two.result.current.value).toMatchObject({mode:'fallback', checks:true, retry:false, secondary:'reviewer'});
    two.rerender({workspace:'sandbox_b', assistants:models});
    expect(two.result.current.value).toMatchObject({mode:'fallback', checks:false, secondary:''});
    one.unmount();
    expect(hooks().result.current.value).toMatchObject({mode:'fallback', retry:false});
    expect(localStorage.length).toBe(2);
    for (const key of policyKeys('sandbox_a')) expect(localStorage.getItem(key)).not.toMatch(/grant|consent|token|baseUrl/);
});
it('fails closed for missing, duplicate, nonlocal and tool-dependent peers', () => {
    const value = resolveSettings([{mode:'reviewer', secondary:'reviewer'}, {}, {}]);
    for (const other of [{model:models[0].model},{baseUrl:'https://example.org'}, {provider:'codex-cli'}, {disabled:true}]) {
        const rule = {...value, localOnly:true};
        const team = teamFor(rule, [models[0], {...models[1], ...other}]);
        expect(() => routeFor(rule, team)).toThrow();
    }
    expect(teamFor(value, models.slice(0,1)).problem).toMatch(/eligible/);
    expect(routeFor(value, teamFor(value, models))).toMatchObject({mode:'reviewer', chain:[expect.stringContaining('model-1')]});
});
it('consumes consent once, lets a run finish on its frozen profile, and enforces one repair', async () => {
    const one = hooks(), two = hooks();
    act(() => one.result.current.update({mode:'consensus', secondary:'reviewer', retry:true}, 1));
    let finish;
    const start = jest.fn(() => new Promise(resolve => {finish = resolve;}));
    const request = {describe: () => ({text:'check'}), start, onError: jest.fn()};
    act(() => { void one.result.current.request(request); });
    expect(start).not.toHaveBeenCalled();
    const offer = one.result.current.pending;
    act(() => {void offer.confirm(false); void offer.confirm(false);});
    expect(start).toHaveBeenCalledTimes(1);
    act(() => two.result.current.update({mode:'solo', retry:false}, 1));
    expect(one.result.current.value.mode).toBe('consensus');
    expect(one.result.current.allowRetry()).toBe(true);
    expect(one.result.current.allowRetry()).toBe(false);
    await act(async () => finish());
    expect(one.result.current.value.mode).toBe('solo');
    expect(one.result.current.allowRetry()).toBe(false);
});
it.each(['input','model','workspace'])('rejects an offer if %s changes before dispatch', async change => {
    const one = hooks();
    act(() => one.result.current.update({read:false}, 2));
    let text = 'original';
    const start = jest.fn(), onError = jest.fn();
    act(() => { void one.result.current.request({describe: () => ({text}), start, onError}); });
    const offer = one.result.current.pending;
    if (change === 'input') text = 'replacement';
    if (change === 'model') one.rerender({workspace:'sandbox_a', assistants:[{...models[0], model:'different'}]});
    if (change === 'workspace') act(() => one.result.current.update({primary:'reviewer'}, 1));
    await act(() => offer.confirm(false));
    expect(start).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(expect.stringContaining('changed'));
});
it('request waits for approval and settles when the offer is cancelled', async () => {
    const one = hooks();
    act(() => one.result.current.update({mode:'fallback', secondary:'reviewer'}, 0));
    const start = jest.fn();
    let settled;
    act(() => {
        settled = one.result.current.request({describe: () => ({text:'apply'}), start, onError: jest.fn()});
    });
    expect(start).not.toHaveBeenCalled();
    expect(one.result.current.pending).toBeTruthy();
    let outcome;
    const waiting = Promise.resolve(settled).then(value => { outcome = value; });
    act(() => one.result.current.cancel());
    await waiting;
    expect(outcome).toEqual({cancelled: true});
    expect(start).not.toHaveBeenCalled();
});
it('cancels without dispatch and a solo alternative never changes inherited defaults', async () => {
    const one = hooks();
    act(() => one.result.current.update({mode:'fallback', secondary:'reviewer'}, 0));
    const request = {describe: () => ({text:'secret task'}), start:jest.fn(), onError:jest.fn()};
    act(() => { void one.result.current.request(request); });
    const old = one.result.current.pending;
    act(() => one.result.current.cancel());
    await act(() => old.confirm(false));
    expect(request.start).not.toHaveBeenCalled();
    act(() => { void one.result.current.request(request); });
    await act(() => one.result.current.pending.confirm(true));
    expect(request.start.mock.calls[0][0].routing).toMatchObject({enabled:false,mode:'solo',chain:[]});
    expect(one.result.current.value.mode).toBe('fallback');
    act(() => { void one.result.current.request(request); });
    expect(one.result.current.pending).toBeTruthy();
});
it('shows only requested excerpts with filtered credentials, selection and UTF-8 sizes', () => {
    const result = previewContext({prompt:'Review € @one.ts', selection:'apiKey=redact-this',
        files:[{path:'/one.ts',content:'export const v = 1;'}, {path:'/two.ts',content:'private source'}],
        assistants:models, assistant:models[0]});
    expect(result.text).toContain('[FDO_REDACTED]');
    expect(result.text).toContain('export const v');
    expect(result.text).not.toMatch(/redact-this|private source/);
    expect(result.bytes).toBe(Buffer.byteLength(result.text));
});

it('Ask first approves just the applicable actions and never authorizes a retry', async () => {
    const one = hooks();
    act(() => one.result.current.update({read:false, draftFiles:false, checks:false, retry:false}, 0));
    const start = jest.fn(() => expect(one.result.current.allowRetry()).toBe(false));
    const request = {describe: () => ({text:'inspect entry point'}), start, onError: jest.fn()};
    act(() => { void one.result.current.request({...request, readOnly:true}); });
    expect(one.result.current.pending.stops).toEqual(['Read project context']);
    await act(() => one.result.current.pending.confirm(false));
    expect(start).toHaveBeenCalledTimes(1);
    act(() => { void one.result.current.request(request); });
    expect(one.result.current.pending.stops).toEqual(['Read project context','Draft files','Run checks']);
    expect(start).toHaveBeenCalledTimes(1);
});

it('keeps bounded receipts only during the current run history and ignores late delivery', async () => {
    const one = hooks();
    const start = async () => {
        for (let id = 0; id < 14; id++) one.result.current.inspect({id});
    };
    const request = {describe: () => ({text:'review'}), start, onError: jest.fn()};
    await act(() => one.result.current.request(request));
    expect(one.result.current.receipts).toHaveLength(12);
    expect(one.result.current.receipts[0].id).toBe(2);
    act(() => one.result.current.inspect({id:99}));
    expect(one.result.current.receipts.at(-1).id).toBe(13);
    await act(() => one.result.current.request({...request,start: async () => {}}));
    expect(one.result.current.receipts).toEqual([]);
    expect(localStorage.length).toBe(0);
});

import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {destination} from '../../utils/ai/gateway/providerProfile';
import {approvals, cleanSettings, policyKeys, readSettings, resolveSettings, routeFor, teamFor} from './utils/assistantPolicy';

const changed = 'fdo:assistant-policy-changed';
export default function useAssistantPolicy(workspace, assistants, enabled = true, settingsTarget) {
    const [globalKey, workspaceKey] = policyKeys(workspace);
    const [task, setTask] = useState({});
    const [, refresh] = useState(0);
    const [scope, setScope] = useState(2);
    const [page, setPage] = useState('General');
    useLayoutEffect(() => {
        if (settingsTarget) setPage(settingsTarget.page);
    }, [settingsTarget]);
    const [problem, setProblem] = useState('');
    const [pending, setPending] = useState(null);
    const [frozen, freeze] = useState(null);
    const [receipts, setReceipts] = useState([]);
    const active = useRef(null);
    const offered = useRef(null);
    const live = useRef(null);
    const mounted = useRef(true);
    useEffect(() => {
        if (!enabled) return;
        mounted.current = true;
        function reload(e) {
            if (!e.key || e.key === globalKey || e.key === workspaceKey) refresh(n => n + 1);
        }
        window.addEventListener(changed, reload);
        window.addEventListener('storage', reload);
        return () => {
            mounted.current = false;
            const offer = offered.current;
            offered.current = null;
            offer?.settle?.({cancelled: true});
            window.removeEventListener(changed, reload);
            window.removeEventListener('storage', reload);
        };
    }, [globalKey, workspaceKey, enabled]);

    const currentRows = () => enabled ? [readSettings(globalKey), readSettings(workspaceKey), task] : [{}, {}, {}];
    live.current = {currentRows, assistants, workspace};
    const rows = frozen?.rows || currentRows();
    const value = frozen?.value || resolveSettings(rows);
    const team = frozen?.team || teamFor(value, assistants);
    function update(change, level = scope) {
        if (active.current || !enabled) return;
        setProblem('');
        // Merge against the latest stored row so another task's unrelated edits survive.
        const next = cleanSettings({...currentRows()[level], ...change});
        if (level === 2) return setTask(next);
        const key = level === 1 ? workspaceKey : globalKey;
        if (!key) {setProblem('Workspace defaults need an open workspace.'); return;}
        try {
            localStorage.setItem(key, JSON.stringify(next));
            window.dispatchEvent(new Event(changed));
        } catch {setProblem('Could not save assistant defaults in this profile.');}
    }
    const cancel = () => {
        const offer = offered.current;
        offered.current = null;
        setPending(null);
        offer?.settle?.({cancelled: true});
    };
    const inspect = report => {
        if (!active.current) return;
        setReceipts(previous => [...previous.slice(-11), report]);
    };
    // An offer is a single local continuation. No grant, prompt or provider
    // configuration is ever serialized with preferences or conversation history.
    function request({describe, readOnly = false, start, onError, title, writes = false, localApply}) {
        if (!enabled) return start();
        if (active.current || offered.current) {
            onError?.('Another approval is already open. Finish or cancel it before applying.');
            return Promise.resolve({ok: false, cancelled: true});
        }
        const stops = approvals(value, readOnly);
        const input = describe();
        const stamp = route => [route.problem, route.primary && destination(route.primary),
            route.secondary && destination(route.secondary), route.localOnly];
        const signature = JSON.stringify([workspace, rows, input, stamp(team)]);
        const offer = {value, team, title, stops, writes, localApply, input, onError};
        let settle;
        const finished = new Promise(resolve => { settle = resolve; });
        offer.settle = settle;
        offered.current = offer;
        offer.confirm = async solo => {
            if (offered.current !== offer || !mounted.current || active.current) return;
            const now = live.current;
            const nextRows = now.currentRows();
            const next = resolveSettings(nextRows);
            const checked = teamFor(next, now.assistants);
            const fresh = JSON.stringify([now.workspace, nextRows, describe(), stamp(checked)]);
            offered.current = null;
            setPending(null);
            if (signature !== fresh) {
                onError('The request, scope or destination changed. Review the updated task and start again.');
                settle({ok: false, cancelled: false});
                return;
            }
            const chosen = solo ? {...value, mode: 'solo'} : value;
            const route = teamFor(chosen, now.assistants);
            if (route.problem) {
                onError(route.problem);
                settle({ok: false, cancelled: false});
                return;
            }
            const run = {rows, value: chosen, team: route, routing: routeFor(chosen, route), retries: 0};
            active.current = run;
            freeze(run);
            setReceipts([]);
            try {
                const result = await start(run);
                settle(result);
                return result;
            } catch (failure) {
                onError(failure.message);
                settle({ok: false, error: failure.message});
            } finally {
                if (active.current === run) active.current = null;
                if (mounted.current) freeze(null);
            }
        };
        if (team.problem || value.mode !== 'solo' || stops.length) {setPending(offer); return finished;}
        return offer.confirm(false);
    }
    function allowRetry() {
        if (!enabled) return true;
        const run = active.current;
        if (!run?.value.retry || run.retries >= 1) return false;
        run.retries++;
        return true;
    }
    // Read persisted overrides again at each checkpoint, even during a frozen run.
    const repairPolicy = () => {
        if (!enabled) return undefined;
        const current = live.current;
        const settings = resolveSettings(current.currentRows());
        const team = teamFor(settings, current.assistants);
        return [settings, team.primary && destination(team.primary), team.secondary && destination(team.secondary)];
    };
    return {repairPolicy, rows, scope, setScope, page, setPage, update, value, team, problem, assistants,
        pending, cancel, request, active, locked: !!frozen, inspect, receipts, clearReceipts: () => setReceipts([]), allowRetry,
        choose: item => item && update({primary: item.id}, 2)};
}

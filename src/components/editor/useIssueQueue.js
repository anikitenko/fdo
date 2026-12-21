import {useCallback, useEffect, useRef, useState} from 'react';
import {defaultPluginIssuesClient} from './utils/pluginIssuesWorkspace';
import {queueProgress} from './utils/pluginIssueQueue';

// The host owns membership and execution. The monitor observes the same
// snapshot as Issues, even when the Issues panel is not mounted.
export function useIssueQueue(workspace) {
    const [progress, setProgress] = useState(null);
    const [request, setRequest] = useState(null);
    const serial = useRef(0);
    const open = useCallback(priority => setRequest({priority, nonce: ++serial.current}), []);
    const handled = useCallback(() => setRequest(null), []);
    useEffect(() => {
        let sequence = 0;
        const client = defaultPluginIssuesClient();
        const refresh = async () => {
            const ticket = ++sequence;
            try {
                const result = await client.command({op:'list'});
                if (ticket !== sequence) return;
                const view = result?.ok && queueProgress(result.queue, result.issues);
                setProgress(view ? {...view, attempts:result.queue.entries.map(row => row.attemptId).filter(Boolean)} : null);
            } catch {
                if (ticket === sequence) setProgress(null);
            }
        };
        const unsubscribe = client.subscribe(refresh);
        void refresh();
        return () => {
            sequence++;
            unsubscribe();
        };
    }, [workspace]);
    const reviewLabel = attempt => progress?.attempts.includes(attempt)
        ? (progress.active ? 'View queue · ' + progress.position + ' of ' + progress.total : 'View queue summary')
        : undefined;
    return {progress:progress?.active ? progress : null, reviewLabel, request, open, handled};
}

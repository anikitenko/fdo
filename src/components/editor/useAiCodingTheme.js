import {useEffect, useState} from 'react';

const preferenceKey = 'fdo.aiCodingAgent.appearance';
const isTheme = value => value === 'dark' || value === 'light';
const preferenceFor = value => isTheme(value) ? value : 'system';

function readPreference() {
    try {
        return preferenceFor(window.localStorage.getItem(preferenceKey));
    } catch {
        return 'system';
    }
}

export function useAiCodingTheme() {
    const [preference, setPreference] = useState(readPreference);
    const [native, setNative] = useState(null);

    useEffect(() => {
        const bridge = window.electron?.aiCodingAgent;
        let active = true;
        let receivedUpdate = false;
        const unsubscribe = bridge?.onNativeThemeChanged?.(theme => {
            if (!active || !isTheme(theme)) return;
            receivedUpdate = true;
            setNative(theme);
        });
        // Subscribe first. A delayed initial response must never win over an OS update.
        async function load() {
            try {
                const theme = await bridge?.getNativeTheme?.();
                if (active && !receivedUpdate && isTheme(theme)) setNative(theme);
            } catch {
                // Chromium's color-scheme remains live while the bridge is unavailable.
            }
        }
        void load();
        const sync = event => {
            if (event.key === preferenceKey || event.key === null) setPreference(preferenceFor(event.newValue));
        };
        window.addEventListener('storage', sync);
        return () => {
            active = false;
            unsubscribe?.();
            window.removeEventListener('storage', sync);
        };
    }, []);

    const [fallback, setFallback] = useState(() => window.matchMedia?.('(prefers-color-scheme: dark)')?.matches);
    useEffect(() => {
        if (native !== null) return;
        const query = window.matchMedia?.('(prefers-color-scheme: dark)');
        const follow = event => setFallback(event.matches);
        query?.addEventListener?.('change', follow);
        return () => query?.removeEventListener?.('change', follow);
    }, [native]);

    function choose(value) {
        const next = preferenceFor(value);
        setPreference(next);
        try {
            window.localStorage.setItem(preferenceKey, next);
        } catch {
            // Keep this session usable when persistent storage is disabled.
        }
    }

    const system = native ?? (fallback ? 'dark' : 'light');
    return {preference, choose, theme: preference === 'system' ? system : preference};
}

import { browserName, profileOf } from '../../ai/mcp/playwrightExtension';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { AIHostError } from './pluginAiOperations';
import { connectTab, parseTabSnapshot } from './pluginBrowserTools';

export const PICK_TAB = 'fdo.ai.browser.pick.v1';

// Only return fixed codes. MCP diagnostics can contain local paths, tokens and page content.
function pickerError(text) {
    if (/Playwright Extension not found in/i.test(text)) return 'EXTENSION_MISSING';
    if (/extension did not connect|extension connection timed out/i.test(text)) return 'EXTENSION_TIMEOUT';
    if (/refused|denied|cancelled|canceled|rejected/i.test(text)) return 'APPROVAL_DENIED';
    return 'EXTENSION_FAILED';
}

// Belongs to one authenticated worker. The extension presents the browser’s list.
// Only the selected origin crosses into the iframe. The connection and approved origin
// stay in the host for the lifetime of the selection, across AI operations.
export function createTabPicker({ authorize, inventory, confirm, onExtensionError, connect = connectTab }) {
    let pending,
        last = { phase: 'idle' };
    function release(code) {
        const entry = pending;
        pending = undefined;
        last = code ? { phase: 'failed', code } : { phase: 'idle' };
        if (!entry) return;
        clearInterval(entry.guard);
        entry.controller.abort();
        if (entry.connection) {
            entry.connection.client.onclose = entry.previousClose;
            void entry.connection.close().catch(() => {});
        }
    }
    function verify(entry) {
        if (pending !== entry || !authorize(entry.access)) throw new AIHostError('ACCESS_DENIED');
        const choice = inventory().find((item) => item.assistant.id === entry.assistantId);
        if (choice?.fingerprint !== entry.fingerprint) throw new AIHostError('ASSISTANT_STALE');
        return choice;
    }
    function fail(entry, error) {
        if (pending === entry) release(error instanceof AIHostError ? error.code : 'MCP_UNAVAILABLE');
    }
    async function pick(entry) {
        const signal = entry.controller.signal;
        let selecting = false;
        try {
            const selection = verify(entry);
            if (!(await confirm({ selection, access: entry.access, signal }))) throw new AIHostError('APPROVAL_DENIED');
            verify(entry);
            last = { phase: 'awaiting-tab' };
            const connection = await connect(selection.server);
            if (pending !== entry) return await connection.close();
            entry.connection = connection;
            entry.previousClose = connection.client.onclose;
            connection.client.onclose = () => {
                if (pending === entry) release('TAB_CLOSED');
                entry.previousClose?.();
            };
            verify(entry);
            selecting = true;
            const result = await connection.client.request(
                { method: 'tools/call', params: { name: 'browser_snapshot', arguments: {} } },
                CallToolResultSchema,
                // MCP requires a finite RPC timeout. Use the maximum Node timer
                // while the browser waits for a choice. Selected tabs have no deadline.
                { timeout: 0x7fffffff, signal },
            );
            verify(entry);
            const text = result?.content?.[0]?.text;
            if (result?.isError || /^### Error/m.test(text)) throw new AIHostError(pickerError(text));
            if (/^### Open tabs/m.test(text)) throw new AIHostError('MULTIPLE_TABS');
            const page = parseTabSnapshot(result);
            entry.origin = page.origin;
            last = { phase: 'selected', origin: page.origin };
        } catch (error) {
            if (pending !== entry) return;
            const failure = selecting && !(error instanceof AIHostError)
                ? new AIHostError(pickerError(error?.message)) : error;
            fail(entry, failure);
            if (failure?.code === 'EXTENSION_MISSING' || failure?.code === 'EXTENSION_TIMEOUT')
                onExtensionError?.(failure.code, entry.profile, entry.browser);
        }
    }
    function request({ action, assistantId, access } = {}) {
        if (action === 'clear') {
            release();
            return last;
        }
        if (action === 'status') {
            if (pending) {
                try {
                    verify(pending);
                } catch (error) {
                    fail(pending, error);
                }
            }
            return last;
        }
        if (action !== 'choose' || !['inspect', 'interact'].includes(access) || !authorize(access))
            return { phase: 'failed', code: 'ACCESS_DENIED' };
        if (pending && !pending.origin) return { phase: 'failed', code: 'RATE_LIMITED' };
        const selection = inventory().find((item) => item.assistant.id === assistantId);
        if (!selection?.server || !selection.assistant.modes.includes(access))
            return { phase: 'failed', code: 'MCP_UNAVAILABLE' };
        release();
        const entry = { assistantId, access, profile: profileOf(selection.server), browser: browserName(selection.server.browserChannel), fingerprint: selection.fingerprint, controller: new AbortController() };
        pending = entry;
        last = { phase: 'awaiting-approval' };
        entry.guard = setInterval(() => {
            try {
                verify(entry);
            } catch (error) {
                fail(entry, error);
            }
        }, 1000);
        entry.guard.unref?.();
        void pick(entry);
        return last;
    }
    function borrow(selection, access) {
        if (!pending && last.phase === 'idle') return null;
        const entry = pending;
        if (
            !entry?.origin ||
            entry.access !== access ||
            entry.fingerprint !== selection.fingerprint ||
            entry.assistantId !== selection.assistant.id
        ) {
            throw new AIHostError('TAB_CLOSED');
        }
        verify(entry);
        return {
            origin: entry.origin,
            client: entry.connection.client,
            signal: entry.controller.signal,
        };
    }
    return { request, borrow, close: () => release() };
}

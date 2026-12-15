import { focusedTitle, windowsFocus, treeWindow } from './desktopWindowSelection';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { openMcpConnection } from '../../ai/mcp/mcpConnections';
import { AIHostError } from './pluginAiOperations';

const cursorTools = ['Snapshot', 'App', 'Click', 'Type', 'ControlStatus'];
const treeTools = [
    'list_windows',
    'describe_ui',
    'get_element_text',
    'set_element_value',
    'invoke_element_action',
];
export function desktopToolNames(server) {
    if (server.transport !== 'stdio') return [];
    const tools = server.enabledTools;
    if (tools.includes('Snapshot')) return cursorTools.filter((name) => tools.includes(name));
    if (tools.includes('list_windows') && tools.includes('describe_ui'))
        return treeTools.filter((name) => tools.includes(name));
    return [];
}
const deny = (code) => {
    throw new AIHostError(code);
};
const text = (value) => ({ content: [{ type: 'text', text: value }] });
const plain = (value) =>
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 1000 &&
    !/[\x00-\x1f\x7f\u2028-\u202e\u2066-\u2069]/u.test(value);
const ref = { type: 'string', pattern: '^e[0-9]+$' };
const string = {
    type: 'string',
    minLength: 1,
    maxLength: 1000,
    description: 'One line of text without control characters, tabs or line breaks.',
};
const loc = { type: 'array', items: { type: 'integer' }, minItems: 2, maxItems: 2 };
function schema(name, description, properties = {}, required = Object.keys(properties)) {
    return {
        name,
        description,
        inputSchema: { type: 'object', properties, required, additionalProperties: false },
    };
}
// Narrow the advertised schemas too. No server-defined prompts, resources, arbitrary
// executable paths, screenshot files, shell tools or key combinations.
const doubleClickActions = ['double-click', 'double click', 'doubleclick', 'double_click'];
const treeActions = ['activate', 'click', 'press', ...doubleClickActions];
const catalog = [
    schema(
        'Snapshot',
        'Inspect desktop and focused window. Take a new Snapshot after each click or typing action before sending more input. Only use exact control coordinates from the text. Never infer locations from pixels.',
    ),
    schema('App', 'Launch or switch to the session application and return a fresh Snapshot of it.', {
        mode: { type: 'string', enum: ['launch', 'switch'] },
    }),
    schema(
        'Click',
        'Request a left click at the last observed control coordinates. Use clicks=2 for a requested double-click in one action.',
        { loc, clicks: { type: 'integer', enum: [1, 2] } },
        ['loc'],
    ),
    schema(
        'Type',
        'Request typing at these coordinates. Only press Enter if the user requested execution or submission.',
        { loc, text: string, press_enter: { type: 'boolean' } },
        ['loc', 'text'],
    ),
    schema('ControlStatus', 'Release desktop control after an action.'),
    schema('list_windows', 'Locate the session window.'),
    schema('describe_ui', 'Inspect the session window and its elements.', { element_ref: ref }),
    schema('get_element_text', 'Read a field in the inspected tree.', { element_ref: ref }),
    schema('set_element_value', 'Request replacing an editable field.', { element_ref: ref, new_value: string }),
    schema(
        'invoke_element_action',
        'Request one action on the inspected control. For a double-click use its advertised double-click action, or activate if that is the intended operation. Never send two clicks.',
        {
            element_ref: ref,
            action_name: { type: 'string', enum: treeActions },
        },
    ),
];

// MacOS-MCP identifies the focused *window* by its title, but labels controls
// with the localized *application* name. Join the two by bundle identifier.
const bundles = new Map([
    ['terminal', 'com.apple.Terminal'],
    ['microsoft excel', 'com.microsoft.Excel'],
    ['microsoft powerpoint', 'com.microsoft.Powerpoint'],
    ['finder', 'com.apple.finder'],
    ['textedit', 'com.apple.TextEdit'],
    ['calendar', 'com.apple.iCal'],
    ['notes', 'com.apple.Notes'],
    ['safari', 'com.apple.Safari'],
    ['calculator', 'com.apple.calculator'],
    ['preview', 'com.apple.Preview'],
    ['system settings', 'com.apple.systempreferences'],
    ['visual studio code', 'com.microsoft.VSCode'],
]);
// Keep reachable sheets in the window identity so a Save dialog cannot
// be confused with the workbook behind it or a different modal.
const macWindow = /^(.*?) \(([\w.-]+)\) - (?:Active|Fullscreen)(?: - dialog: "[^"\r\n]*")?$/;
function listedApps(body, bundle) {
    const apps = /^\s*Open Applications:\s*\n([\s\S]+?)\n\s*\n/m.exec(body)?.[1];
    return (
        apps
            ?.split(/\r?\n/)
            .map((line) => /^(.+?) \(([\w.-]+)\) - (\w+)(?: - dialog: "[^"\r\n]*")?$/.exec(line.trim()))
            .filter((item) => item && item[2] === bundle) || []
    );
}
function activeApp(body, block) {
    const focused = macWindow.exec(block);
    if (!focused) return '';
    const matches = listedApps(body, focused[2]);
    if (matches.length > 1) return '';
    if (!matches.length) return focused[1];
    return ['Active', 'Fullscreen'].includes(matches[0][3]) ? matches[0][1] : '';
}
// FastMCP serializes a text-only list as JSON. A snapshot with an image
// instead carries a plain text content item alongside the image.
function snapshotText(raw) {
    if (!raw.trimStart().startsWith('[')) return raw;
    try {
        const items = JSON.parse(raw);
        if (Array.isArray(items) && items.length === 1 && typeof items[0] === 'string') return items[0];
    } catch {}
    deny('INVALID_RESPONSE');
}
async function focus(body, target, signal) {
    const block = /^\s*Focused Window:\s*\n([\s\S]+?)\n\s*\n/m.exec(body)?.[1]?.trim();
    if (!block) return '';
    const wanted = target.toLowerCase();
    const mac = macWindow.exec(block);
    if (mac) {
        const app = activeApp(body, block);
        const bundle = bundles.get(wanted);
        if (!app || (bundle && mac[2] !== bundle)) return '';
        return bundle || [app, mac[1], mac[2]].some((name) => name.toLowerCase() === wanted) ? block : '';
    }
    return windowsFocus(body, block, wanted, signal);
}

// Snapshot may include controls for the taskbar, other windows and desktop.
// Keep the focused app's rows. Opt-in images, unlike text, still span the display.
function project(body, block) {
    const lines = body.split(/\r?\n/);
    const app = activeApp(body, block);
    if (app) {
        // A terminal text area and its containing scroll area share a center.
        // Only interactive rows are input targets. Scroll containers are not.
        const fields = body
            .split(/^\s*List of Scrollable Elements:/m, 1)[0]
            .split(/\r?\n/)
            .filter((line) => /^\s*\d+\|/.test(line) && line.split('|')[1] === app);
        return [block, 'id|window|control_type|name|coords|metadata', ...fields].join('\n');
    }
    const title = focusedTitle(block);
    let keep = false,
        hits = 0;
    const rows = [];
    for (const line of lines) {
        const window = /^[│\s├└─]*window "(.*)"\s*$/.exec(line);
        if (window) {
            keep = window[1] === title;
            if (keep) hits++;
        }
        if (keep) rows.push(line);
    }
    return hits === 1 ? [block, ...rows].join('\n') : block;
}

// Only accept a unique coordinate published in a control row. Bind the same row
// across the approval prompt so a moved or replaced control invalidates the action.
function control(body, [x, y]) {
    const point = '(' + x + ',' + y + ')';
    const matches = body.split(/\r?\n/).filter((line) => {
        if (/^\s*\d+\|/.test(line)) return line.split('|')[4] === point;
        const row = /^[│\s├└─]*(?:\[#\d+\] )?(\(-?\d+,-?\d+\)) .+  \[action:/.exec(line);
        return row?.[1] === point;
    });
    // Other applications' menu items can renumber macOS rows when focus changes.
    return matches.length === 1 ? matches[0].trim().replace(/^\d+\|/, '') : '';
}

function actionDescription(name, args) {
    switch (name) {
        case 'App':
            return args.mode === 'launch' ? 'open the app' : 'switch to the app';
        case 'Click':
            return args.clicks === 2 ? 'double-click a control' : 'click a control';
        case 'Type':
            return args.press_enter ? 'type and press Enter' : 'type text';
        case 'invoke_element_action':
            return doubleClickActions.includes(args.action_name) ? 'double-click a control' : 'activate a control';
        case 'set_element_value':
            return 'edit a field';
    }
}
export async function openDesktopTools(server, context, connect = openMcpConnection) {
    const { check, signal, target, vision, approve, snapshot, acted } = context;
    const names = desktopToolNames(server);
    const tools = catalog.filter((tool) => names.includes(tool.name));
    check();
    const report = (label) => context.progress?.('inspecting', label);
    if (!context.acquire) report('Connecting to the desktop server');
    let connection = context.acquire ? await context.acquire(connect) : await connect(server);
    let closing,
        busy = false,
        budget = 32,
        previous = '',
        lastBody = '',
        root;
    const refs = new Map();
    const bundle = bundles.get(target.toLowerCase());
    let localizedName = context.getLocalizedName?.();
    const close = () => {
        if (closing) return closing;
        signal.removeEventListener('abort', disconnect);
        // A turn must never hand an in-flight call to the next bridge.
        closing = context.acquire ? Promise.resolve() : connection.close();
        if (context.acquire && busy && !signal.aborted) context.fail('CANCELLED');
        return closing;
    };
    const disconnect = () => void close().catch(() => {});
    signal.addEventListener('abort', disconnect, { once: true });
    if (signal.aborted) {
        await close();
        deny('CANCELLED');
    }
    async function call(params, options) {
        const { name, arguments: args = {} } = params;
        const shape = tools.find((tool) => tool.name === name)?.inputSchema;
        if (!shape) deny('MCP_UNAVAILABLE');
        // Only errors detected before dispatch can be corrected in this turn.
        // Keep the exact request private and never retry an action on the host.
        const invalid = (hint) => {
            report('Rejected invalid ' + name + ' arguments before execution');
            return { isError: true, ...text('No action was sent. ' + hint) };
        };
        if (
            !args ||
            typeof args !== 'object' ||
            Array.isArray(args) ||
            Object.keys(args).some((k) => !Object.hasOwn(shape.properties, k)) ||
            shape.required.some((k) => !Object.hasOwn(args, k))
        )
            return invalid('Use only the declared arguments for ' + name + '. ' +
                (Object.keys(shape.properties).join(', ') || 'This tool takes no arguments.'));
        const cancelled = options.signal ? AbortSignal.any([signal, options.signal]) : signal;
        const guard = () => {
            check();
            if (closing || cancelled.aborted) deny('CANCELLED');
        };
        const invoke = async (tool, input) => {
            guard();
            if (!names.includes(tool)) deny('MCP_UNAVAILABLE');
            if (tool === 'Snapshot')
                report(
                    name === 'Snapshot' || name === 'App'
                        ? 'Inspecting the active window'
                        : 'Rechecking the window and control',
                );
            else if (tool === 'App' && name !== 'App') report('Restoring focus after approval');
            else if (tool === 'list_windows') report('Finding the application window');
            else if (tool === 'describe_ui') report('Inspecting window controls');
            else if (tool === 'get_element_text') report('Reading the selected field');
            else if (tool === 'ControlStatus') report('Releasing desktop control');
            else report('Asking the server to ' + actionDescription(tool, input));
            const result = await connection.client.request(
                { method: 'tools/call', params: { name: tool, arguments: input } },
                CallToolResultSchema,
                { ...options, signal: cancelled },
            );
            guard();
            if (result.isError) deny('INSPECTION_FAILED');
            const body = result.content
                .filter((c) => c.type === 'text')
                .map((c) => c.text)
                .join('\n');
            if (body.length > 200000) deny('INVALID_RESPONSE');
            return { body: tool === 'Snapshot' ? snapshotText(body) : body, result };
        };
        // Some macOS workers keep stale focus after a launch or switch.
        // Only repeat a read, never a click, launch or keystroke.
        const inspect = async (images, afterSwitch) => {
            const input = { use_vision: images };
            const result = await invoke('Snapshot', input);
            if (
                afterSwitch &&
                context.acquire &&
                process.platform === 'darwin' &&
                !(await focus(result.body, target, cancelled))
            ) {
                guard();
                connection = await context.acquire(connect, true);
                return invoke('Snapshot', input);
            }
            return result;
        };
        const review = async (input, detail) => {
            const approval = await approve({
                name,
                args: input,
                detail,
                description: actionDescription(name, input),
            });
            guard();
            return approval;
        };
        // Return the inspection with the app result so Codex can use the
        // freshly checked controls without another model round trip.
        if (name === 'Snapshot' || name === 'App') {
            let prefix = '';
            if (name === 'App') {
                if (!['launch', 'switch'].includes(args.mode)) return invalid('Use launch or switch.');
                const switchName = localizedName || (process.platform === 'darwin' && bundle) || target;
                const input = { mode: args.mode, name: args.mode === 'switch' ? switchName : target };
                await review(input);
                previous = '';
                prefix = (await invoke(name, input)).body + '\n\n';
                acted();
            }
            const { body, result } = await inspect(vision, name === 'App');
            snapshot();
            // A new inspection supersedes any earlier picture, even if the
            // requested app is no longer in front or the server returns text.
            context.capture?.(undefined);
            // Prefer the observed localized display name. MacOS-MCP otherwise
            // queries every app for its AX title before trying a bundle ID.
            previous = await focus(body, target, cancelled);
            guard();
            const observedBundle = macWindow.exec(previous)?.[2];
            const matches = observedBundle && listedApps(body, observedBundle);
            localizedName =
                matches?.length === 1 &&
                plain(matches[0][1]) &&
                (bundle || matches[0][1].toLowerCase() === target.toLowerCase())
                    ? matches[0][1]
                    : undefined;
            if (!previous)
                return text(
                    prefix +
                        'Target is not confirmed in front. Switch to the session app or ask the user to bring it forward. Inspect again before input.',
                );
            // Cache only a confirmed bundle's localized display name, never
            // coordinates, window titles, element IDs or previous snapshots.
            if (bundle) context.rememberLocalizedName?.(localizedName);
            lastBody = project(body, previous);
            const out = text(prefix + lastBody);
            if (vision) {
                const image = result.content.find(
                    (c) => c.type === 'image' && c.data && ['image/png', 'image/jpeg'].includes(c.mimeType),
                );
                if (image) {
                    out.content.push(image);
                    context.capture?.(image);
                    context.progress?.('generating', 'Screenshot returned for inspection');
                } else {
                    out.content.push({ type: 'text', text: 'Text inspection only. No screenshot was returned.' });
                }
            }
            return out;
        }
        if (name === 'ControlStatus') {
            const result = await invoke(name, { release: true });
            context.progress?.('generating', 'Waiting for Codex');
            return text(result.body);
        }
        let input = args;
        if (name === 'Click' || name === 'Type') {
            if (
                !previous ||
                !Array.isArray(args.loc) ||
                args.loc.length !== 2 ||
                !args.loc.every(Number.isSafeInteger)
            )
                deny('TARGET_CHANGED');
            if (name === 'Click' && 'clicks' in args && ![1, 2].includes(args.clicks))
                return invalid('Use the integer 1 or 2 for clicks.');
            // Capture the approved coordinates independently of the pointer and caller.
            input = { ...args, loc: [...args.loc] };
            if (name === 'Type') {
                if (!plain(args.text))
                    return invalid('Use 1–1000 characters without tabs, line breaks or control characters. For tables, enter one verified field at a time. Never submit unless requested.');
                if ('press_enter' in args && typeof args.press_enter !== 'boolean')
                    return invalid('Use a boolean for press_enter. Only submit when requested.');
                input.press_enter = args.press_enter === true;
            }
            const row = control(lastBody, input.loc);
            if (!row) deny('TARGET_CHANGED');
            const mac = macWindow.exec(previous);
            const refocus = names.includes('App');
            const restore = mac && refocus && localizedName;
            const approval = await review(
                input,
                previous +
                    '\n' +
                    row.slice(0, 180) +
                    (restore
                        ? '\nMouse approval refocuses ' +
                          localizedName +
                          '. Keyboard approval keeps the menu in place.'
                        : refocus
                          ? '\nMay refocus this app after approval.'
                          : ''),
            );
            // Restore focus after approval and always read the current
            // window and control again, even on a reused transport.
            const switchTo = async (name) => {
                const { body } = await invoke('App', { mode: 'switch', name });
                // MacOS-MCP can report a failed switch as a successful text response.
                if (mac && /^(?:Application .+ not found\.|Failed to switch)/i.test(body.trim()))
                    deny('TARGET_CHANGED');
            };
            // A switch closes transient menus even when the app is already
            // frontmost. With no pointer interaction, require an exact fresh match.
            const preserveMenu = approval === 'shortcut' || approval === 'session-approved';
            if (restore && !preserveMenu) await switchTo(localizedName);
            else if (!preserveMenu && mac && context.acquire && process.platform === 'darwin') {
                // Without a verified way to restore focus, don't trust the
                // worker's cached foreground app after the approval dialog.
                connection = await context.acquire(connect, true);
            }
            let fresh = (await inspect(false, restore && !preserveMenu)).body;
            let checked = await focus(fresh, target, cancelled);
            if (!preserveMenu && !restore && !checked && refocus) {
                await switchTo(mac?.[2] || target);
                fresh = (await inspect(false, !!mac)).body;
                checked = await focus(fresh, target, cancelled);
            }
            if (checked !== previous || control(project(fresh, previous), input.loc) !== row)
                deny('TARGET_CHANGED');
        } else if (name === 'list_windows') {
            const { body } = await invoke(name, {});
            root = treeWindow(body, target);
            refs.clear();
            snapshot();
            return text(root ? root.line : 'No unique window. Ask the user for one exact window title.');
        } else {
            const key = args.element_ref;
            if (!root || typeof key !== 'string' || (key !== root.ref && !refs.has(key))) deny('TARGET_CHANGED');
            if (name === 'describe_ui') {
                const { body } = await invoke(name, input);
                for (const match of body.matchAll(/^ *\[(e\d+)\] (.+)$/gm)) refs.set(match[1], match[2]);
                snapshot();
                return text(body);
            }
            if (!refs.has(key)) deny('TARGET_CHANGED');
            if (name === 'get_element_text') {
                const { body } = await invoke(name, input);
                snapshot();
                return text(body);
            }
            if (name === 'set_element_value' && !plain(args.new_value))
                return invalid('Use 1–1000 characters without tabs, line breaks or control characters.');
            const row = refs.get(key);
            if (name === 'invoke_element_action') {
                const action = args.action_name;
                if (!treeActions.includes(action)) return invalid('Use an advertised action.');
                const actions = / actions=([^\r\n]+)$/.exec(row)?.[1].toLowerCase().split('|') || [];
                if (doubleClickActions.includes(action) && !actions.includes(action)) deny('INVALID_REQUEST');
            }
            await review(input, root.app + ' · ' + root.title + '\n' + row.slice(0, 180));
            // The server issues new reference IDs on every read. Recheck the
            // chosen window and inspect the original live element by reference.
            const current = treeWindow((await invoke('list_windows', {})).body, target);
            if (!current || current.app !== root.app || current.role !== root.role || current.title !== root.title)
                deny('TARGET_CHANGED');
            const live = await invoke('describe_ui', { element_ref: key });
            if (/^\[e\d+\] (.+)$/m.exec(live.body)?.[1] !== row) deny('TARGET_CHANGED');
        }
        previous = '';
        root = undefined;
        refs.clear();
        const { body } = await invoke(name, input);
        acted();
        return text(body);
    }
    return {
        close,
        client: {
            getServerCapabilities: () => ({ tools: {} }),
            listTools: async () => {
                if (closing) deny('CANCELLED');
                check();
                return { tools };
            },
            async request(message, _schema, options = {}) {
                if (closing) deny('CANCELLED');
                check();
                if (busy) deny('RATE_LIMITED');
                if (message.method !== 'tools/call') deny('INVALID_REQUEST');
                if (--budget < 0) {
                    context.fail('RATE_LIMITED');
                    deny('RATE_LIMITED');
                }
                busy = true;
                try {
                    const result = await call(message.params, options);
                    if (budget <= 5) {
                        result.content.push({
                            type: 'text',
                            text: budget === 0
                                ? 'FDO tool limit reached. Make no more calls. Report verified progress and unfinished steps.'
                                : 'FDO desktop calls remaining: ' + budget + '. Reserve time to verify and report any unfinished steps.',
                        });
                    }
                    return result;
                } catch (error) {
                    const code = error instanceof AIHostError ? error.code : 'INSPECTION_FAILED';
                    context.fail(code);
                    deny(code);
                } finally {
                    busy = false;
                }
            },
        },
    };
}

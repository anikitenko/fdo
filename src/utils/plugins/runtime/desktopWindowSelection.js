import { foregroundOwner } from './desktopWindowsFocus';

// Parse from the right. A title can contain spaces, including repeated ones.
function windowsRow(line) {
    const parts = /^(.+?)\s+\d+\s+(Normal|Maximized|Minimized|Hidden)\s+\d+\s+\d+\s+([1-9]\d*)$/.exec(line.trim());
    return parts && { title: parts[1], handle: parts[3], status: parts[2] };
}
export function focusedTitle(block) {
    return windowsRow(block.split(/\r?\n/)[2] || '')?.title;
}
function matchesApp(title, wanted) {
    const name = title.toLowerCase();
    return [wanted, wanted.replace(/^microsoft /, '')].some(
        (app) => name === app || [' - ', ' – ', ' — '].some((separator) => name.endsWith(separator + app)),
    );
}

export async function windowsFocus(body, block, wanted, signal) {
    const lines = block.split(/\r?\n/);
    if (lines.length !== 3 || !/^Name\s+Depth\s+Status\s+Width\s+Height\s+Handle/.test(lines[0])) return '';
    const active = windowsRow(lines[2]);
    if (!active || !['Normal', 'Maximized'].includes(active.status)) return '';
    const windows = body.split(/^[ \t]*Opened Windows:[ \t]*\r?\n/m)[1]?.split(/\r?\n\s*\r?\n/)[0];
    const others = (windows || '').split(/\r?\n/).map(windowsRow).filter(Boolean);
    if (others.some((item) => item.title === active.title && item.handle !== active.handle)) return '';
    if (matchesApp(active.title, wanted)) return block;
    // A generic dialog title by itself never identifies an application.
    const owners = others.filter((item) => matchesApp(item.title, wanted) && item.handle !== active.handle);
    if (!owners.length) return '';
    const handles = await foregroundOwner(signal);
    if (handles?.active !== active.handle) return '';
    const matches = owners.filter((item) => item.handle === handles.owner);
    if (matches.length !== 1) return '';
    return block + '\nOwner: ' + matches[0].title + ' (' + handles.owner + ')';
}

// AT-SPI lists top-level dialogs beside their parent frame. Match a single
// application group and prefer its only dialog over the blocked parent.
export function treeWindow(body, target) {
    let group;
    const groups = [];
    for (const line of body.split(/\r?\n/)) {
        const heading = /^(\S.*?)\s+\[toolkit=/.exec(line);
        if (heading) {
            group = { app: heading[1], windows: [] };
            groups.push(group);
        }
        const row = /^\s+\[(e\d+)\] ([^:]+): (.+)$/.exec(line);
        if (group && row)
            group.windows.push({
                app: group.app,
                ref: row[1],
                role: row[2],
                title: row[3],
                line,
            });
    }
    const wanted = target.toLowerCase();
    const apps = groups.filter((g) => g.app.toLowerCase() === wanted);
    if (apps.length > 1) return;
    const isDialog = (w) => /^(?:dialog|file chooser|alert)$/i.test(w.role);
    if (apps.length) {
        const { windows } = apps[0];
        if (windows.length === 1) return windows[0];
        const dialogs = windows.filter(isDialog);
        return dialogs.length === 1 ? dialogs[0] : undefined;
    }
    const titles = groups.flatMap((g) => g.windows).filter((w) => w.title.toLowerCase() === wanted);
    if (titles.length !== 1) return;
    const exact = titles[0];
    if (isDialog(exact)) return exact;
    // With a title-specific target, a sibling dialog can only be attributed
    // to that document when no other parent frame is present.
    const siblings = groups.find((g) => g.windows.includes(exact)).windows;
    const dialogs = siblings.filter(isDialog);
    if (!dialogs.length) return exact;
    if (dialogs.length === 1 && siblings.length === 2) return dialogs[0];
}

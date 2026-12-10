import {STARTER_STYLES} from './starterStyles';

export function viewFiles(title, escapeSource) {
    return {
        '/styles.css': STARTER_STYLES,
        '/text.ts': escapeSource,
        '/index.ts': `import {FDO_SDK} from '@anikitenko/fdo-sdk';
import {Render} from './render';
class StatusView extends FDO_SDK {
    get metadata() { return {name: ${JSON.stringify(title)}, version: '1.0.0', author: 'Your team', description: 'Read-only status view', icon: 'document'}; }
    init(): void {}
    render(): string { return Render(this.metadata.name); }
}
new StatusView();
`,
        '/render.tsx': `import {DOM} from '@anikitenko/fdo-sdk';
import styles from './styles.css';
import {escapeText} from './text';
export function Render(title: string): string {
    const dom = new DOM();
    const heading = dom.createElement('h1', {}, escapeText(title));
    const status = dom.createElement('p', {role: 'status'}, 'No updates yet.');
    return dom.renderHTML(dom.createElement('main', {class: dom.createClassFromStyle(styles.shell)}, heading + status));
}
`,
        '/starter.test.ts': `import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Render} from './render';
test('escapes the heading', () => assert.match(Render('<Team>'), /&lt;Team&gt;/));
test('provides an accessible empty state', () => assert.match(Render('Updates'), /role="status"[^>]*>No updates yet/));
`,
    };
}

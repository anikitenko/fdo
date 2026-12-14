import { DOM } from '@anikitenko/fdo-sdk';
import styles from './styles.css';

export function renderStudio() {
    const dom = new DOM();
    const css = (key: string) => dom.createClassFromStyle(styles[key]);
    const shell = dom.createClassFromStyle({
        ...styles.shell,
        '& *': { boxSizing: 'border-box' },
        '& [hidden]': { display: 'none !important' },
        '& header': { maxWidth: '1620px', margin: '0 auto 18px', gap: '12px' },
        '& h1, & h2': { margin: '0', letterSpacing: '-0.5px', lineHeight: '1.25' },
        '& h1': { fontSize: '21px' },
        '& h2': { fontSize: '17px' },
        '& #state': {
            marginLeft: 'auto',
            fontSize: '13px',
            color: '#88e6cd',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
        },
        '& #state::before': {
            content: '""',
            width: '7px',
            height: '7px',
            borderRadius: '50%',
            background: 'currentColor',
            boxShadow: '0 0 0 4px #81dec818',
        },
        '& #state[data-kind=busy]': { color: '#c6b6ff' },
        '& #state[data-kind=error], & #status[data-kind=error]': { color: '#ffb1ab' },
        '& #compose': { padding: '18px', gap: '12px' },
        '& #review': { flex: '3 1 440px' },
        '& #toolbar': { padding: '12px 14px', borderBottom: '1px solid #303346' },
        '& #filename': { marginRight: 'auto', fontSize: '13px' },
        '& #language': {
            font: 'bold 11px monospace',
            color: '#221d0d',
            background: '#ebd582',
            borderRadius: '4px',
            padding: '3px',
        },
        '& button': { ...styles.button, transition: 'background 150ms, border-color 150ms' },
        '& button:enabled:hover': { background: '#393c52', borderColor: '#797b95' },
        '& button:disabled': { opacity: '0.48', cursor: 'default' },
        '& :focus-visible': { outline: '2px solid #c0adff', outlineOffset: '2px' },
        '& label': { display: 'block', fontWeight: '550', fontSize: '13px', marginBottom: '6px', color: '#d8d9ec' },
        '& select, & textarea': styles.field,
        '& textarea::placeholder': { color: '#9196b0' },
        '& #prompt': { minHeight: '104px', lineHeight: '1.55' },
        '& #refresh, & #blank': {
            marginLeft: 'auto',
            background: 'transparent',
            borderColor: 'transparent',
            color: '#c5b8ff',
        },
        '& #blank': { marginLeft: '0' },
        '& #generate': {
            background: '#bba6ff',
            borderColor: 'transparent',
            color: '#221538',
            flex: '1',
            minHeight: '42px',
            fontSize: '14px',
            fontWeight: '650',
        },
        '& #generate:enabled:hover': { background: '#d4c6ff' },
        '& #cancel, & #clear': { color: '#ffb7b1' },
        '& #log': { maxHeight: '130px', overflow: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
        '& #log:empty, & #status:empty': { display: 'none' },
        '& #log p': {
            margin: '4px 0',
            padding: '8px 10px',
            borderLeft: '2px solid #ad97fb',
            background: '#252739',
            fontSize: '13px',
        },
        '& #log p[data-author=assistant]': { borderColor: '#77ddc0', color: '#a5ebd8' },
        '& #status': { color: '#aff0dc', overflowWrap: 'anywhere', fontSize: '13px' },
        '& #editor-area': { position: 'relative', flex: '1', minHeight: '310px', background: '#11131e' },
        '& #studio-editor, & #fallback': {
            position: 'absolute',
            inset: '0',
            width: '100%',
            height: '100%',
            fontFamily: 'monospace',
        },
        '& #studio-editor, & .ace_gutter': { background: '#11131e' },
        '& #empty p': { maxWidth: '320px' },
        '& #empty strong': { fontSize: '19px', letterSpacing: '-0.4px' },
        '& #review-info': { padding: '14px 16px', borderTop: '1px solid #303346', display: 'grid', gap: '6px' },
        '& #diagnostics': { fontSize: '13px', color: '#c7cce0' },
        '& #diagnostics[data-kind=ok]': { color: '#87e5c8' },
        '& #diagnostics[data-kind=warning]': { color: '#ffcf91' },
        '& #versions-bar': {
            padding: '10px 16px',
            borderTop: '1px solid #303346',
            display: 'flex',
            gap: '10px',
            alignItems: 'flex-start',
            flexWrap: 'wrap',
        },
        '& #history': { flex: '1 1 200px', minWidth: '0' },
        '& summary': { cursor: 'pointer', fontSize: '13px', lineHeight: '34px', fontWeight: '550' },
        '& #preview': {
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
            maxHeight: '200px',
            overflow: 'auto',
            fontSize: '12px',
        },
        '& #confirm': { padding: '12px 16px', background: '#342b42' },
        '& #count': { marginLeft: 'auto', fontSize: '12px', color: '#a6abc2', fontVariantNumeric: 'tabular-nums' },
        '& #privacy': { marginTop: 'auto', fontSize: '12px' },
        '& #tab-picker': { padding: '12px', border: '1px solid #474261', background: '#211f34', borderRadius: '12px' },
        '& #connected-hint': { marginTop: '8px', color: '#bcb6d4', fontSize: '12px' },
        '& #tab-site': {
            overflowWrap: 'anywhere',
            display: 'block',
            marginBottom: '8px',
            color: '#e0d8ff',
            fontSize: '13px',
        },
        '& #choose-tab': { background: '#393154', borderColor: '#746499', color: '#f2eeff', flex: '1' },
        '& #choose-tab:enabled:hover': { background: '#514675' },
        '& #explain': { marginTop: '6px' },
        '& #empty-actions': { justifyContent: 'center' },
        '& #compose h2': { display: 'flex', alignItems: 'center', gap: '9px' },
        '& #compose h2 span': { color: '#c1afff', fontSize: '22px' },
        '& #compose #label-row': { alignItems: 'baseline' },
        '& #compose #shortcut': { fontSize: '12px', color: '#b9bfd6', marginLeft: 'auto' },
    });
    const icon = (name: string) => dom.createElement('i', { class: 'fas fa-' + name, 'aria-hidden': 'true' }, '');
    const button = (id: string, label: string, symbol?: string) =>
        dom.createElement('button', { type: 'button', id }, (symbol ? icon(symbol) : '') + label);
    const row = css('row'),
        panel = css('panel'),
        hint = css('hint');
    return dom.renderHTML(`
    <main class="${shell}">
        <header class="${row}">
            <span class="${css('mark')}" aria-hidden="true">&lt;/&gt;</span>
            <div><h1>Userscript Studio</h1><p class="${hint}">Tampermonkey workspace</p></div>
            <span id="state">New draft</span>
        </header>
        <div class="${css('workspace')}">
            <section class="${panel}" id="compose" aria-label="Assistant">
                <div class="${row}"><h2><span aria-hidden="true">✦</span>Compose</h2>${button('refresh', 'Refresh', 'sync')}</div>
                <div><label for="assistant">Assistant and model</label><select id="assistant"></select></div>
                <div id="browser-source" hidden="hidden">
                    <label for="engine">Browser session</label>
                    <select id="engine" aria-describedby="engine-help">
                        <option value="">Existing tab · Chrome, Edge or Chromium</option>
                        <option value="firefox" disabled="disabled">Firefox · Isolated</option>
                        <option value="webkit" disabled="disabled">WebKit · Isolated</option>
                    </select>
                    <p id="engine-help" class="${hint}" aria-live="polite"></p>
                </div>
                <div>
                    <label for="access">Page access</label>
                    <select id="access" aria-describedby="explain">
                        <option value="text">Prompt only</option>
                        <option value="inspect">Inspect tab · Read only</option>
                        <option value="interact">Inspect and approve clicks</option>
                    </select>
                    <p class="${hint}" id="explain"></p>
                </div>
                <div id="tab-picker" hidden="hidden">
                    <strong id="tab-site" aria-live="polite">No tab selected</strong>
                    <div class="${row}">
                        ${button('choose-tab', 'Choose tab', 'window-restore')}
                        ${button('clear-tab', 'Disconnect')}
                    </div>
                    <p id="connected-hint" class="${hint}" hidden="hidden">Connected until you disconnect or close Studio. Disconnect to change assistant or access.</p>
                </div>
                <div id="log" role="log" aria-label="Conversation"></div>
                <div>
                    <div class="${row}" id="label-row"><label for="prompt">What should change?</label><span id="shortcut"></span></div>
                    <textarea rows="4" id="prompt" maxlength="4000" aria-describedby="privacy" placeholder="Add a search box above the table and highlight matching rows."></textarea>
                </div>
                <div class="${row}">${button('generate', 'Generate script')}${button('cancel', 'Cancel')}</div>
                <div id="status" role="status" aria-live="polite"></div>
                <p class="${hint}" id="privacy">${icon('lock')} Your prompt and current draft go to the assistant. Remove secrets before sending.</p>
            </section>
            <section class="${panel}" id="review" aria-label="Script review">
                <div class="${row}" id="toolbar">
                    <span id="language" aria-hidden="true">JS</span><strong id="filename">draft.user.js</strong>
                    <input type="file" id="file" accept=".js" hidden="hidden" />
                    ${button('import', 'Import', 'file-import')}${button('copy', 'Copy', 'copy')}${button('save', 'Export .user.js', 'download')}
                </div>
                <div id="editor-area">
                    <div id="studio-editor" aria-label="JavaScript editor"></div>
                    <textarea id="fallback" aria-label="Script source" hidden="hidden" spellcheck="false"></textarea>
                    <div id="empty" class="${css('empty')}">
                        <span class="${css('art')}" aria-hidden="true">{ }</span>
                        <strong>Start a userscript</strong>
                        <p class="${hint}">Describe a change in Compose or bring your own JavaScript to edit here.</p>
                        <div class="${row}" id="empty-actions">${button('pick', 'Import script', 'file-import')}${button('blank', 'Start typing', 'pen')}</div>
                    </div>
                </div>
                <div id="review-info">
                    <div class="${row}"><span id="diagnostics" role="status"></span><span id="count"></span></div>
                    <p id="test-result" role="status" class="${hint}"></p>
                </div>
                <div id="versions-bar">
                    <details id="history">
                        <summary>Version history</summary>
                        <label for="versions">Compare the draft with a saved version</label>
                        <select id="versions"></select>
                        <pre id="preview"></pre>
                        <div class="${row}">${button('restore', 'Restore version')}${button('clear', 'Clear history')}</div>
                    </details>
                    ${button('record', 'Save version', 'bookmark')}${button('test', 'Test script', 'play')}
                </div>
                <div class="${row}" id="confirm" hidden="hidden">
                    <span id="warning"></span>${button('accept', 'Confirm')}${button('decline', 'Cancel')}
                </div>
            </section>
        </div>
    </main>`);
}

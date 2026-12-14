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
        '& #task-switch': {
            display: 'flex',
            padding: '4px',
            gap: '4px',
            border: '1px solid #39394f',
            background: '#11131d',
            borderRadius: '13px',
        },
        '& #task-switch button': { background: 'transparent', borderColor: 'transparent', color: '#b8b9d2' },
        '& #task-switch button[aria-pressed=true]': { background: '#383053', borderColor: '#75629c', color: '#efeaff' },
        '& #investigation': { flex: '3 1 440px', minWidth: 0 },
        '& #report-bar': { padding: '16px 20px', borderBottom: '1px solid #33364b', gap: '10px' },
        '& #report-bar h2': { marginRight: 'auto' },
        '& #report-origin': { color: '#91e1d2', overflowWrap: 'anywhere', fontSize: '13px' },
        '& #briefs': { padding: 'clamp(18px, 3vw, 38px)', display: 'grid', gap: '14px' },
        '& #briefs h3': { margin: '0', fontSize: '24px', fontWeight: '600', letterSpacing: '-0.8px' },
        '& #briefs p': { margin: '0 0 8px', color: '#c0c2d9', lineHeight: '1.6' },
        '& #briefs button': {
            display: 'grid',
            gridTemplateColumns: '36px 1fr 18px',
            alignItems: 'center',
            padding: '18px',
            gap: '14px',
            textAlign: 'left',
            whiteSpace: 'normal',
            height: 'auto',
            borderRadius: '14px',
            background: '#202333',
            borderColor: '#393e55',
        },
        '& #briefs button:hover': { background: '#292944', borderColor: '#9988d8' },
        '& #briefs button i': { color: '#ad9bf5', fontSize: '18px', textAlign: 'center' },
        '& #briefs button strong': { display: 'block', fontSize: '15px', marginBottom: '4px' },
        '& #briefs button span': { fontSize: '13px', fontWeight: '400', color: '#bdc3da' },
        '& #briefs button[data-active=yes]': { borderColor: '#8874d1', background: '#2b2642' },
        '& #report': {
            padding: '20px 24px',
            maxHeight: '75vh',
            overflow: 'auto',
            overflowWrap: 'anywhere',
            lineHeight: '1.65',
        },
        '& #report h3': { fontSize: '18px', margin: '22px 0 8px', color: '#e2daff', letterSpacing: '-0.3px' },
        '& #report h3:first-child': { marginTop: 0 },
        '& #report p': { whiteSpace: 'pre-wrap', margin: '0 0 10px', color: '#d7daed' },
        '& #report-meta': {
            padding: '12px 20px',
            color: '#afaeca',
            borderBottom: '1px solid #343648',
            fontSize: '13px',
        },
        '& #report-actions': { padding: '12px 20px', borderTop: '1px solid #343648' },
        '& #experiment': {
            padding: '16px 20px',
            display: 'grid',
            gap: '10px',
            borderBottom: '1px solid #343648',
            background: '#191c2a',
        },
        '& #experiment label': { display: 'flex', alignItems: 'center', gap: '8px', margin: 0 },
        '& #experiment input': { width: '16px', height: '16px', accentColor: '#ad95ff' },
        '& #shots': {
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit,minmax(min(220px,100%),1fr))',
            gap: '12px',
        },
        '& #shots figure': { margin: 0, minWidth: 0 },
        '& #shots figcaption': { color: '#d6cdfa', fontWeight: 600, marginBottom: '6px' },
        '& #shots button': {
            width: '100%',
            padding: 0,
            display: 'block',
            border: 0,
            height: 'auto',
            cursor: 'zoom-in',
        },
        '& #shots button[aria-pressed=true]': { cursor: 'zoom-out' },
        '& #shots img': { width: '100%', borderRadius: '9px', display: 'block' },
        '& #proposal-preview': { padding: '16px 20px', borderBottom: '1px solid #393e55' },
        '& #change-diff': {
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
            maxHeight: '340px',
            overflow: 'auto',
            color: '#bce5dc',
            background: '#121521',
            padding: '12px',
        },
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
        '& #lab': { margin: '18px auto', maxWidth: '1620px', padding: '20px', gap: '16px' },
        '& #lab h2': { marginRight: 'auto' },
        '& #lab label': { display: 'inline-flex', alignItems: 'center', gap: '8px', margin: 0, cursor: 'pointer' },
        '& #lab input[type=checkbox]': { width: '16px', height: '16px', margin: 0, accentColor: '#a995ff' },
        '& #lab-options label': { padding: '9px 12px', border: '1px solid #45495e', borderRadius: '10px' },
        '& #lab-options label:has(:checked)': { background: '#322b51', borderColor: '#9383df' },
        '& #lab-options label:has(:disabled)': { opacity: '.62' },
        '& #lab-selector, & #lab-click': {
            padding: '10px',
            background: '#10121e',
            border: '1px solid #404358',
            borderRadius: '9px',
            color: 'inherit',
            flex: '1 1 180px',
        },
        '& #lab-results': {
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,260px),1fr))',
            gap: '12px',
        },
        '& #lab article': {
            minWidth: 0,
            background: '#10121e',
            padding: '14px',
            borderRadius: '12px',
            border: '1px solid #383c53',
        },
        '& #lab article[data-large=yes]': { gridColumn: '1 / -1' },
        '& #lab article strong': { display: 'block', marginBottom: '10px' },
        '& #lab article img': { width: '100%', display: 'block', borderRadius: '6px', marginBottom: '8px' },
        '& #lab article p': { fontSize: '13px', margin: '8px 0', color: '#c3c5db' },
        '& #lab article span': { color: '#ffc89d' },
        '& #lab article[data-status=passed] span': { color: '#87e5c8' },
        '& #lab-status': { color: '#cdc4ff', flex: '1 1 200px' },
        '& #run-lab': { background: '#b5a5ff', color: '#17142b' },
        '& #proposal pre': {
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
            maxHeight: '320px',
            overflow: 'auto',
            padding: '12px',
            background: '#11131d',
            color: '#d1d8ed',
        },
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
            <div><h1>Userscript Studio</h1><p class="${hint}">Investigate, prototype and test</p></div>
            <div id="task-switch" role="group" aria-label="Workspace">
                ${button('investigate-mode', 'Investigate', 'search')}${button('script-mode', 'Userscript', 'code')}
            </div>
            ${button('open-lab', 'Compare browsers', 'columns')}
            <span id="state">New draft</span>
        </header>
        <div id="workspace" class="${css('workspace')}">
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
                    <div class="${row}" id="label-row"><label id="prompt-label" for="prompt">What should change?</label><span id="shortcut"></span></div>
                    <textarea rows="4" id="prompt" maxlength="4000" aria-describedby="privacy" placeholder="Add a search box above the table and highlight matching rows."></textarea>
                </div>
                <div class="${row}">${button('generate', 'Generate script')}${button('cancel', 'Cancel')}</div>
                <div id="status" role="status" aria-live="polite"></div>
                <p class="${hint}" id="privacy">${icon('lock')} Your prompt and current draft go to the assistant. Remove secrets before sending.</p>
            </section>
            <section class="${panel}" id="investigation" aria-label="Investigation">
                <div id="report-bar" class="${row}">
                    <h2 id="report-heading">Website investigation</h2>
                    <span id="report-origin"></span>
                </div>
                <div id="experiment">
                    <div class="${row}">
                        <label id="draft-opt"><input id="include-draft" type="checkbox"/>Include draft in AI review</label>
                        ${button('edit-draft', 'Add userscript', 'code')}${button('compare-live', 'Preview on copy', 'columns')}
                    </div>
                    <p class="${hint}" id="preview-note"></p>
                    <div id="shots" hidden="hidden"></div>
                    <div class="${row}" id="preview-results" hidden="hidden">
                        <span id="preview-metrics" class="${hint}"></span>${button('handoff', 'Move to source')}
                    </div>
                </div>
                <div id="proposal-preview" hidden="hidden">
                    <h2>Proposed userscript changes</h2>
                    <pre id="change-diff"></pre>
                    <div class="${row}">${button('apply-change', 'Apply to draft')}${button('discard-change', 'Discard')}</div>
                </div>
                <div id="briefs">
                    <h3>What should we look into?</h3>
                    <p>Start with a brief or describe your own goal. Connect a live page for evidence and recommendations.</p>
                    <button type="button" id="design">${icon('code')}<span><strong>Prototype a UI change</strong>Explore a layout improvement before changing the codebase.</span>↗</button>
                    <button type="button" id="seo">${icon('search')}<span><strong>SEO review</strong>Review headings, metadata and discoverability.</span>↗</button>
                    <button type="button" id="accessibility">${icon('universal-access')}<span><strong>Accessibility review</strong>Look for gaps in navigation and controls.</span>↗</button>
                    <button type="button" id="journey">${icon('route')}<span><strong>User journey</strong>Find friction and prioritize improvements.</span>↗</button>
                </div>
                <div id="report-meta" hidden="hidden"></div>
                <div id="report" tabindex="0" aria-label="Recommendations" hidden="hidden"></div>
                <div id="report-actions" class="${row}" hidden="hidden">
                    <span id="report-hint" class="${hint}"></span>${button('propose', 'Propose script')}${button('new-report', 'New investigation')}${button('copy-report', 'Copy report', 'copy')}
                </div>
            </section>
            <section class="${panel}" id="review" hidden="hidden" aria-label="Script review">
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
        <section id="lab" class="${panel}" hidden="hidden" aria-label="Cross-browser tests">
            <div class="${row}"><h2>Compare browsers</h2>${button('close-lab', 'Back to draft')}</div>
            <p class="${hint}">Run the current draft on the same offline page in fresh browsers. No shared tabs, external scripts or Tampermonkey APIs.</p>
            <div id="lab-options" class="${row}">
                <label><input type="checkbox" id="check-chromium" disabled="disabled"/>Chromium</label>
                <label><input type="checkbox" id="check-firefox" disabled="disabled"/>Firefox</label>
                <label><input type="checkbox" id="check-webkit" disabled="disabled"/>WebKit</label>
            </div>
            <p id="lab-help" class="${hint}"></p>
            <div class="${row}">
                <input type="file" accept=".html,.htm" hidden="hidden" id="fixture-file"/>
                ${button('fixture-choose', 'Load HTML', 'file-import')}${button('fixture-reset', 'Use sample')}
                <span id="fixture-name">Sample table</span>
                <input id="lab-click" type="text" maxlength="200" placeholder="Click once · CSS selector (optional)" aria-label="Click once on CSS selector"/>
                <input id="lab-selector" type="text" maxlength="200" placeholder="Expected visible CSS selector (optional)" aria-label="Expected visible CSS selector"/>
            </div>
            <label><input type="checkbox" id="lab-ai" checked="checked"/><span id="lab-ai-label"></span></label>
            <p class="${hint}">AI review shares the draft and test metrics only. Screenshots and HTML stay local. Review changes before applying.</p>
            <div class="${row}"><span id="lab-status" role="status"></span>${button('stop-lab', 'Cancel')}${button('run-lab', 'Review and run', 'play')}</div>
            <strong id="lab-summary" hidden="hidden"></strong><div id="lab-results"></div>
            <div id="proposal" hidden="hidden">
                <h2>Suggested changes</h2>
                <pre id="proposal-diff"></pre>
                <details><summary>Review complete proposal</summary><pre id="proposal-source"></pre></details>
                <div class="${row}">${button('apply-proposal', 'Apply to draft')}${button('dismiss-proposal', 'Discard')}</div>
            </div>
        </section>
    </main>`);
}

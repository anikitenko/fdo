import { DOM } from '@anikitenko/fdo-sdk';
import styles from './styles.css';

export function renderStudio() {
    const dom = new DOM();
    const css = (key: string) => dom.createClassFromStyle(styles[key]);
    const shell = dom.createClassFromStyle({
        ...styles.shell,
        '& *': { boxSizing: 'border-box' },
        '& [hidden]': { display: 'none !important' },
        '& header, & .line': { display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' },
        '& header': { maxWidth: '1370px', margin: '0 auto 20px' },
        '& h1, & h2, & p': { margin: 0 },
        '& h1': { fontSize: '21px', letterSpacing: '-0.6px' },
        '& h2': { fontSize: 'clamp(21px,3vw,29px)', letterSpacing: '-0.8px', lineHeight: '1.25' },
        '& .mark': {
            background: '#332a50',
            color: '#c6aeff',
            display: 'grid',
            placeItems: 'center',
            width: '42px',
            height: '42px',
            borderRadius: '13px',
            fontSize: '19px',
        },
        '& .overline': {
            fontSize: '11px',
            color: '#bbb1df',
            textTransform: 'uppercase',
            letterSpacing: '1.4px',
            fontWeight: 700,
        },
        '& #status': { marginLeft: 'auto', fontSize: '13px', color: '#91e4ce', overflowWrap: 'anywhere' },
        '& #status[data-error=yes]': { color: '#ffb4ad' },
        '& button, & input, & select, & textarea': { font: 'inherit' },
        '& button': {
            cursor: 'pointer',
            padding: '9px 13px',
            background: '#262a3c',
            color: '#e7e6f8',
            border: '1px solid #424860',
            borderRadius: '10px',
            fontWeight: 550,
        },
        '& button.primary': { ...styles.button },
        '& button:hover:not(:disabled)': { borderColor: '#c4aeff', filter: 'brightness(1.1)' },
        '& button:disabled': { opacity: 0.5, cursor: 'not-allowed' },
        '& :focus-visible': { outline: '2px solid #90e3cc', outlineOffset: '3px' },
        '& input:not([type=checkbox]), & select': {
            background: '#111421',
            border: '1px solid #4b506b',
            borderRadius: '10px',
            padding: '11px',
            color: '#eeebfd',
            width: '100%',
            minWidth: 0,
        },
        '& label': { display: 'block', fontWeight: 550, marginBottom: '6px' },
        '& aside': { background: '#151724', padding: '18px', borderRight: '1px solid #35394e' },
        '& #sessions': { display: 'grid', gap: '7px' },
        '& #sessions button': {
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            textAlign: 'left',
            overflowWrap: 'anywhere',
            background: 'transparent',
            borderColor: 'transparent',
            padding: '10px',
            minWidth: 0,
        },
        '& #sessions button[aria-current=true]': { background: '#322b4a', borderColor: '#705c9d' },
        '& #sessions small': { display: 'block', fontSize: '12px', color: '#b8bfd6', marginTop: '3px' },
        '& aside p:last-child': { marginTop: 'auto' },
        '& #setup': {
            padding: 'clamp(20px,4vw,60px)',
            alignSelf: 'center',
            maxWidth: '800px',
            width: '100%',
            margin: 'auto',
            gap: '20px',
        },
        '& #templates': {
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,145px),1fr))',
            gap: '12px',
        },
        '& #templates button': {
            textAlign: 'left',
            display: 'grid',
            gap: '6px',
            alignContent: 'start',
            minHeight: '124px',
            padding: '16px',
            background: '#212536',
        },
        '& #templates i': { fontSize: '20px', color: '#bba5ff', marginBottom: '6px' },
        '& #templates #excel i': { color: '#8ce3bd' },
        '& #templates #powerpoint i': { color: '#ffac88' },
        '& #apps': {
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,210px),1fr))',
            gap: '12px',
        },
        '& #target-field': { position: 'relative', minWidth: 0 },
        '& #app-matches': {
            position: 'absolute',
            left: 0,
            right: 0,
            top: '100%',
            zIndex: 3,
            margin: '4px 0 0',
            padding: '5px',
            border: '1px solid #535a78',
            borderRadius: '10px',
            background: '#202437',
            boxShadow: '0 8px 22px #090b1970',
            maxHeight: '180px',
            overflowY: 'auto',
        },
        '& #app-matches [role=option]': {
            cursor: 'pointer',
            padding: '8px 10px',
            borderRadius: '6px',
            overflowWrap: 'anywhere',
        },
        '& #app-matches [role=option]:hover': { background: '#31364e' },
        '& #app-matches [aria-selected=true]': { background: '#493c70', color: '#fff' },
        '& #templates small': { fontSize: '12px', color: '#bbc2da', fontWeight: 400 },
        '& #templates [aria-pressed=true]': { background: '#302a49', borderColor: '#af93ec' },
        '& #setup .line label': { marginBottom: 0, marginRight: 'auto' },
        '& #setup #choice': { marginTop: '6px' },
        '& #chat': { gap: 0, minHeight: 'min(700px,84vh)' },
        '& #chat-top, & #composer': { padding: '18px 22px', background: '#1d2030' },
        '& #chat-top': { borderBottom: '1px solid #373c52' },
        '& #chat-top div': { marginRight: 'auto', overflowWrap: 'anywhere', minWidth: 0 },
        '& #chat-top h2': { fontSize: '20px' },
        '& #thread': { padding: '24px', flex: '1 1 240px', overflowY: 'auto' },
        '& #thread article': { ...styles.result, marginBottom: '18px', maxWidth: '90%' },
        '& #thread article[data-role=You]': {
            background: '#352d50',
            borderRadius: '14px 14px 4px 14px',
            padding: '12px 16px',
            marginLeft: 'auto',
        },
        '& #thread .speaker': { display: 'block', color: '#9ce1cf', fontSize: '12px', marginBottom: '4px' },
        '& #thread article[data-role=You] .speaker': { color: '#cebaff' },
        '& #thread .reply': { whiteSpace: 'normal' },
        '& #thread .reply > *': { margin: '0 0 10px' },
        '& #thread .reply > :last-child': { marginBottom: 0 },
        '& #thread .reply strong': { color: '#fff', fontWeight: 700 },
        '& #thread .reply ul, & #thread .reply ol': { paddingLeft: '22px' },
        '& #thread .reply table': { display: 'block', overflowX: 'auto', borderCollapse: 'collapse' },
        '& #thread .reply th, & #thread .reply td': { border: '1px solid #404663', padding: '6px 12px', textAlign: 'left' },
        '& #thread .reply th': { color: '#a2ebd6', background: '#22263a' },
        '& #thread .reply blockquote': { borderLeft: '3px solid #bfaaff', paddingLeft: '12px' },
        '& #thread .reply code': { fontFamily: 'ui-monospace, monospace', fontSize: '13px', padding: '2px 5px', background: '#302c46', color: '#dfd4ff', borderRadius: '4px' },
        '& #thread .reply pre': { whiteSpace: 'pre', overflowX: 'auto', background: '#f6f7fc', borderRadius: '8px' },
        '& #thread .reply pre code': { display: 'block', padding: '12px', background: 'transparent', color: '#21263b' },
        '& #thread .capture-thumb': { display: 'block', marginTop: '12px', padding: '5px', maxWidth: '100%', width: '320px', background: '#101321', border: '1px solid #4f5976', borderRadius: '12px', cursor: 'zoom-in' },
        '& .capture-thumb img': { display: 'block', width: '100%', maxHeight: '210px', objectFit: 'contain', borderRadius: '8px' },
        '& .capture-thumb span': { display: 'block', padding: '8px 6px 3px', textAlign: 'left', color: '#b3ecde', fontSize: '12px' },
        '& .capture-preview': { width: '94vw', height: '92vh', margin: 'auto', padding: 0, background: '#10121c', color: '#eef0ff', border: '1px solid #4f5976', borderRadius: '14px' },
        '& .capture-preview[open]': { display: 'flex', flexDirection: 'column' },
        '& .capture-preview::backdrop': { background: 'rgba(4,6,12,.84)' },
        '& .capture-preview > div:first-child': { display: 'flex', alignItems: 'center', gap: '10px', padding: '12px', flexWrap: 'wrap' },
        '& .capture-preview strong': { marginRight: 'auto' },
        '& .capture-stage': { minHeight: 0, flex: 1, overflow: 'auto' },
        '& .capture-stage img': { display: 'block', width: '100%', height: '100%', objectFit: 'contain', cursor: 'zoom-in' },
        '& .capture-stage.full img': { width: 'auto', height: 'auto', maxWidth: 'none', cursor: 'zoom-out' },
        '& #thread .evidence': { display: 'block', marginTop: '10px', color: '#b8bfd6', fontSize: '12px' },
        '& #progress': { background: '#202437', borderBottom: '1px solid #373c52' },
        '& #progress-toggle': {
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            width: '100%',
            textAlign: 'left',
            padding: '12px 20px',
            border: 0,
            background: 'transparent',
            flexWrap: 'wrap',
        },
        '& #progress-toggle:hover': { background: '#292e45' },
        '& #step-label': { flex: '1 1 200px', color: '#f1ecff', fontSize: '13px' },
        '& #step-time, & #steps small': { color: '#bcc5e1', fontVariantNumeric: 'tabular-nums', fontSize: '12px' },
        '& #step-number': { color: '#a2ebd6', fontSize: '12px', fontWeight: 650 },
        '& #progress[data-state=failed] #step-number': { color: '#ffb4ad' },
        '& #progress-toggle[aria-expanded=true] i': { transform: 'rotate(180deg)' },
        '& #steps': {
            padding: '0 22px 10px 45px',
            margin: 0,
            overflowY: 'auto',
            maxHeight: '202px',
            fontSize: '13px',
            color: '#cbd0e4',
        },
        '& #steps li': { padding: '5px 0 5px 4px', borderTop: '1px solid #35394e' },
        '& #steps small': { float: 'right', marginLeft: '8px' },
        '& #steps [aria-current=step]': { color: '#a2ebd6' },
        '& #composer': { borderTop: '1px solid #373c52', gap: '10px' },
        '& #tips': { display: 'flex', gap: '8px', flexWrap: 'wrap' },
        '& #tips button': { fontSize: '12px', borderRadius: '18px' },
        '& #composer .line label': { marginRight: 'auto', fontSize: '13px', color: '#d2d4e3', marginBottom: 0 },
        '& #vision': { accentColor: '#bfaaff' },
        '& #cancel': { color: '#ffb4ad', marginLeft: 'auto' },
        '& #composer[data-running=yes]': {
            display: 'flex',
            flexDirection: 'row-reverse',
            alignItems: 'center',
            justifyContent: 'space-between',
        },
        '& #chat[data-running=yes] #thread': { flexBasis: '150px' },
        '@media (max-width: 760px)': {
            '& #layout': { gridTemplateColumns: 'minmax(0,1fr)' },
            '& #sessions': { display: 'flex', flexWrap: 'wrap' },
            '& aside': { borderRight: 0, borderBottom: '1px solid #35394e' },
            '& #status': { marginLeft: 0 },
        },
    });
    const icon = (name: string) => dom.createElement('i', { class: 'fas fa-' + name, 'aria-hidden': 'true' }, '');
    const muted = css('muted'),
        stack = css('stack');
    const apps = [
        'Adobe Acrobat',
        'Calculator',
        'Calendar',
        'Files',
        'Finder',
        'Firefox',
        'Google Chrome',
        'LibreOffice Calc',
        'LibreOffice Writer',
        'Microsoft Edge',
        'Microsoft Excel',
        'Microsoft PowerPoint',
        'Microsoft Teams',
        'Microsoft Word',
        'Notepad',
        'Notes',
        'Paint',
        'Preview',
        'Safari',
        'Slack',
        'System Settings',
        'Terminal',
        'TextEdit',
        'Visual Studio Code',
        'Windows Terminal',
    ];
    return dom.renderHTML(`<main class="${shell}">
        <header><span class="mark">${icon('desktop')}</span><div><h1>Desktop Studio</h1><p class="${muted}">Application sessions</p></div>
        <span role="status" aria-live="polite" id="status">Checking connections…</span></header>
        <div id="layout" class="${css('grid')} ${css('panel')}">
          <aside class="${stack}"><button id="new" class="primary">${icon('plus')} New session</button>
            <span class="overline">Sessions</span><nav id="sessions" aria-label="Sessions"></nav>
            <p class="${muted}">Sessions share your desktop. One request runs at a time. History stays in memory until closed.</p>
          </aside>
          <section id="setup" class="${stack}">
            <div><p class="overline">New session</p><h2>Which app are you working in?</h2></div>
            <div id="templates">
              <button id="terminal">${icon('terminal')} Terminal<small>Run a command or investigate DNS</small></button>
              <button id="excel">${icon('table')} Microsoft Excel<small>Find Copilot and draft a prompt</small></button>
              <button id="powerpoint">${icon('file-powerpoint')} Microsoft PowerPoint<small>Review slides or draft a Copilot prompt</small></button>
            </div>
            <div id="apps">
              <div><label for="app-list">Application</label><select id="app-list"><option value="">Custom app</option>${apps.map((name) => '<option>' + name + '</option>').join('')}</select></div>
              <div id="target-field"><label for="target">App name or window title</label>
                <input id="target" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="app-matches" autocomplete="off" maxlength="64" placeholder="Type an app or window title"/>
                <div id="app-matches" role="listbox" aria-label="Matching applications" hidden="hidden"></div>
              </div>
            </div>
            <div><div class="line"><label for="choice">Codex assistant and desktop server</label><button id="refresh">${icon('sync')} Refresh</button></div>
            <select id="choice"></select><p class="${muted}" id="help"></p></div>
            <p class="${muted}">Starting a session only sets the context. Approve requests and actions individually or choose Always allow for this session.</p>
            <button class="primary" id="start" disabled="disabled">Start session</button>
          </section>
          <section class="${stack}" id="chat" hidden="hidden">
            <div id="chat-top" class="line"><div><h2 id="name"></h2><p id="connection" class="${muted}"></p><small id="approval-state" hidden="hidden"></small></div><button id="reset-approval" hidden="hidden">Reset approval</button><button id="close">Close session</button></div>
            <div id="progress" hidden="hidden">
              <button id="progress-toggle" aria-controls="steps" aria-expanded="false" title="Show or hide step history">
                <span id="step-number"></span><span id="step-label" aria-live="polite"></span><span id="step-time" role="timer"></span>${icon('chevron-down')}
              </button>
              <ol id="steps" aria-label="Request steps" hidden="hidden"></ol>
            </div>
            <div id="thread" role="log" aria-live="polite"></div>
            <div id="composer" class="${stack}">
              <div id="tips"></div>
              <div id="prompt-field"><label id="prompt-label" for="prompt">Your request</label><textarea id="prompt" class="${css('editor')}" maxlength="1200" placeholder="Ask about this application…"></textarea></div>
              <div class="line"><label id="vision-label"><input id="vision" type="checkbox"/> Share full-screen images and attach the final screenshot</label>
                <button id="cancel" hidden="hidden">Cancel</button><button class="primary" id="send">Send ${icon('arrow-up')}</button></div>
              <p id="activity" class="${muted}" role="status"></p>
            </div>
          </section>
        </div>
    </main>`);
}

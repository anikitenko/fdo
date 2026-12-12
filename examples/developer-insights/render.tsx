import { DOM } from '@anikitenko/fdo-sdk';
import styles from './styles.css';
import { draftFields, feedbackTemplate } from './github';

export function Render() {
    const dom = new DOM();
    const css = (key: string) => dom.createClassFromStyle(styles[key]);
    const el = (tag: string, attrs: Record<string, string>, body = '') => dom.createElement(tag, attrs, body);
    const shell = dom.createClassFromStyle({
        ...styles.shell,
        '& h1': { fontSize: '24px', lineHeight: '1.2', margin: '0 0 4px' },
        '& h2': { fontSize: '18px', lineHeight: '1.35', margin: '0' },
        '& a': { color: '#245f91', textUnderlineOffset: '3px' },
        '& label input, & label textarea': {
            boxSizing: 'border-box',
            width: '100%',
            color: '#203447',
            background: '#fff',
            fontWeight: 'normal',
        },
        '& li': { padding: '10px 0', borderTop: '1px solid #dbe5ed' },
        '& li button': {
            border: 'none',
            background: 'transparent',
            color: '#245f91',
            cursor: 'pointer',
            fontWeight: '600',
            padding: 0,
            textAlign: 'left',
        },
        '& li small': { display: 'block', color: '#516779' },
        '& #continue-on-github': { color: '#fff' },
        '& #continue-on-github[aria-disabled=true]': { background: '#536b7d' },
        '& dialog::backdrop': { background: 'rgb(30 54 75 / 32%)' },
    });
    const icon = (name: string) => el('i', { class: 'fas fa-' + name, 'aria-hidden': 'true' });
    const button = (id: string, label: string, symbol?: string) =>
        el(
            'button',
            { id, type: 'button', class: 'pure-button ' + css('button') },
            (symbol ? icon(symbol) + ' ' : '') + label,
        );
    const fields = draftFields
        .map(([id, label, tag, required]) =>
            el(
                'label',
                { for: 'draft-' + id, class: css('field') },
                label +
                    (required ? ' *' : '') +
                    el(tag, {
                        id: 'draft-' + id,
                        name: id,
                        ...(tag === 'input' ? { type: 'text' } : { rows: '2' }),
                        maxlength: id === 'title' ? '160' : '2000',
                        ...(required ? { required: 'required' } : {}),
                    }),
            ),
        )
        .join('');
    const dialog = (id: string, heading: string, body: string) =>
        el(
            'dialog',
            { id, class: css('dialog'), 'aria-labelledby': id + '-title' },
            el(
                'div',
                { class: css('bar') },
                el('h2', { id: id + '-title' }, heading) + button(id + '-close', 'Close'),
            ) + body,
        );
    return dom.renderHTML(
        el(
            'main',
            { class: shell },
            el(
                'header',
                { class: css('bar') },
                el(
                    'div',
                    {},
                    el('h1', {}, 'Developer Insights') +
                        el('span', { class: css('muted') }, icon('code-branch') + ' anikitenko / fdo'),
                ) + button('new-feedback', 'New feedback', 'plus'),
            ) +
                el(
                    'section',
                    { class: css('panel'), 'aria-labelledby': 'list-title' },
                    el(
                        'div',
                        { class: css('bar') },
                        el(
                            'h2',
                            { id: 'list-title' },
                            'Feedback issues ' + el('span', { class: css('label') }, 'dev-feedback'),
                        ) + button('load-issues', 'Load issues', 'rotate'),
                    ) +
                        el(
                            'p',
                            { id: 'list-status', role: 'status', class: css('muted') },
                            'Load the latest labeled issues from GitHub.',
                        ) +
                        el('ul', { id: 'issues', class: css('list'), 'aria-label': 'Feedback issues' }) +
                        el(
                            'div',
                            { id: 'pages', hidden: 'hidden' },
                            button('previous', 'Previous') + ' ' + button('next', 'Next'),
                        ) +
                        el(
                            'a',
                            {
                                href: 'https://github.com/anikitenko/fdo/issues?q=is%3Aissue+label%3Adev-feedback',
                            },
                            'View on GitHub',
                        ),
                ) +
                dialog(
                    'discussion',
                    'Issue',
                    el('p', { id: 'issue-meta', class: css('muted') }) +
                        el('h3', {}, 'Description') +
                        el('div', { id: 'issue-body', class: css('prose') }) +
                        el('h3', {}, 'Comments') +
                        el('p', { id: 'comment-status', role: 'status', class: css('muted') }) +
                        el('div', { id: 'comments', class: css('prose') }) +
                        el(
                            'div',
                            { id: 'comment-pages', hidden: 'hidden' },
                            button('prev-comments', 'Previous comments') +
                                ' ' +
                                button('next-comments', 'Next comments'),
                        ) +
                        el('a', { id: 'issue-link' }, 'Open issue on GitHub'),
                ) +
                dialog(
                    'draft',
                    'New developer feedback',
                    el(
                        'p',
                        { class: css('muted') },
                        'Continue opens GitHub with these fields in the URL. Review your public report there before submitting. ' +
                            el(
                                'a',
                                { href: 'https://github.com/anikitenko/fdo/blob/main/SECURITY.md' },
                                'Report security concerns privately.',
                            ),
                    ) +
                        el(
                            'div',
                            { id: 'draft-form', class: 'pure-form ' + css('form') },
                            fields +
                                el('p', { id: 'draft-status', role: 'status' }) +
                                el(
                                    'a',
                                    {
                                        id: 'continue-on-github',
                                        role: 'link',
                                        tabindex: '0',
                                        'aria-disabled': 'true',
                                        class: 'pure-button ' + css('primary'),
                                    },
                                    'Continue on GitHub',
                                ),
                        ) +
                        el(
                            'a',
                            { id: 'template-link', href: feedbackTemplate },
                            'Open blank feedback template',
                        ),
                ),
        ),
    );
}

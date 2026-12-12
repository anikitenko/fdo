import { defineRenderOnLoadActions } from '@anikitenko/fdo-sdk';

export function insightActions() {
    return defineRenderOnLoadActions({
        strict: true,
        language: 'typescript',
        handlers: {},
        bindings: [],
        setup: () => {
            // This function is serialized into the sandboxed iframe by the SDK.
            const byId = (id: string) => document.getElementById(id)!;
            const button = (id: string) => byId(id) as HTMLButtonElement;
            const discussion = byId('discussion') as HTMLDialogElement;
            const draft = byId('draft') as HTMLDialogElement;
            const form = byId('draft-form') as HTMLFormElement;
            const template = (byId('template-link') as HTMLAnchorElement).href;
            const events = new AbortController();
            const on = (id: string, event: string, fn: EventListener) =>
                byId(id).addEventListener(event, fn, { signal: events.signal });
            let listPage = 1,
                commentPage = 1,
                current = 0,
                revision = 0,
                loading = false;
            type Issue = {
                number: number;
                title: string;
                description: string;
                state: string;
                comments: number;
            };
            async function request(handler: string, content: Record<string, number>) {
                const reply = await window.createBackendReq('UI_MESSAGE', { handler, content });
                const result = reply?.result ?? reply?.data?.result ?? reply;
                if (result?.kind !== 'success')
                    throw Error(result?.message || 'The plugin could not complete this request.');
                return result.data;
            }
            function errorText(error: unknown) {
                return error instanceof Error ? error.message : 'Request failed.';
            }
            async function comments(n: number) {
                const epoch = ++revision;
                const status = byId('comment-status');
                status.textContent = 'Loading comments…';
                button('prev-comments').disabled = button('next-comments').disabled = true;
                try {
                    const data = await request('issueComments', { number: current, page: n });
                    if (events.signal.aborted || epoch !== revision) return;
                    const rows = data.comments.map((comment: { author: string; body: string }) => {
                        const row = document.createElement('article');
                        const author = document.createElement('strong');
                        author.textContent = comment.author;
                        const body = document.createElement('p');
                        body.textContent = comment.body;
                        row.append(author, body);
                        return row;
                    });
                    byId('comments').replaceChildren(...rows);
                    commentPage = n;
                    status.textContent = rows.length ? 'Page ' + n : 'No comments yet.';
                    byId('comment-pages').hidden = n === 1 && !data.more;
                    button('prev-comments').disabled = n === 1;
                    button('next-comments').disabled = !data.more;
                } catch (error) {
                    if (events.signal.aborted || epoch !== revision) return;
                    status.textContent = errorText(error) + ' Reopen the discussion to retry.';
                    byId('comment-pages').hidden = true;
                }
            }
            function openIssue(issue: Issue) {
                current = issue.number;
                byId('discussion-title').textContent = issue.title;
                byId('issue-meta').textContent = '#' + issue.number + ' · ' + issue.state;
                byId('issue-body').textContent = issue.description || 'No description provided.';
                byId('comments').replaceChildren();
                byId('comment-pages').hidden = true;
                (byId('issue-link') as HTMLAnchorElement).href =
                    'https://github.com/anikitenko/fdo/issues/' + issue.number;
                discussion.showModal();
                if (issue.comments) void comments(1);
                else byId('comment-status').textContent = 'No comments yet.';
            }
            async function load(n: number) {
                if (loading) return;
                loading = true;
                const status = byId('list-status');
                button('load-issues').disabled = true;
                const prev = button('previous'),
                    next = button('next');
                const previousControls = [prev.disabled, next.disabled];
                prev.disabled = next.disabled = true;
                status.textContent = 'Loading GitHub issues…';
                try {
                    const data = await request('listIssues', { page: n });
                    if (events.signal.aborted) return;
                    const rows = data.issues.map((issue: Issue) => {
                        const row = document.createElement('li');
                        const open = document.createElement('button');
                        open.type = 'button';
                        open.textContent = issue.title;
                        open.setAttribute('aria-haspopup', 'dialog');
                        open.onclick = () => openIssue(issue);
                        const meta = document.createElement('small');
                        meta.textContent =
                            '#' +
                            issue.number +
                            ' · ' +
                            issue.state +
                            ' · ' +
                            issue.comments +
                            (issue.comments === 1 ? ' comment' : ' comments');
                        row.append(open, meta);
                        return row;
                    });
                    byId('issues').replaceChildren(...rows);
                    listPage = n;
                    status.textContent =
                        data.total || data.partial
                            ? data.total +
                              (data.total === 1 ? ' issue' : ' issues') +
                              ' · Page ' +
                              n +
                              (data.partial ? ' · Partial results' : '')
                            : 'No issues labeled dev-feedback.';
                    byId('pages').hidden = n === 1 && !data.more;
                    prev.disabled = n === 1;
                    next.disabled = !data.more;
                } catch (error) {
                    if (events.signal.aborted) return;
                    [prev.disabled, next.disabled] = previousControls;
                    status.textContent =
                        errorText(error) +
                        (byId('issues').childElementCount ? ' Showing the previous result.' : '');
                } finally {
                    loading = false;
                    button('load-issues').disabled = false;
                }
            }
            on('load-issues', 'click', () => void load(1));
            on('previous', 'click', () => void load(listPage - 1));
            on('next', 'click', () => void load(listPage + 1));
            on('discussion-close', 'click', () => discussion.close());
            on('discussion', 'close', () => {
                revision++;
            });
            on('prev-comments', 'click', () => void comments(commentPage - 1));
            on('next-comments', 'click', () => void comments(commentPage + 1));
            on('new-feedback', 'click', () => draft.showModal());
            on('draft-close', 'click', () => draft.close());
            const continueLink = byId('continue-on-github') as HTMLAnchorElement;
            function updateDraft() {
                const url = new URL(template);
                continueLink.removeAttribute('href');
                continueLink.setAttribute('aria-disabled', 'true');
                byId('draft-status').textContent = '';
                for (const field of Array.from(
                    form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[name]'),
                )) {
                    const value = field.value.trim();
                    if (field.required && !value) return;
                    if (value) url.searchParams.set(field.name, value);
                }
                if (url.href.length > 7500) {
                    byId('draft-status').textContent =
                        'Shorten the draft to fit the GitHub link, or open the blank template and paste your text.';
                    return;
                }
                continueLink.href = url.href;
                continueLink.setAttribute('aria-disabled', 'false');
            }
            on('draft-form', 'input', updateDraft);
            return () => {
                events.abort();
                revision++;
                if (discussion.open) discussion.close();
                if (draft.open) draft.close();
                byId('issues').replaceChildren();
            };
        },
    });
}

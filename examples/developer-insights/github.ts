const repo = 'https://api.github.com/repos/anikitenko/fdo';
const pageSize = 15;
export const feedbackTemplate =
    'https://github.com/anikitenko/fdo/issues/new?template=developer_feedback.yml';

export const draftFields = [
    ['title', 'Title', 'input', true],
    ['observation', 'What happened?', 'textarea', true],
    ['expected', 'Expected behavior', 'textarea', false],
    ['environment', 'Component and version', 'input', false],
    ['reproduction', 'Reproduction steps or reference', 'textarea', false],
    ['suggestion', 'Workaround or suggestion', 'textarea', false],
] as const;

function positive(value: unknown, limit = Number.MAX_SAFE_INTEGER): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= limit;
}
function excerpt(body: unknown, limit: number) {
    if (body == null) return '';
    if (typeof body !== 'string') throw Error('Unexpected GitHub response.');
    return body.length > limit ? body.slice(0, limit) + '\n[… continued on GitHub]' : body;
}

async function githubJson(url: string, request: typeof fetch) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
        const response = await request(url, {
            method: 'GET',
            redirect: 'error',
            credentials: 'omit',
            headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'FDO-Developer-Insights' },
            signal: controller.signal,
        });
        if (response.status === 403 || response.status === 429)
            throw Error('GitHub denied or rate-limited this request. Try again later.');
        if (!response.ok || !response.body) throw Error('GitHub returned HTTP ' + response.status + '.');
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let bytes = 0,
            text = '';
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            if (bytes > 2 * 1024 * 1024)
                throw Error('GitHub response is too large. View this discussion on GitHub.');
            text += decoder.decode(value, { stream: true });
        }
        return {
            json: JSON.parse(text + decoder.decode()),
            more: /;\s*rel="next"/.test(response.headers.get('link') || ''),
        };
    } finally {
        clearTimeout(timer);
        controller.abort();
    }
}

export async function issuePage(page: number, request: typeof fetch = fetch) {
    if (!positive(page, Math.ceil(1000 / pageSize))) throw Error('Invalid issue page.');
    const params = new URLSearchParams({
        q: 'repo:anikitenko/fdo is:issue label:dev-feedback',
        sort: 'updated',
        order: 'desc',
        per_page: String(pageSize),
        page: String(page),
    });
    const { json } = await githubJson('https://api.github.com/search/issues?' + params, request);
    if (
        !Number.isSafeInteger(json?.total_count) ||
        json.total_count < 0 ||
        !Array.isArray(json.items) ||
        json.items.length > pageSize ||
        typeof json.incomplete_results !== 'boolean'
    )
        throw Error('Unexpected GitHub search result.');
    const issues = json.items.map((item: Record<string, unknown>) => {
        if (
            item?.repository_url !== repo ||
            item.pull_request ||
            !positive(item.number) ||
            typeof item.title !== 'string' ||
            !['open', 'closed'].includes(String(item.state)) ||
            !Array.isArray(item.labels) ||
            !item.labels.some((label) => label?.name === 'dev-feedback') ||
            !Number.isSafeInteger(item.comments) ||
            Number(item.comments) < 0
        )
            throw Error('Unexpected issue in GitHub search results.');
        return {
            number: item.number,
            title: item.title.slice(0, 256),
            state: String(item.state),
            comments: Number(item.comments),
            description: excerpt(item.body, 3000),
        };
    });
    return {
        issues,
        total: json.total_count,
        partial: json.incomplete_results,
        more: page * pageSize < Math.min(1000, json.total_count),
    };
}

export async function commentPage(number: number, page: number, request: typeof fetch = fetch) {
    if (!positive(number) || !positive(page, 1000)) throw Error('Invalid discussion page.');
    const { json, more } = await githubJson(
        repo + '/issues/' + number + '/comments?per_page=10&page=' + page,
        request,
    );
    if (!Array.isArray(json) || json.length > 10) throw Error('Unexpected GitHub comments response.');
    return {
        comments: json.map((item) => {
            if (item?.issue_url !== repo + '/issues/' + number || typeof item.body !== 'string')
                throw Error('Unexpected GitHub comment.');
            return {
                author: excerpt(item.user?.login, 80) || 'Deleted account',
                body: excerpt(item.body, 2000),
            };
        }),
        more: more && page < 1000,
    };
}

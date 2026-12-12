import { issuePreview, submitIssue, lookupIssues, reconcileIssue } from './github.mjs';
import { createHash } from 'node:crypto';
import { diagnostics } from './diagnostics.mts';
import path from 'node:path';
import fs from 'node:fs';
import { parseReport, jsonSchema, maxBytes } from './contract.mts';
import { withStore, save, list, summarize, overview, details, statuses } from './store.mjs';

async function readInput(file) {
    const chunks = [];
    let size = 0;
    if (file !== '-' && !fs.lstatSync(file).isFile()) throw Error('Expected a regular report file');
    const stream =
        file === '-'
            ? process.stdin
            : fs.createReadStream(file, {
                  flags: fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | fs.constants.O_NONBLOCK,
              });
    try {
        if (file !== '-') {
            await new Promise((resolve, reject) => stream.once('open', resolve).once('error', reject));
            const stat = fs.fstatSync(stream.fd);
            if (!stat.isFile() || stat.size > maxBytes || stat.nlink !== 1)
                throw Error('Expected a single regular report file under 32 KiB');
        }
        for await (const chunk of stream) {
            size += chunk.length;
            if (size > maxBytes) throw Error('Report exceeds 32 KiB');
            chunks.push(chunk);
        }
        try {
            return JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
            throw Error('Invalid report JSON');
        }
    } finally {
        stream.destroy();
    }
}
export function registerFeedback(program, emit, versions) {
    const group = program
        .command('feedback')
        .description('Manage local developer findings')
        .option('--store <directory>', 'Private feedback directory');
    const store = (fn) => withStore(group.opts().store || process.env.FDO_FEEDBACK_STORE, fn);
    const show = (name, value) =>
        emit('feedback ' + name, value, () => console.log(JSON.stringify(value, null, 2)));
    group.command('schema').action(() => show('schema', jsonSchema));
    group
        .command('doctor')
        .requiredOption('--scope <scope>', 'versions or runtime')
        .action(({ scope }) => {
            show('doctor', diagnostics(scope, versions));
        });
    for (const name of ['create', 'validate', 'import']) {
        group
            .command(name + ' <file>')
            .description('Read bounded JSON from a file or - for stdin')
            .action(async (file) => {
                const report = parseReport(await readInput(file), name === 'create');
                show(name, name === 'validate' ? { valid: true } : store((db) => save(db, report)));
            });
    }
    for (const name of ['list', 'summarize', 'overview']) {
        group
            .command(name)
            .option('--verification <state>').option('--severity <level>').option('--since <date>').option('--until <date>')
            .option('--category <name>')
            .option('--component <name>')
            .option('--sdk <version>')
            .option('--shared-project <id>', 'Query the nonprivate project scope (use - for unassigned reports)')
            .option('--status <status>')
            .action((filters) => {
                const scope=filters.sharedProject ? {project:filters.sharedProject==='-'?null:filters.sharedProject} : undefined;
                if (name === 'overview') return show(name,{...store(db=>overview(db,filters,scope)),createdAt:new Date().toISOString()});
                const rows = store((db) => list(db, filters,scope));
                show(name, name === 'list' ? { findings: rows } : summarize(rows));
            });
    }
    group.command('inspect <id>').action((id) =>
        show(
            'inspect',
            store((db) => details(db, id)),
        ),
    );
    group.command('delete <id>').action((id) =>
        show(
            'delete',
            store((db) => ({ deleted: db.prepare('DELETE FROM reports WHERE id=?').run(id).changes })),
        ),
    );
    group
        .command('prune')
        .requiredOption('--days <days>', 'Delete observations received more than this many days ago')
        .action(({ days }) => {
            if (!/^[1-9]\d{0,4}$/.test(days)) throw Error('Expected a positive retention period');
            show(
                'prune',
                store((db) => ({
                    deleted: db
                        .prepare('DELETE FROM reports WHERE received < ?')
                        .run(Date.now() - Number(days) * 86400000).changes,
                })),
            );
        });
    group
        .command('review <id> <status>')
        .requiredOption('--evidence <reference>', 'Maintainer evidence reference')
        .action((id, status, opts) => {
            if (!statuses.includes(status) || !/^[\w.-]{1,96}$/.test(opts.evidence))
                throw Error('Invalid status or evidence reference');
            show(
                'review',
                store((db) => {
                    const previous = details(db, id);
                    if (status === 'regression-verified' && previous.status !== 'resolved')
                        throw Error('Resolve the finding before recording a passing regression');
                    if (previous.reviews.length >= 128) throw Error('Review history limit reached');
                    db.prepare('INSERT INTO reviews VALUES(?,?,?,?,?)').run(
                        id,
                        previous.revision + 1,
                        status,
                        opts.evidence,
                        new Date().toISOString(),
                    );
                    db.prepare('UPDATE reports SET status=?,review=?,revision=revision+1 WHERE id=?').run(
                        status,
                        opts.evidence,
                        id,
                    );
                    return { id, status };
                }),
            );
        });
    group
        .command('group <id> <target>')
        .description('Use another report ID, separate, or auto')
        .action((id, target) => {
            show(
                'group',
                store((db) => {
                    const current = details(db, id);
                    const value =
                        target === 'auto'
                            ? null
                            : target === 'separate'
                              ? createHash('sha256').update(current.report.id).digest('hex')
                              : details(db, target).fingerprint;
                    db.prepare('UPDATE reports SET groupOverride=?,revision=revision+1 WHERE id=?').run(
                        value,
                        id,
                    );
                    return { id, fingerprint: details(db, id).fingerprint };
                }),
            );
        });
    group
        .command('export <id>')
        .requiredOption('-o, --output <file>')
        .action((id, opts) => {
            const { report } = store((db) => details(db, id));
            const temp = fs.mkdtempSync(path.join(path.dirname(opts.output), '.feedback-export-'));
            try {
                const staging = path.join(temp, 'report');
                fs.writeFileSync(staging, JSON.stringify(report), { flag: 'wx', mode: 0o600, flush: true });
                fs.linkSync(staging, opts.output);
            } finally {
                fs.rmSync(temp, { recursive: true, force: true });
            }
            show('export', { id, exported: true });
        });
    group
        .command('issue-preview <id>')
        .requiredOption('--repo <owner/repo>')
        .action((id, { repo }) => {
            show(
                'issue-preview',
                store((db) => issuePreview(db, id, repo)),
            );
        });
    group
        .command('reconcile <id> <number>')
        .requiredOption('--repo <owner/repo>')
        .action(async (id, number, { repo }) => {
            show(
                'reconcile',
                await reconcileIssue(store, id, repo, number, process.env.FDO_FEEDBACK_GITHUB_TOKEN),
            );
        });
    group
        .command('issue-lookup <id>')
        .requiredOption('--repo <owner/repo>')
        .action(async (id, { repo }) => {
            show('issue-lookup', await lookupIssues(store, id, repo, process.env.FDO_FEEDBACK_GITHUB_TOKEN));
        });
    group
        .command('submit <id>')
        .requiredOption('--repo <owner/repo>')
        .requiredOption('--approve <digest>', 'Approve exact reviewed payload and destination')
        .action(async (id, { repo, approve }) => {
            show(
                'submit',
                await submitIssue(store, id, repo, approve, process.env.FDO_FEEDBACK_GITHUB_TOKEN),
            );
        });
}

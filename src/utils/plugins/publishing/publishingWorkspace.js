import ignore from 'ignore';
import {PUBLISHING_EXCLUSIONS} from './publishingSourcePolicy';
import {checkPublishingFiles, preparePublishingFiles} from './publishingCheck';

// In-memory equivalent of readPublishingSource. No paths supplied by a
// renderer are resolved on disk, and no plugin code is loaded or executed.
export function checkPublishingWorkspace(entries) {
    try {
        const excluded = ignore();
        const patterns = entries.find(file => file.path === '/.fdoignore' || file.path === '.fdoignore')?.content;
        if (patterns != null) excluded.add(patterns.toString().split(/\r?\n/).filter(Boolean));
        excluded.add(PUBLISHING_EXCLUSIONS);
        const files = Object.create(null);
        for (const {path, content} of entries) {
            const name = path.replace(/^\//, '');
            if (excluded.ignores(name)) continue;
            if (Object.hasOwn(files, name)) throw new Error('Duplicate publishing path: ' + name);
            if (typeof content !== 'string' && !Buffer.isBuffer(content)) throw new Error('Unsupported source: ' + name);
            files[name] = content;
        }
        const prepared = preparePublishingFiles(files);
        const {valid, errors, notes} = checkPublishingFiles(prepared.files, prepared.notes);
        return {valid, errors, notes};
    } catch (error) {
        return {valid: false, errors: [error.message], notes: []};
    }
}

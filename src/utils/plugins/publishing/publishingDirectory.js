import {PUBLISHING_EXCLUSIONS} from './publishingSourcePolicy';
import fs from 'node:fs/promises';
import path from 'node:path';
import {getIgnoreInstance} from '../../filesystem/getIgnoreInstance';
import {getAllFilesWithIgnorance} from '../../filesystem/getAllFilesWithIgnorance';
import {checkPublishingFiles, preparePublishingFiles} from './publishingCheck';
import {MAX_EXPANDED_BYTES, MAX_FILE_BYTES} from './registryPolicy/source-archive';

export async function readPublishingSource(directory) {
    const ignore = await getIgnoreInstance(directory, [], {includeDist: true});
    ignore.add(PUBLISHING_EXCLUSIONS);
    const paths = await getAllFilesWithIgnorance(directory, relative => !ignore.ignores(relative.replace(/\\/g, '/')));
    if (paths.length > 998) throw new Error('Registry archives allow at most 1,000 files including signing files.');
    let total = 0;
    const files = Object.create(null);
    for (const file of paths) {
        const stat = await fs.lstat(file);
        if (!stat.isFile()) throw new Error('Only regular source files can be published.');
        total += stat.size;
        if (stat.size > MAX_FILE_BYTES || total > MAX_EXPANDED_BYTES) throw new Error('Registry source exceeds the 1 MiB per-file or 32 MiB total limit.');
        files[path.relative(directory, file).split(path.sep).join('/')] = await fs.readFile(file);
    }
    return files;
}

export async function checkPublishingDirectory(directory) {
    try {
        const {files, notes} = preparePublishingFiles(await readPublishingSource(directory));
        return checkPublishingFiles(files, notes);
    }
    catch (error) {return {valid: false, errors: [error.message], notes: []};}
}

import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {MAX_IMAGE_BYTES} from '../gateway/messageContext';

// The CLI only accepts paths. Use the host-created isolated directory and
// never expose a user's original filename, path, or file metadata to Codex.
export async function writeCodexImage(directory, image) {
    const prefix = 'data:image/png;base64,';
    if (typeof image !== 'string' || !image.startsWith(prefix) || image.length > MAX_IMAGE_BYTES * 4 / 3 + 24) {
        throw new Error('Reattach a screenshot up to 5 MB.');
    }
    const bytes = Buffer.from(image.slice(prefix.length), 'base64');
    if (bytes.length > MAX_IMAGE_BYTES || !bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
        throw new Error('Invalid screenshot. Attach the image again.');
    }
    const path = join(directory, 'fdo-image-' + randomUUID() + '.png');
    await writeFile(path, bytes, {flag: 'wx', mode: 0o600});
    return path;
}

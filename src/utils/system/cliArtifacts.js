import fs from 'node:fs/promises';
import {HOST_PLUGIN_FEATURE_FLAGS} from '../sdk/pluginHostContract';
import path from 'node:path';
import {stableStringify, validateRegistryCertificate} from './registrySigning';
import {inspectReleaseArchive} from '../plugins/publishing/registryPolicy/release-archive';
import {randomUUID, createHash, verify} from 'node:crypto';
import {exportArchive} from '../plugins/exporting/exportArchive';
import {readPublishingSource} from '../plugins/publishing/publishingDirectory';
import {preparePublishingFiles, requirePublishingFiles} from '../plugins/publishing/publishingCheck';
import {MAX_ARCHIVE_BYTES} from '../plugins/publishing/registryPolicy/source-archive';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');

export async function packageWorkspace(directory, output) {
    if (path.extname(output).toLowerCase() !== '.zip') throw new Error('Choose a .zip output file.');
    const {files, notes} = preparePublishingFiles(await readPublishingSource(directory));
    const report = requirePublishingFiles(files, notes);
    const bytes = await exportArchive(files);
    if (bytes.length > MAX_ARCHIVE_BYTES) throw new Error('Package exceeds the registry ZIP size limit.');
    await writeNewArtifact(output, bytes);
    return {path: output, sha256: digest(bytes), bytes: bytes.length, signed: false, report};
}

export async function verifyArtifact(file, expected, {certificate, root} = {}) {
    if (!/^[a-f0-9]{64}$/i.test(expected)) throw new Error('Supply the expected 64-digit SHA-256 digest.');
    if (Boolean(certificate) !== Boolean(root)) throw new Error('Supply both --certificate and --root for signature verification.');
    const signedChunks = [];
    let size = 0;
    const handle = await fs.open(file);
    const hash = createHash('sha256');
    try {
        if (!(await handle.stat()).isFile()) throw new Error('Expected a regular artifact file.');
        for await (const chunk of handle.createReadStream({autoClose: false})) {
            hash.update(chunk);
            if (certificate) {
                size += chunk.length;
                if (size > MAX_ARCHIVE_BYTES) throw new Error('Signed archive exceeds the registry size limit.');
                signedChunks.push(chunk);
            }
        }
    } finally {await handle.close();}
    const sha256 = hash.digest('hex');
    if (sha256 !== expected.toLowerCase()) throw Object.assign(new Error('Artifact checksum mismatch.'), {code: 'CHECKSUM_MISMATCH'});
    if (!certificate) return {path: file, sha256, check: 'sha256'};
    const {embeddedSigning} = await inspectReleaseArchive(Buffer.concat(signedChunks), undefined, HOST_PLUGIN_FEATURE_FLAGS);
    if (!embeddedSigning) throw new Error('This archive has no registry signature.');
    const leaf = validateRegistryCertificate(await fs.readFile(certificate, 'utf8'), await fs.readFile(root, 'utf8'));
    const fingerprint = digest(leaf.publicKey.export({type: 'spki', format: 'der'}));
    if (embeddedSigning.metadata.signerFingerprint !== fingerprint ||
        !verify('sha256', Buffer.from(stableStringify(embeddedSigning.metadata)), leaf.publicKey, Buffer.from(embeddedSigning.signature, 'base64'))) {
        throw Object.assign(new Error('Archive signature does not match the supplied developer certificate.'), {code: 'INVALID_SIGNATURE'});
    }
    return {path: file, sha256, check: 'offline-registry-signature', signerFingerprint: fingerprint};
}

export async function writeNewArtifact(output, bytes) {
    const temporary = output + '.' + randomUUID() + '.tmp';
    try {
        await fs.writeFile(temporary, bytes, {flag: 'wx', mode: 0o600});
        await fs.link(temporary, output);
    } finally {await fs.rm(temporary, {force: true});}
}

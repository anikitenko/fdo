import {readPublishingSource} from './publishingDirectory';
export {readPublishingSource, checkPublishingDirectory} from './publishingDirectory';
import fs from 'node:fs/promises';
import {certificateStorage} from '../../persistence/certificateStorage';
import {registryIdentityLifecycle} from '../../system/registryIdentity';
import {officialRegistry} from '../../system/officialRegistry';
import {organizationRegistries} from '../../system/organizationRegistries';
import {registryCertificateSelection} from '../../system/certificateDisplay';
import {signRegistryFiles} from '../../system/registrySigning';
import {exportArchive} from '../exporting/exportArchive';
import {preparePublishingFiles, requirePublishingFiles} from './publishingCheck';
import {MAX_ARCHIVE_BYTES, MAX_EXPANDED_BYTES} from './registryPolicy/source-archive';

export async function createRegistryArchive(directory, signerId, {onProgress = () => {}} = {}) {
    onProgress('reading-source');
    const {files, notes} = preparePublishingFiles(await readPublishingSource(directory));
    onProgress('checking-registry');
    const report = requirePublishingFiles(files, notes); // Fail before Keychain or online signing operations.
    const {id, scope} = registryCertificateSelection(signerId) || {id: signerId, scope: 'registry'};
    const entry = certificateStorage.list(scope).find(cert => cert.id === id && cert.kind === 'developer' && cert.hasPrivateKey);
    if (!entry) throw new Error('Choose an imported registry developer certificate. Run fdo sign list.');
    const {registry, lifecycle} = scope === 'org' ? organizationRegistries.forCertificate({...entry, scope}) : {registry: officialRegistry, lifecycle: registryIdentityLifecycle};
    onProgress('verifying-certificate');
    const identity = await lifecycle.ensureIdentity(entry);
    const trust = await registry.trust();
    onProgress('signing-archive');
    const signed = signRegistryFiles(files, identity.chainPem, certificateStorage.privateKey(identity.id, scope), trust.anchors);
    if (Object.values(signed).reduce((sum, bytes) => sum + bytes.length, 0) > MAX_EXPANDED_BYTES) throw new Error('Signed source exceeds 32 MiB.');
    onProgress('packing-archive');
    const archive = await exportArchive(signed);
    if (archive.length > MAX_ARCHIVE_BYTES) throw new Error('Signed ZIP exceeds the registry 10 MiB archive limit.');
    return {archive, report, signerId: identity.id, scope};
}

export async function writeRegistryArchive(directory, signerId, output) {
    const exists = await fs.lstat(output).then(() => true, error => {
        if (error.code !== 'ENOENT') throw error;
        return false;
    });
    if (exists) throw Object.assign(new Error(`Output already exists: ${output}`), {code: 'EEXIST'});
    const result = await createRegistryArchive(directory, signerId);
    // Exclusive creation prevents overwriting an existing archive or following a symlink.
    await fs.writeFile(output, result.archive, {flag: 'wx', mode: 0o600});
    certificateStorage.update(result.signerId, {lastUsedAt: new Date().toISOString()}, result.scope);
    return {path: output, signerId: result.signerId, bytes: result.archive.length, report: result.report};
}

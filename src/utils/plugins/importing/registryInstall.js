import {assertStackProviderDeclarations, validateStackInstallPlan} from './registryStackPlan';
import {withCliLock} from '../../system/cliLock';
import semver from 'semver';
import {registryNetworkError} from '../../system/registryNetworkError';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import configuration from '../../../config/officialRegistry.json';
import {officialRegistry} from '../../system/officialRegistry';
import {organizationRegistries} from '../../system/organizationRegistries';
import {inspectReleaseArchive} from '../publishing/registryPolicy/release-archive';
import {MAX_ARCHIVE_BYTES} from '../publishing/registryPolicy/source-archive';
import {verifyRegistryPluginDirectory} from '../../system/registryPluginVerification';
import {HOST_PLUGIN_FEATURE_FLAGS} from '../../sdk/pluginHostContract';
import {inspectSourcePluginCompatibility} from '../../sdk/pluginCompatibilityHost';
import {assertPluginCompatibility} from '../../sdk/pluginCompatibility';

export async function downloadRegistryArchive(release, fetchArchive = fetch, origin = new URL(configuration.certificateUrl).origin) {
    if (!/^[a-f0-9]{64}$/.test(release.packageSha256)) throw new Error('Registry release has no verified archive digest.');
    const base = new URL(origin);
    const url = new URL(`/packages/${encodeURIComponent(release.pluginId)}/${encodeURIComponent(release.version)}/${release.packageSha256}.zip`, base);
    let response;
    try {response = await fetchArchive(url.href, {redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30000)});}
    catch (error) {throw registryNetworkError(error, url.href);}
    if (!response.ok) {
        await response.body?.cancel?.();
        throw new Error(`Registry archive download failed (${response.status}). Only signed FDO ZIP releases can be installed.`);
    }
    const chunks = [];
    let size = 0, complete = false;
    try {
        if (Number(response.headers.get('content-length')) > MAX_ARCHIVE_BYTES) throw new Error('Registry archive exceeds 10 MiB.');
        for await (const chunk of response.body) {
            size += chunk.length;
            if (size > MAX_ARCHIVE_BYTES) throw new Error('Registry archive exceeds 10 MiB.');
            chunks.push(Buffer.from(chunk));
        }
        complete = true;
    } finally {if (!complete) await response.body?.cancel?.().catch(() => {});}
    const bytes = Buffer.concat(chunks);
    if (crypto.createHash('sha256').update(bytes).digest('hex') !== release.packageSha256) throw new Error('Registry archive digest does not match the verified release.');
    return bytes;
}

// All source inspection is inert. No plugin code, dependency installers or
// package lifecycle scripts run during download, review or installation.
export async function installRegistryRelease(release, options) {
    return withCliLock(options.store.file, () => release.stackId
        ? installRegistryStackUnlocked(release, options) : installRegistryReleaseUnlocked(release, options));
}

async function prepareRelease({id, version, registryId}, {pluginsDir, store, normalizeMetadata, onProgress = () => {},
    registryService = officialRegistry, download = downloadRegistryArchive, inspect = inspectReleaseArchive,
    verify = verifyRegistryPluginDirectory}, batch = false) {
    const connection = registryId ? organizationRegistries.get(registryId) : null;
    if (registryId && !connection.connection) throw new Error('Choose a connected private registry.');
    if (connection) registryService = connection.registry;
    const origin = connection ? connection.connection.url : new URL(configuration.certificateUrl).origin;
    const sameSource = plugin => plugin?.registry?.origin === origin && plugin.registry.pluginId === id;
    const localIdFor = value => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) && value.length <= 80 && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(value)
        ? value : `registry-${crypto.createHash('sha256').update(value).digest('hex').slice(0, 40)}`;
    const owned = store.all().filter(sameSource);
    if (owned.length > 1) throw new Error('Multiple installations claim this registry plugin. Resolve them in Manage Plugins first.');
    const localId = owned[0]?.id || localIdFor(id);
    const previous = store.get(localId);
    let previousVersion = previous?.registry?.version;
    if (previous?.gitops) throw Object.assign(new Error('This plugin is managed by GitOps. Registry installation cannot replace it.'), {code: 'REGISTRY_SOURCE_CONFLICT'});
    onProgress({phase: 'checking', registryOrigin: origin, registryName: connection?.connection.name || 'FDO Plugin Registry'});
    let resolvingName = true;
    const displayName = registryService.releaseDisplayName
        ? registryService.releaseDisplayName(id, version).then(name => {
            if (resolvingName && name) onProgress({name});
            return name;
        }).catch(() => null) : Promise.resolve(null);
    let release, name;
    try {[release, name] = await Promise.all([registryService.releaseStatus(id, version), displayName]);}
    finally {resolvingName = false;}
    if (!release.signingMetadata || !release.signature) throw new Error('This release does not use supported FDO source signing.');
    if (previous && !sameSource(previous)) {
        // Adopt installations created before provenance was recorded only after
        // verifying their signed source against this exact official registry.
        if (previous.gitops || previous.registry) throw Object.assign(new Error('This ID belongs to a plugin from another source. Registry installation will not replace it.'), {code: 'REGISTRY_SOURCE_CONFLICT'});
        let adopted = null;
        try {
            const metadata = JSON.parse(await fs.readFile(path.join(previous.home, 'fdo.meta.json'), 'utf8'));
            const signature = await fs.readFile(path.join(previous.home, 'fdo.signature'));
            const checked = await verify(previous.home, metadata, signature, registryService);
            if (checked.success && checked.identity?.pluginId === id) adopted = checked.identity.version;
        } catch {adopted = null;}
        if (adopted === null) throw Object.assign(new Error('This ID belongs to a local plugin. Registry installation will not overwrite it. Remove or rename the local plugin first.'), {code: 'REGISTRY_SOURCE_CONFLICT'});
        previousVersion = adopted;
    }
    if (previous && !semver.valid(previousVersion)) throw new Error('The installed registry version is invalid. Review it in Manage Plugins.');
    let action = !previous ? 'install' : semver.gt(version, previousVersion) ? 'update' : semver.lt(version, previousVersion) ? 'downgrade' : 'repair';
    let intact = false;
    if (previous && previousVersion === version) {
        // An intact same-version install is a successful no-op. Modified files
        // take the explicit repair path; they are never silently replaced.
        try {
            const checked = await verify(previous.home, JSON.parse(await fs.readFile(path.join(previous.home, 'fdo.meta.json'), 'utf8')),
                await fs.readFile(path.join(previous.home, 'fdo.signature')), registryService);
            if (checked.success && checked.identity?.pluginId === id && checked.identity.version === version) {
                intact = true;
                if (!batch && !sameSource(previous)) {
                    store.commit(localId, previous, {...previous, registry: {origin, pluginId: id, version,
                        packageSha256: release.packageSha256, signerFingerprint: release.signerFingerprint,
                        installedAt: new Date().toISOString(), updatedAt: new Date().toISOString()}});
                }
                onProgress({name: previous.metadata?.name || name, action: 'already-installed', installedVersion: version});
                if (!batch) return {result: {success: true, id: localId, action: 'already-installed', version}};
            }
        } catch (error) {if (error.code && !['ENOENT', 'EISDIR'].includes(error.code)) throw error;}
    }
    if (intact) action = 'already-installed';
    onProgress({phase: 'downloading', name, action, installedVersion: previousVersion || null});
    const bytes = await (connection && download === downloadRegistryArchive ? download(release, fetch, origin) : download(release));
    onProgress({phase: 'verifying'});
    // Existing signed releases can predate feature declarations. Check each
    // inferred requirement against this host without rewriting the signed source.
    const archive = await inspect(bytes, undefined, HOST_PLUGIN_FEATURE_FLAGS);
    if (!archive.embeddedSigning || !archive.proposal || archive.proposal.pluginId !== id || archive.proposal.metadata.version !== version)
        throw new Error('Archive identity does not match the requested registry release.');
    onProgress({phase: 'verifying', name: archive.proposal.metadata.name});
    const files = new Map(archive.files);
    files.set('fdo.meta.json', JSON.stringify(archive.embeddedSigning.metadata));
    files.set('fdo.signature', Buffer.from(archive.embeddedSigning.signature, 'base64'));
    await fs.mkdir(pluginsDir, {recursive: true, mode: 0o700});
    const temporary = await fs.mkdtemp(path.join(pluginsDir, '.registry-'));
    const destination = path.join(pluginsDir, crypto.randomUUID());
    const cleanup = async (committed = false) => {
        await fs.rm(temporary, {recursive: true, force: true}).catch(() => {});
        if (!committed) await fs.rm(destination, {recursive: true, force: true}).catch(() => {});
    };
    try {
        for (const [name, contents] of files) {
            const target = path.join(temporary, name);
            await fs.mkdir(path.dirname(target), {recursive: true, mode: 0o700});
            await fs.writeFile(target, contents, {mode: 0o600, flag: 'wx'});
        }
        const verificationRegistry = batch ? {
            releaseStatus: async (pluginId, releaseVersion) => {
                const current = await registryService.releaseStatus(pluginId, releaseVersion);
                if (current.packageSha256 !== release.packageSha256)
                    throw new Error('The published archive changed during installation.');
                return current;
            },
        } : registryService;
        const verifyStaged = () => verify(temporary, archive.embeddedSigning.metadata,
            Buffer.from(archive.embeddedSigning.signature, 'base64'), verificationRegistry);
        await verifyStaged();
        const pkg = JSON.parse(files.get('package.json'));
        assertPluginCompatibility(inspectSourcePluginCompatibility(JSON.stringify(pkg)));
        const metadata = normalizeMetadata(archive.proposal.metadata);
        const granted = (previous?.capabilities || []).filter(capability => archive.proposal.capabilities.includes(capability));
        const newCapabilities = archive.proposal.capabilities.filter(capability => !(previous?.capabilities || []).includes(capability));
        const needsCapabilityReview = !!previous && newCapabilities.length > 0;
        const now = new Date().toISOString();
        const candidate = {...previous, id: localId, metadata, home: destination, entry: 'dist/index.cjs',
            capabilities: granted, customProcessScopes: previous?.customProcessScopes || [], customFilesystemScopes: previous?.customFilesystemScopes || [],
            registry: {origin, pluginId: id, version, packageSha256: release.packageSha256, signerFingerprint: release.signerFingerprint,
                installedAt: previous?.registry?.installedAt || now, updatedAt: now, needsCapabilityReview, declaredCapabilities: archive.proposal.capabilities}};
        const review = {id, version, origin, metadata, capabilities: archive.proposal.capabilities, action,
            installedVersion: previousVersion || null, needsCapabilityReview, newCapabilities};
        return {localId, previous, candidate, review, archive, temporary, destination, registryService, verifyStaged, cleanup,
            replacement: intact ? (sameSource(previous) ? previous : {...previous, registry: candidate.registry}) : candidate};
    } catch (error) {
        await cleanup();
        throw error;
    }
}

async function buildRelease({archive, temporary}, build) {
    const virtual = Object.fromEntries([...archive.files].map(([name, contents]) => ['/' + name, contents]));
    const output = await build(virtual);
    const artifact = output.outputFiles?.find(file => !file.path.endsWith('.map'));
    if (!artifact?.text) throw new Error('The registry source did not produce a runtime bundle.');
    await fs.mkdir(path.join(temporary, 'dist'), {mode: 0o700});
    await fs.writeFile(path.join(temporary, 'dist/index.cjs'), artifact.text, {mode: 0o600, flag: 'wx'});
}

async function removePreviousRelease(previous, destination, pluginsDir, store) {
    if (previous?.home && path.dirname(previous.home) === path.resolve(pluginsDir) && previous.home !== destination && !store.all().some(plugin => plugin.home === previous.home))
        await fs.rm(previous.home, {recursive: true, force: true});
}

async function installRegistryReleaseUnlocked(release, options) {
    const {pluginsDir, store, confirm, build, onProgress = () => {}, runtime,
        isActivated = () => false, setActivated = async () => {}} = options;
    const prepared = await prepareRelease(release, options);
    if (prepared.result) return prepared.result;
    const {localId, previous, candidate, review, temporary, destination, registryService, verifyStaged, cleanup} = prepared;
    const {action, installedVersion, needsCapabilityReview, version} = review;
    let committed = false;
    try {
        onProgress({phase: 'approval', action, installedVersion, needsCapabilityReview});
        if (!await confirm(review)) return {cancelled: true};
        onProgress({phase: 'building'});
        await buildRelease(prepared, build);
        onProgress({phase: 'rechecking'});
        await verifyStaged();
        onProgress({phase: 'installing'});
        if (JSON.stringify(store.get(localId)) !== JSON.stringify(previous)) throw new Error('This plugin changed while the installation was open. Try again.');
        await fs.rename(temporary, destination);
        const wasRunning = !!runtime?.getLoadedPlugin(localId), wasActivated = !!previous && isActivated(localId);
        const restart = async () => {
            const result = await runtime.loadPlugin(localId);
            if (!result?.success) throw new Error(result?.error || 'The updated plugin could not start.');
            if (runtime.getLoadedPluginReady) {
                const deadline = Date.now() + 15000;
                while (!runtime.getLoadedPluginReady(localId)) {
                    if (!runtime.getLoadedPlugin(localId) || Date.now() > deadline) throw new Error('The updated plugin did not become ready.');
                    await new Promise(resolve => setTimeout(resolve, 50));
                }
            }
        };
        let replaced = false;
        if (runtime?.loadingPlugins?.[localId]) throw new Error('The plugin is still starting. Wait for it to finish before changing releases.');
        try {
            if (wasRunning) {
                await runtime.unLoadPlugin(localId, {force: true, reason: 'registry_install'});
                await runtime.drainingPlugins?.[localId];
            }
            if ((!previous && isActivated(localId)) || (needsCapabilityReview && wasActivated)) await setActivated(localId, false);
            registryService.assertActive?.();
            store.commit(localId, previous, candidate);
            committed = replaced = true;
            if (!needsCapabilityReview && previous && (wasRunning || wasActivated) && runtime) {
                onProgress({phase: 'restarting'});
                await restart();
            }
        } catch (error) {
            if (replaced) {
                if (runtime?.getLoadedPlugin(localId)) await runtime.unLoadPlugin(localId, {force: true, reason: 'registry_rollback'});
                try {store.commit(localId, candidate, previous); committed = false;}
                catch {throw new Error('The plugin changed after installation. Its installed files were retained; review its status in Manage Plugins.', {cause: error});}
            }
            if (wasActivated && needsCapabilityReview) await setActivated(localId, true);
            if (wasRunning && previous && runtime && JSON.stringify(store.get(localId)) === JSON.stringify(previous)) await restart().catch(() => {});
            if (replaced && previous) throw Object.assign(new Error(`The new release could not start. The previous installation was restored. ${error.message}`, {cause: error}), {code: 'REGISTRY_UPDATE_ROLLED_BACK'});
            throw error;
        }
        await removePreviousRelease(previous, destination, pluginsDir, store).catch(() => {});
        return {success: true, id: localId, action, version, needsCapabilityReview,
            active: !!previous && !needsCapabilityReview && (wasRunning || wasActivated)};
    } finally {
        await cleanup(committed);
    }
}

async function installRegistryStackUnlocked(target, options) {
    const {registryService = officialRegistry, pluginsDir, store, confirmStack, build, runtime,
        onProgress = () => {}, isActivated = () => false, setStackActivation} = options;
    onProgress({phase: 'checking', name: target.id, registryOrigin: new URL(configuration.certificateUrl).origin,
        registryName: 'FDO Plugin Registry'});
    const plan = await registryService.stackInstallPlan(target.stackId, target.id, target.version);
    const members = validateStackInstallPlan(plan, target);
    const prepared = [], reviews = [], providers = new Map(), localIds = new Set();
    let committed = false;
    try {
        for (const member of members) {
            const {pluginId: id, version} = member;
            try {
                const item = await prepareRelease({id, version}, {...options, onProgress: ({phase}) => {
                    if (phase) onProgress({phase, memberId: id});
                }}, true);
                prepared.push(item);
                if (localIds.has(item.localId)) {
                    reviews.push({id, version, action: 'blocked', error: 'Two pinned releases resolve to the same local plugin.'});
                    continue;
                }
                localIds.add(item.localId);
                assertStackProviderDeclarations(member, item.archive.proposal, providers);
                providers.set(id, item.archive.proposal);
                item.wasActivated = isActivated(item.localId);
                item.wasRunning = !!runtime?.getLoadedPlugin(item.localId);
                reviews.push({...item.review, wasActive: item.wasActivated || item.wasRunning});
            } catch (error) {
                reviews.push({id, version, action: 'blocked', error: error.message});
            }
        }
        const blocked = reviews.some(review => review.action === 'blocked');
        const selected = reviews.find(review => review.id === target.id);
        onProgress({phase: 'approval', name: selected.metadata?.name || target.id, memberId: null});
        const approved = await confirmStack({target, reviews, blocked});
        if (blocked) throw Object.assign(new Error('One or more pinned releases could not be installed.'), {code: 'REGISTRY_STACK_BLOCKED'});
        if (!approved) return {cancelled: true};

        const changes = prepared.filter(item => item.review.action !== 'already-installed');
        onProgress({phase: 'building'});
        for (const item of changes) {
            await buildRelease(item, build);
        }
        onProgress({phase: 'rechecking'});
        const currentPlan = validateStackInstallPlan(await registryService.stackInstallPlan(target.stackId, target.id, target.version), target);
        const pins = entries => JSON.stringify(entries.map(({pluginId, version, dependencies}) =>
            [pluginId, version, dependencies.map(dependency => [dependency.pluginId, dependency.version])]));
        if (pins(currentPlan) !== pins(members)) throw new Error('The stack pins changed during review. Open the installation link again.');
        for (const item of prepared) {
            await item.verifyStaged();
            if (item.review.action === 'already-installed') {
                const home = item.previous.home;
                await verifyRegistryStackInstalled(item, home, options.verify || verifyRegistryPluginDirectory);
            }
        }

        onProgress({phase: 'installing'});
        for (const item of changes) await fs.rename(item.temporary, item.destination);
        await commitStack(prepared, changes, {store, runtime, isActivated, setStackActivation, registryService});
        committed = true;
        await Promise.all(changes.map(item => removePreviousRelease(item.previous, item.destination, pluginsDir, store).catch(() => {})));
        return {success: true, id: prepared.at(-1).localId, ids: prepared.filter(item => item.replacement !== item.previous).map(item => item.localId),
            action: changes.length ? 'install' : 'already-installed', active: false};
    } finally {
        await Promise.all(prepared.map(item => item.cleanup(committed)));
    }
}

async function verifyRegistryStackInstalled(item, home, verify) {
    const checked = await verify(home, JSON.parse(await fs.readFile(path.join(home, 'fdo.meta.json'), 'utf8')),
        await fs.readFile(path.join(home, 'fdo.signature')), item.registryService);
    if (!checked.success || checked.identity?.pluginId !== item.review.id || checked.identity.version !== item.review.version)
        throw new Error(`${item.review.id} changed during installation review.`);
}

async function commitStack(prepared, changes, {store, runtime, isActivated, setStackActivation, registryService}) {
    const checkRecords = () => {
        for (const item of prepared) {
            if (JSON.stringify(store.get(item.localId)) !== JSON.stringify(item.previous) ||
                isActivated(item.localId) !== item.wasActivated)
                throw new Error('A plugin changed while installation was open. Review the current installation and try again.');
        }
    };
    checkRecords();
    for (const item of changes) {
        if (runtime?.loadingPlugins?.[item.localId] || !!runtime?.getLoadedPlugin(item.localId) !== item.wasRunning)
            throw new Error('A plugin changed its running state during review. Open the installation link again.');
    }
    const ids = changes.map(item => item.localId);
    const releaseRuntime = runtime?.holdRegistryInstall?.(ids);
    const stopped = [], activated = changes.filter(item => item.wasActivated).map(item => item.localId);
    let activationAttempted = false;
    try {
        for (const item of [...changes].reverse()) {
            if (item.wasRunning) {
                stopped.unshift(item.localId);
                await runtime.unLoadPlugin(item.localId, {force: true, reason: 'registry_install'});
                await runtime.drainingPlugins?.[item.localId];
            }
        }
        checkRecords();
        registryService.assertActive?.();
        if (activated.length) {
            setStackActivation(activated, false);
            activationAttempted = true;
        }
        store.commitBatch(prepared.map(item => ({id: item.localId, expected: item.previous, replacement: item.replacement})));
    } catch (error) {
        const failures = [];
        if (activationAttempted) {
            try {setStackActivation(activated, true);}
            catch (restoreError) {failures.push(restoreError.message);}
        }
        releaseRuntime?.();
        for (const id of stopped) {
            try {
                const result = await runtime.loadPlugin(id);
                if (!result?.success) failures.push(result?.error || `Could not restart ${id}.`);
            } catch (restoreError) {failures.push(restoreError.message);}
        }
        if (failures.length) throw new Error(`${error.message} Recovery: ${failures.join(' ')}`, {cause: error});
        throw error;
    } finally {
        releaseRuntime?.();
    }
}

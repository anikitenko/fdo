import semver from 'semver';

export const isRegistryPluginId = value => typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,127}(?![\s\S])/.test(value);
export const isRegistryStackId = value => typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,63}(?![\s\S])/.test(value);
export function isExactRegistryVersion(value) {
    if (typeof value !== 'string' || value.length > 80) return false;
    const parsed = semver.parse(value);
    return !!parsed && value === parsed.version + (parsed.build.length ? '+' + parsed.build.join('.') : '');
}

// Accept only documented routes. A link references a previously connected registry
// by its deterministic ID; it cannot enroll a server or supply a trust pin.
// A link cannot choose a local path,
// credentials or arbitrary operation. Reject normalization tricks before URL parsing.
export function parseDeepLink(value) {
    const match = typeof value === 'string' && value.length <= 512 &&
        /^fdo-fiddle:\/\/registry\/(?:(org-[a-f0-9]{24})\/|stacks\/([^/?#]+)\/)?plugins\/([^/?#]+)\/([^/?#]+)(?![\s\S])/.exec(value);
    if (!match) throw new Error('Unsupported FDO link. Expected a registry plugin and exact release version.');
    const [, registryId, stackSegment, idSegment, versionSegment] = match;
    let id, version, stackId;
    try {
        id = decodeURIComponent(idSegment);
        version = decodeURIComponent(versionSegment);
        if (stackSegment) stackId = decodeURIComponent(stackSegment);
    } catch {throw new Error('Invalid FDO link encoding.');}
    if (!isRegistryPluginId(id) || !isExactRegistryVersion(version) || (stackSegment && !isRegistryStackId(stackId)))
        throw new Error('Invalid registry stack ID, plugin ID or release version.');
    return {id, version, ...(registryId ? {registryId} : {}), ...(stackId ? {stackId} : {})};
}

// Bounded FIFO, serialized dialogs and in-flight deduplication. Readiness is
// explicit so macOS open-url events received before app.whenReady are retained.
export function createDeepLinkQueue({handle, report, onQueued = () => {}, limit = 8}) {
    const pending = new Map();
    let ready = false, running = false;
    async function drain() {
        if (!ready || running) return;
        running = true;
        try {
            while (pending.size) {
                const [key, release] = pending.entries().next().value;
                try {await handle(release);} catch (error) {await report(error);}
                finally {pending.delete(key);}
            }
        } finally {running = false;}
    }
    return {
        enqueue(value) {
            let release;
            try {release = parseDeepLink(value);} catch (error) {void report(error); return;}
            const key = `${release.registryId || 'official'}/${release.stackId || ''}/${release.id}/${release.version}`;
            if (pending.has(key)) return;
            if (pending.size >= limit) {void report(new Error('Too many installation links. Finish the current installation first.')); return;}
            pending.set(key, release);
            onQueued(release, pending.size);
            void drain();
        },
        start() {ready = true; void drain();},
    };
}

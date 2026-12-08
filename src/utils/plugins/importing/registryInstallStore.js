import fs from 'node:fs';
import {writeAtomicJson} from '../../persistence/atomicJsonFile';

// A failed read is never an empty registry. Commit synchronously after re-reading
// so renderer mutations cannot interleave with the compare-and-swap in this process.
export function createRegistryInstallStore(file) {
    const read = () => {
        let data;
        try {data = JSON.parse(fs.readFileSync(file, 'utf8'));}
        catch (error) {if (error.code === 'ENOENT') return {plugins: []}; throw error;}
        if (!Array.isArray(data.plugins)) throw new Error('The plugin registry is invalid. Restore it before installing plugins.');
        return data;
    };
    const store = {
        file,
        all: () => read().plugins,
        get: id => read().plugins.find(plugin => plugin.id === id) || null,
        commit(id, expected, replacement) {
            store.commitBatch([{id, expected, replacement}]);
            return replacement;
        },
        commitBatch(changes) {
            const data = read();
            const ids = new Set();
            for (const {id, expected, replacement} of changes) {
                const current = data.plugins.find(plugin => plugin.id === id) || null;
                if (JSON.stringify(current) !== JSON.stringify(expected || null))
                    throw Object.assign(new Error('This plugin changed while installation was open. Review the current installation and try again.'), {code: 'REGISTRY_INSTALL_CONFLICT'});
                if (ids.has(id) || (replacement && replacement.id !== id)) throw new Error('Installation identity does not match its registry record.');
                ids.add(id);
            }
            const writes = changes.filter(({expected, replacement}) => replacement !== expected);
            if (!writes.length) return;
            const replaced = new Set(writes.map(({id}) => id));
            data.plugins = [...data.plugins.filter(plugin => !replaced.has(plugin.id)), ...writes.flatMap(({replacement}) => replacement ? [replacement] : [])];
            writeAtomicJson(file, data);
        },
    };
    return store;
}

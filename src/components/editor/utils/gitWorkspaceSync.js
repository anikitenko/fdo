export function reconcileSource(previous, incoming, models, unresolved = new Set()) {
    const disk = new Map(incoming.map(({ name, content }) => [name, content]));
    const conflicts = new Set();
    for (const name of new Set([...previous.keys(), ...disk.keys(), ...unresolved])) {
        const before = previous.get(name),
            next = disk.get(name),
            local = models.read(name);
        if (local === next) continue;
        if (unresolved.has(name) || local !== before) {
            if (before !== next || unresolved.has(name)) conflicts.add(name);
        } else if (next === undefined) models.remove(name);
        else models.write(name, next);
    }
    return { disk, conflicts };
}

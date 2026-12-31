// TypeScript's flattened symbol table loses type-only wildcard edges and
// can retain the first candidate of an ambiguous export. Walk each barrel
// in the same compiler snapshot, accepting only inventoried source files.
export function declarationExports(ts, {checker, program}, SymbolFlags, files) {
    const sources = new Set(files.map(file => program.getSourceFile(file)));
    const cache = new Map();
    const origins = new Map();
    function origin(specifier) {
        if (origins.has(specifier)) return origins.get(specifier);
        const declarations = checker.getSymbolAtLocation(specifier)?.declarations;
        if (declarations?.length !== 1) return;
        const source = declarations[0].resolve();
        if (sources.has(source)) {
            origins.set(specifier, source);
            return source;
        }
    }
    function inspect(source) {
        if (cache.has(source)) return cache.get(source);
        const direct = new Map(), imports = new Map(), stars = [];
        const result = {direct, stars};
        cache.set(source, result);
        const edge = (statement, spec) => ({
            source: statement.moduleSpecifier,
            name: spec.propertyName?.text ?? spec.name.text,
            erased: statement.isTypeOnly || statement.importClause?.isTypeOnly || spec.isTypeOnly,
        });
        for (const node of source.statements) {
            if (ts.isImportDeclaration(node)) {
                const clause = node.importClause;
                if (clause?.name) imports.set(clause.name.text,
                    {source:node.moduleSpecifier, name:'default', erased:clause.isTypeOnly});
                // A namespace object is not a proven named terminal. Keep
                // its distinct origin for ambiguity checks without credit.
                const namespace = clause?.namedBindings?.name?.text;
                if (namespace) imports.set(namespace, {name:namespace, unsupported:true});
                for (const spec of clause?.namedBindings?.elements || [])
                    imports.set(spec.name.text, edge(node, spec));
            }
            if (ts.isExportDeclaration(node)) {
                if (!node.exportClause) stars.push({source:node.moduleSpecifier, erased:node.isTypeOnly});
                for (const spec of node.exportClause?.elements || []) {
                    const name = spec.name.text;
                    direct.set(name, direct.has(name) ? null : edge(node, spec));
                }
            }
        }
        for (const [name, item] of direct) {
            if (!item || item.source || !imports.has(item.name)) continue;
            const binding = imports.get(item.name);
            direct.set(name, {...binding, erased:item.erased || binding.erased});
        }
        for (const node of source.statements) {
            if (ts.isExportDeclaration(node) || ts.isImportDeclaration(node)) continue;
            for (const decl of node.declarationList?.declarations || [node]) {
                if (!node.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
                const isDefault = node.modifiers.some(m => m.kind === ts.SyntaxKind.DefaultKeyword);
                const name = isDefault ? 'default' : decl.name?.text;
                if (name) direct.set(name, {name});
            }
        }
        for (const item of [...direct.values(), ...stars]) {
            if (item?.source) item.target = origin(item.source);
        }
        return result;
    }

    const absent = {kind:'absent'};
    const ambiguous = {kind:'ambiguous'};
    function trace(source, name, seen) {
        if (!source) return absent;
        const key = source.fileName + ':' + name;
        if (seen.has(key)) return absent;
        const next = new Set(seen).add(key);
        const {direct, stars} = inspect(source);
        // Explicit exports shadow all stars, irrespective of source order.
        const edges = direct.has(name) ? [direct.get(name)] : name === 'default' ? [] : stars;
        let result = absent;
        for (const edge of edges) {
            if (!edge) return ambiguous;
            const binding = edge.source ? trace(edge.target, edge.name ?? name, next)
                : {kind:'resolved', origin:source.fileName + ':' + edge.name, typeOnly:false};
            // Only absence (including a cycle back-edge) is neutral. A
            // conflict cannot be repaired by a later wildcard sibling.
            if (binding.kind === 'ambiguous') return ambiguous;
            if (binding.kind === 'absent') continue;
            if (result.kind === 'resolved' && binding.origin !== result.origin) return ambiguous;

            // A diamond has one origin. Keep its value path if any route
            // preserves it, subject to the terminal TypeScript symbol flags.
            const typeOnly = Boolean(edge.erased || binding.typeOnly);
            result = {kind:'resolved', origin:binding.origin,
                typeOnly:typeOnly && (result.kind === 'absent' || result.typeOnly),
                unsupported:result.unsupported || edge.unsupported || binding.unsupported};
        }
        return result;
    }

    return file => {
        const source = files.includes(file) && program.getSourceFile(file);
        const moduleSymbol = source && checker.getSymbolAtLocation(source);
        const names = new Map();
        if (!moduleSymbol) return names;
        for (const symbol of checker.getExportsOfModule(moduleSymbol)) {
            const binding = trace(source, symbol.name, new Set());
            if (binding.kind !== 'resolved' || binding.unsupported) continue;
            const target = symbol.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
            if (!target?.declarations.length) continue;
            names.set(symbol.name, {runtime: !binding.typeOnly && !!(target.flags & SymbolFlags.Value),
                type: !!(target.flags & SymbolFlags.Type)});
        }
        return names;
    };
}

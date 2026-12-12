export function diagnostics(scope: string, versions: Record<string, string>) {
    if (scope === 'runtime')
        return {
            origin: 'automatic' as const,
            scope,
            data: { platform: process.platform, arch: process.arch, node: process.version },
        };
    if (scope === 'versions') return { origin: 'automatic' as const, scope, data: versions };
    throw Error('Unsupported diagnostic scope');
}

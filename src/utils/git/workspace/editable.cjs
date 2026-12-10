const ignored = new Set(['dist', 'build', 'coverage', 'node_modules', 'vendor']);
function editable(name) {
    const parts = name.split('/');
    return (
        !parts.some((part) => !part || part.startsWith('.') || ignored.has(part)) &&
        !['fdo.meta.json', 'fdo.signature'].includes(parts.at(-1)) &&
        /\.(?:[cm]?[jt]sx?|json|css|s?css|md|html?|txt|ya?ml|svg)$/i.test(name)
    );
}
module.exports = { ignored, editable };

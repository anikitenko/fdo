import {parse} from '@babel/parser';
import traverseModule from '@babel/traverse';

const traverse = traverseModule.default || traverseModule;

// Only check explicit, quoted line markers. An arbitrary output substring
// (or a search of an array of complete lines) may be intentional.
export function scopedReadinessIssues(files, requirements) {
    const markers = new Set();
    for (const text of requirements) {
        for (const match of text.matchAll(/\b(?:complete|exact|whole|full|log)\s+line\s*[:=]?\s*["'“`]([^"'”`\r\n]{1,200})["'”`]/gi)) {
            markers.add(match[1]);
        }
    }
    if (!markers.size) return [];
    const issues = [];
    for (const file of files) {
        if (!/\.[cm]?[jt]sx?$/.test(file.path) || /\.(test|spec)\./.test(file.path)) continue;
        let ast;
        try {
            ast = parse(file.content, {sourceType:'module', plugins:['typescript','jsx','decorators-legacy']});
        } catch { continue; } // TypeScript reports syntax errors separately.
        traverse(ast, {
            CallExpression(path) {
                const {callee, arguments: args} = path.node;
                if (callee.type !== 'MemberExpression' || !['includes','startsWith','endsWith'].includes(callee.property.name)) return;
                const receiver = path.get('callee.object').resolve();
                if (receiver.isArrayExpression() || receiver.isCallExpression() && receiver.node.callee.property?.name === 'split') return;
                const marker = args.length && path.get('arguments.0').resolve();
                if (!marker || !marker.isStringLiteral() || !markers.has(marker.node.value)) return;
                issues.push(file.path + ':' + path.node.loc.start.line +
                    ' Compare the complete output line to the readiness marker with equality. Substring checks accept negated messages.');
            },
        });
    }
    return issues;
}

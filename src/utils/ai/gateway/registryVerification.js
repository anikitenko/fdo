import {parse} from '@babel/parser';
import {isNodesEquivalent} from '@babel/types';
import {modules} from './synthesis/programs.cjs';

// The only admissible effects are the two sides of the host's finite SDK
// contract. Match complete declarations, including the real registry import,
// signatures, key construction, payload forwarding and return statement.
const forms = [0,1].map(bit=>Object.values(modules('sdk',[bit,bit])).map(source=>
    parse(source,{sourceType:'module',plugins:['typescript']}).program.body));
const [register,invoke]=forms[0].map(([,fn])=>fn.declaration.id.name);
const scalar=node=>['StringLiteral','NumericLiteral','BooleanLiteral'].includes(node?.type);

export function registryModule(program, name) {
    const index=name===register ? 0 : name===invoke ? 1 : -1;
    if (index<0 || program.directives.length) return;
    const [sdk,fn,...rest]=program.body;
    if (!sdk || !fn || !forms.some(parts=>isNodesEquivalent(parts[index][0],sdk) &&
        isNodesEquivalent(parts[index][1],fn))) return;
    // No executable siblings. Keep unrelated literal exports pinned even
    // when the approved implementation body changes or gains comments.
    if (!rest.every(node=>node.type==='ExportNamedDeclaration' && node.declaration?.kind==='const' &&
        node.declaration.declarations.every(item=>item.id.type==='Identifier' && scalar(item.init)))) return;
    return rest.map(node=>[node.start,node.end]);
}

function imported(path, name) {
    if (!path.isIdentifier()) return;
    const binding=path.scope.getBinding(path.node.name);
    if (!binding?.constant) return;
    const item=binding.path;
    if (!item.parentPath.isImportDeclaration() || item.parent.importKind==='type' || item.node.importKind==='type') return;
    if (name==='default' ? item.isImportDefaultSpecifier() :
        item.isImportSpecifier() && item.node.imported.name===name) return item.parent.source.value;
}

// Only a direct two-statement node:test callback proves that the registered
// identity handler is itself exercised by an independently checked operation.
export function registryPair(call) {
    if (call.node.arguments.length!==2 || !imported(call.get('callee'),register)) return;
    const block=call.parentPath.parentPath;
    if (!block.isBlockStatement() || block.node.body.length!==2 || block.node.body[0]!==call.parent) return;
    const callback=block.parentPath;
    const test=callback.parentPath;
    if (!callback.isArrowFunctionExpression() || !callback.node.async || callback.node.params.length ||
        !test.isCallExpression() || test.node.arguments.length!==2 || callback.key!==1 ||
        imported(test.get('callee'),'test')!=='node:test' || !test.parentPath.isExpressionStatement() ||
        !test.parentPath.parentPath.isProgram()) return;
    const statement=block.get('body')[1];
    if (!statement.isExpressionStatement()) return;
    const check=statement.get('expression');
    if (!check.isCallExpression() || check.node.arguments.length!==2) return;
    const method=check.get('callee');
    if (!method.isMemberExpression() || method.node.computed || method.node.property.name!=='equal' ||
        imported(method.get('object'),'default')!=='node:assert/strict') return;
    const [actual,expected]=check.get('arguments');
    if (!actual.isAwaitExpression() || !scalar(expected.node)) return;
    const read=actual.get('argument');
    if (!read.isCallExpression() || read.node.arguments.length!==2) return;
    const specifier=imported(read.get('callee'),invoke);
    const [writeKey,handler]=call.node.arguments;
    const [readKey,input]=read.node.arguments;
    if (!specifier || writeKey.type!=='StringLiteral' || readKey.type!=='StringLiteral' ||
        !writeKey.value.trim() || writeKey.value.trim()!==readKey.value.trim() ||
        !isNodesEquivalent(input,expected.node) || handler.type!=='ArrowFunctionExpression' ||
        !handler.async || handler.params.length!==1 || handler.params[0].type!=='Identifier' ||
        handler.body.type!=='Identifier' || handler.body.name!==handler.params[0].name) return;
    return {specifier,name:invoke};
}

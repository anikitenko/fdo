import {numericVerification} from './numericVerification';
import {parse} from '@babel/parser';
import {registryModule, registryPair} from './registryVerification';
import traverseModule from '@babel/traverse';
import {isGeneratedTestFile} from '../../plugins/validation/generatedWorkspaceTestDiagnostics';
import {resolveGeneratedImport, resolveGeneratedTarget} from '../../plugins/validation/generatedWorkspaceImports';

const traverse = traverseModule.default || traverseModule;
const code = /\.[cm]?[jt]sx?$/i;
const convention = path => isGeneratedTestFile(path) ||
    /(?:^|[/.])(?:__)?(?:tests?|spec|fixtures?|mocks?|snapshots?|snap|test[-_.]?(?:helpers?|utils?|setup)|setupTests)(?:__)?(?:\/|\.|$)/i.test(path);

function resolveInput(path, specifier, sources) {
    if (typeof specifier !== 'string') return;
    const base = resolveGeneratedTarget(path,specifier);
    if (!base) return;
    // The workspace runner bundles with esbuild's default resolution order.
    if (sources.has(base)) return base;
    for (const stem of [base,base+'/index']) {
        for (const ext of ['.tsx','.ts','.jsx','.js','.css','.json']) {
            if (sources.has(stem+ext)) return stem+ext;
        }
    }
    return resolveGeneratedImport(path,specifier,sources);
}

const literal = node => node?.type==='StringLiteral' ? node.value :
    node?.type==='TemplateLiteral' && !node.expressions.length ? node.quasis[0].value.cooked : undefined;

const comparisons = new Set(['equal','notEqual','strictEqual','notStrictEqual','deepEqual','notDeepEqual',
    'deepStrictEqual','notDeepStrictEqual','match','doesNotMatch','partialDeepStrictEqual']);
const member = path => path.isMemberExpression() && !path.node.computed && path.node.property.name;
const bindingFor = path => path.isIdentifier() ? path.scope.getBinding(path.node.name) : undefined;
const simple = path => path.isVariableDeclarator() && path.get('id').isIdentifier();
const importedName = node => node.imported?.name ?? node.imported?.value ??
    (node.type==='ImportDefaultSpecifier' ? 'default' : '*');

// Resolve only immutable local aliases. A method spelling on an arbitrary
// receiver is not evidence that the receiver is an assertion library.
function origin(path, depth=0) {
    if (depth>24) return;
    if (member(path)) {
        const object=origin(path.get('object'),depth+1);
        if (object==='assert' || object==='strict') return member(path);
        if (object==='fs' && ['readFile','readFileSync'].includes(member(path))) return member(path);
        return;
    }
    if (path.isFunction()) return path;
    if (!path.isIdentifier()) return;
    const binding=bindingFor(path);
    if (!binding) return path.node.name==='assert' ? 'assert' : undefined;
    if (!binding.constant) return;
    const decl=binding.path;
    if (decl.isFunctionDeclaration()) return decl;
    if (simple(decl) && decl.node.init) return origin(decl.get('init'),depth+1);
    if (!decl.parentPath.isImportDeclaration()) return;
    if (/^(node:)?assert(\/strict)?$/.test(decl.parent.source.value))
        return decl.isImportSpecifier() ? importedName(decl.node) : 'assert';
    if (/^(node:)?fs(\/promises)?$/.test(decl.parent.source.value))
        return decl.isImportSpecifier() ? importedName(decl.node) : 'fs';
}

// Prove the opposite operand independently. Counting the calls we happened
// to recognize would incorrectly promote a producer opposite an opaque call.
function dataOperand(path, args, spend, depth=0) {
    spend();
    if (!path?.node || depth>=32) return false;
    const data=child=>dataOperand(child,args,spend,depth+1);
    if (path.isTemplateLiteral()) return path.get('expressions').every(data);
    if (path.isLiteral()) return true;
    if (path.isAwaitExpression() || path.isUnaryExpression()) return data(path.get('argument'));
    if (path.isTSAsExpression() || path.isTSNonNullExpression()) return data(path.get('expression'));
    if (path.isArrayExpression()) return path.get('elements').every(data);
    if (path.isObjectExpression()) return path.get('properties').every(prop=>
        prop.isObjectProperty() && !prop.node.computed && data(prop.get('value')));
    // Nested aliases must not bypass the numeric intrinsic checks by
    // making a shadowed Number look like an ordinary literal object.
    if (path.isMemberExpression())
        return !path.get('object').isIdentifier({name:'Number'}) && data(path.get('object')) && (!path.node.computed || data(path.get('property')));
    if (path.isImportExpression()) return true; // Module loads are separately pinned.
    if (path.isCallExpression()) {
        const callee=path.get('callee');
        if (callee.isImport() || callee.isIdentifier({name:'require'}) && !bindingFor(callee)) return true;
        if (['readFile','readFileSync'].includes(member(callee) || origin(callee) || callee.node.name)) return true;
        return !path.node.arguments.length && !!bindingFor(callee)?.path.parentPath.isImportDeclaration();
    }
    if (!path.isIdentifier()) return false;
    const binding=bindingFor(path);
    if (!binding) return ['undefined','NaN','Infinity'].includes(path.node.name);
    if (!binding.constant) return false;
    if (args.has(binding)) return data(args.get(binding));
    const decl=binding.path;
    if (decl.parentPath.isImportDeclaration()) return true;
    if (!decl.isVariableDeclarator()) return false;
    return decl.parentPath.parentPath.isForOfStatement() || data(decl.get('init'));
}

// Follow uses, not just declarations. Every use must carry the same role.
// A forwarded argument keeps its own call site, including in reused wrappers.
function uses(binding, spend, proof) {
    const evidence=[];
    function references(value, state) {
        if (!value?.constant || !value.referencePaths.length) return record('ambiguous', 'unresolved binding');
        for (const ref of value.referencePaths) follow(ref,state);
    }
    function record(role, reason) { evidence.push({role,reason}); }
    function independent(other, state, actual) {
        // Numeric extensions only apply to the actual side of an assertion.
        // Never treat a producer in the expected slot as a new subject.
        return dataOperand(other,state.args,spend) || (actual && proof.numeric(other));
    }
    function follow(path, state) {
        spend();
        const {invoked,via,depth}=state;
        if (depth>=32) return record('ambiguous','binding limit');
        const next={...state,depth:depth+1};
        const parent=path.parentPath;
        if (simple(parent) && path.key==='init')
            return references(bindingFor(parent.get('id')),{...next,via:via+' alias'});
        if (parent.isAwaitExpression() || parent.isTSAsExpression() || parent.isTSNonNullExpression())
            return follow(parent,next);
        if (invoked && path.key==='object' && (member(parent) || parent.isMemberExpression() &&
            parent.get('property').isNumericLiteral())) return follow(parent,next);
        if (invoked && parent.isArrowFunctionExpression() && parent.parentPath.isCallExpression() &&
            parent.key===0 && ['throws','rejects'].includes(origin(parent.parentPath.get('callee'))))
            return record('subject','checked exception'+via);
        if (parent.isBinaryExpression() && ['===','!==','==','!='].includes(parent.node.operator)) {
            const other=parent.get(path.key==='left'?'right':'left');
            if (invoked && !independent(other,state,path.key==='left')) return record('ambiguous','unresolved comparison');
            return follow(parent,next);
        }
        if (parent.isCallExpression()) {
            if (path.key==='callee') {
                if (!invoked && !parent.node.arguments.length) return record('oracle','zero-argument producer');
                return follow(parent,{...next,invoked:true});
            }
            // A numeric predicate can observe a result directly in a truth
            // assertion. It cannot itself supply independent expected data.
            if (invoked && parent.node.arguments.length===1 && proof.predicate(parent.get('callee'))) {
                const check=parent.parentPath;
                if (check.isCallExpression() && parent.key===0) {
                    const assertion=origin(check.get('callee'));
                    if (['assert','ok'].includes(assertion) ||
                        (['equal','strictEqual'].includes(assertion) && check.get('arguments')[1]?.isBooleanLiteral()))
                        return record('subject','call result → numeric predicate'+via);
                }
            }
            const fn=origin(parent.get('callee'));
            if ((comparisons.has(fn) && path.key<2) || (['assert','ok'].includes(fn) && path.key===0)) {
                if (invoked && comparisons.has(fn)) {
                    const other=parent.get('arguments')[1-path.key];
                    if (!independent(other,state,path.key===0 && ['equal','strictEqual','notEqual','notStrictEqual'].includes(fn))) return record('ambiguous','unresolved comparison');
                }
                return record(invoked?'subject':'oracle',(invoked?'call result':'data')+' → '+fn+via);
            }
            if (fn?.isFunction?.() && !parent.node.arguments.some(arg=>arg.type==='SpreadElement')) {
                const params=fn.get('params');
                if (params[path.key]?.isIdentifier()) {
                    const args=new Map(state.args);
                    const supplied=parent.get('arguments');
                    params.forEach((param,i)=>{ if (param.isIdentifier()) args.set(bindingFor(param),supplied[i]); });
                    return references(bindingFor(params[path.key]),{...next,args,via:via+' wrapper@'+parent.node.start});
                }
            }
            if (!invoked) return record('oracle','call input');
        }
        if (parent.isArrayExpression() || parent.isReturnStatement() || parent.isForOfStatement() ||
            parent.isYieldExpression() || parent.isArrowFunctionExpression())
            return record('oracle','factory or iterable input');
        if (invoked && parent.isExpressionStatement() && path.isCallExpression() &&
            bindingFor(path.get('callee'))===binding) {
            const pair=registryPair(path);
            if (pair) return evidence.push({role:'ambiguous',reason:'unresolved registration',pair});
        }
        record('ambiguous','unresolved use');
    }
    references(binding,{invoked:false,via:'',depth:0,args:new Map()});
    return evidence;
}

function dependencies(ast, spend, proof) {
    const edges=[];
    const unresolved=()=>{ throw new Error('Cannot resolve a dynamic verification dependency. Review test maintenance separately.'); };
    const add=(specifier,role,reason)=>{
        if (typeof specifier!=='string' || !specifier) unresolved();
        edges.push({specifier,role,reason});
    };
    traverse(ast,{
        ImportDeclaration(path) {
            const {source,specifiers,importKind}=path.node;
            if (importKind==='type') return;
            if (!specifiers.length) add(source.value,'helper','side effect');
            for (const item of specifiers) {
                if (item.importKind==='type' || !resolveGeneratedTarget('/',source.value)) continue;
                const binding=path.scope.getBinding(item.local.name);
                for (const use of uses(binding,spend,proof))
                    edges.push({...use,specifier:source.value,name:importedName(item)});
            }
        },
        ExportNamedDeclaration({node}) { if (node.source && node.exportKind!=='type') add(node.source.value,'helper','re-export'); },
        ExportAllDeclaration({node}) { add(node.source.value,'helper','re-export'); },
        ImportExpression({node}) { add(literal(node.source),'ambiguous','import'); },
        ReferencedIdentifier(path) {
            if (path.node.name==='require' && !path.scope.getBinding('require') &&
                !(path.parentPath.isCallExpression() && path.key==='callee')) unresolved();
        },
        NewExpression({node}) {
            if (node.callee.name!=='URL') return;
            const file=literal(node.arguments[0]);
            if (file && /^[a-z]+:/i.test(file)) return;
            add(file && !file.startsWith('/') ? './'+file : file,'oracle','resource');
        },
        CallExpression(path) {
            const {callee,arguments:args}=path.node;
            if (callee.type==='Import' || (callee.name==='require' && !path.scope.getBinding('require')))
                add(literal(args[0]),'ambiguous','module load');
            const method=callee.property?.name || origin(path.get('callee')) || callee.name;
            if ((method==='readFile' || method==='readFileSync') && !(args[0]?.type==='NewExpression' && args[0].callee.name==='URL')) {
                const file=literal(args[0]);
                // Plain filesystem reads use the runner's working directory.
                add(file && !file.startsWith('/') ? '/'+file : file,'oracle','file input');
            }
        },
    });
    return edges;
}

// Resolve the value at the module boundary. Only the public name contributes
// to role evidence; the spelling of a private implementation is immaterial.
function callableBinding(binding, scope, spend) {
    if (!binding?.constant || binding.scope!==scope || scope.hasGlobal('eval')) return false;
    const decl=binding.path;
    if (decl.node.id!==binding.identifier) return false;
    if (!decl.isFunctionDeclaration() && !(simple(decl) && decl.parent.kind==='const' &&
        ['FunctionExpression','ArrowFunctionExpression'].includes(decl.node.init?.type))) return false;
    // Babel can leave a binding constant through TS assertion writes or
    // declaration merging. Neither is a single proven callable here.
    for (const ref of binding.referencePaths) {
        spend();
        if (ref.parentPath.isTSAsExpression() || ref.parentPath.isTSNonNullExpression() ||
            ref.parentPath.isTSSatisfiesExpression() || ref.parentPath.isTSModuleDeclaration() ||
            ref.parentPath.isTSDeclareFunction()) return false;
    }
    return true;
}

function subjectExports(ast, spend) {
    const targets=new Map();
    // TypeScript parsing allows duplicate public names. An unsupported or
    // type-only declaration still competes with any other claim to that name.
    function record(name,target) {
        spend();
        targets.set(name,!targets.has(name) && target);
    }
    traverse(ast,{Program(program) {
        program.stop();
        const body=program.get('body');
        const scope=program.scope;
        const proven=new Map();
        function callable(binding) {
            if (!proven.has(binding)) proven.set(binding,callableBinding(binding,scope,spend));
            return proven.get(binding);
        }
        const mixed=body.some(p=>p.isExportAllDeclaration() || p.isTSExportAssignment() ||
            p.isExportNamedDeclaration() && p.node.source);
        for (const statement of body) {
            spend();
            const node=statement.node;
            if (statement.isExportDefaultDeclaration()) {
                const decl=node.declaration;
                record('default',decl.type==='FunctionDeclaration' && decl.id ?
                    callable(scope.getBinding(decl.id.name)) :
                    ['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression'].includes(decl.type));
                continue;
            }
            if (!statement.isExportNamedDeclaration()) continue;
            if (node.declaration) {
                const identifiers=statement.getOuterBindingIdentifiers();
                if (node.declaration.id?.name) identifiers[node.declaration.id.name]=node.declaration.id;
                for (const [name,id] of Object.entries(identifiers)) {
                    const binding=scope.getBinding(name);
                    record(name,node.exportKind==='value' && binding?.identifier===id && callable(binding));
                }
            }
            for (const spec of statement.get('specifiers')) {
                const {exported,local,exportKind}=spec.node;
                const name=exported.name ?? exported.value;
                const value=spec.isExportSpecifier() && exported.type==='Identifier' &&
                    local.type==='Identifier' && node.exportKind==='value' && exportKind!=='type';
                if (node.source) {
                    // Preserve the single pure forwarder rule for nonlocal exports.
                    record(name,value && body.length===1 && node.specifiers.length===1 &&
                        {specifier:node.source.value,name:local.name});
                } else {
                    record(name,value && !mixed && name!=='default' && callable(bindingFor(spec.get('local'))));
                }
            }
        }
    }});
    return targets;
}

const priority={subject:0,helper:1,oracle:2,ambiguous:3,test:4};

// Only host sources supply roots and edges. Trace the protected closure to
// a fixed point. A second use may revoke a previously observed subject.
export function verificationRoles(files, {requireResolved=true}={}) {
    const sources=new Map(files.map(({path,content})=>[path,content]));
    const roles=new Map(), queue=[], modules=new Map(), forwarders=new Map();
    function syntax(path) {
        if (!modules.has(path)) {
            try {
                modules.set(path,parse(sources.get(path),{sourceType:'unambiguous',plugins:['typescript','jsx']}));
            } catch {
                throw new Error('Cannot establish verification roles in '+path+'. Review test maintenance separately.');
            }
        }
        return modules.get(path);
    }
    let remaining=20000;
    const spend=()=>{
        if (--remaining<0) throw new Error('Verification dependency limit reached. Review test maintenance separately.');
    };
    function mark(path,role,reason) {
        spend();
        const entry=roles.get(path);
        const evidence=entry?.evidence || [];
        evidence.push(reason);
        if (entry && (entry.role==='subject')!==(role==='subject')) role='ambiguous';
        if (entry && priority[entry.role]>=priority[role]) return;
        roles.set(path,{role,evidence});
        if (role!=='subject' && (!entry || entry.role==='subject')) {
            queue.push(path);
            for (const parent of forwarders.get(path) || []) mark(parent,'ambiguous',path+' → protected forwarding');
        }
    }
    for (const path of [...sources.keys()].sort()) if (convention(path))
        mark(path,isGeneratedTestFile(path)?'test':'helper','verification root');
    const pinned=new Map(), contracts=new Map(), exportsByPath=new Map();
    function contract(path,name) {
        if (!path || !code.test(path) || sources.get(path).length>64000) return;
        if (!contracts.has(path)) contracts.set(path,new Map());
        const cache=contracts.get(path);
        if (!cache.has(name)) cache.set(name,registryModule(syntax(path).program,name));
        return cache.get(name);
    }
    function visit(from,{specifier,role,reason,name,pair},depth=0) {
        const path=resolveInput(from,specifier,sources);
        if (!path) {
            if (requireResolved && resolveGeneratedTarget(from,specifier))
                throw new Error('Unresolved verification dependency in '+from+'. Review test maintenance separately.');
            return;
        }
        if (pair && isGeneratedTestFile(from)) {
            const peer=resolveInput(from,pair.specifier,sources);
            const write=contract(path,name), read=contract(peer,pair.name);
            if (write && read && peer!==path && (!roles.has(peer) || roles.get(peer).role==='subject')) {
                // A later mixed or protected invocation also revokes the
                // registration proof, just as it would a forwarded export.
                if (!forwarders.has(peer)) forwarders.set(peer,new Set());
                forwarders.get(peer).add(path);
                pinned.set(path,write);
                pinned.set(peer,read);
                role='subject';
                reason='PluginRegistry.registerHandler → '+peer+' PluginRegistry.callHandler → equal';
            }
        }
        const evidence=from+' → '+reason+(name?' ('+name+')':'');
        if (role==='subject') {
            if (code.test(path) && depth<16 && !exportsByPath.has(path))
                exportsByPath.set(path,subjectExports(syntax(path),spend));
            const target=depth<16 && exportsByPath.get(path)?.get(name);
            if (!target) return mark(path,'ambiguous',from+' → unresolved export');
            if (target!==true) {
                const leaf=resolveInput(path,target.specifier,sources);
                if (!leaf) return mark(path,'ambiguous',from+' → unresolved forwarding');
                visit(path,{...target,role,reason:'forwarded '+name},depth+1);
                if (roles.get(leaf)?.role!=='subject') return mark(path,'ambiguous',from+' → protected forwarding');
                if (!forwarders.has(leaf)) forwarders.set(leaf,new Set());
                forwarders.get(leaf).add(path);
            }
        }
        mark(path,role,evidence);
    }
    const proof = numericVerification(sources,syntax,spend);
    for (const path of queue) {
        if (!code.test(path)) continue;
        for (const edge of dependencies(syntax(path),spend,proof)) visit(path,edge);
    }
    for (const [path,ranges] of pinned) {
        const entry=roles.get(path);
        if (entry?.role==='subject' && ranges.length) entry.fixed=ranges;
    }
    return roles;
}

export const verificationPaths = files => new Set([...verificationRoles(files)]
    .filter(([,entry])=>entry.role!=='subject').map(([path])=>path));

// A comparison must still produce a different revision after deletion,
// even if the remaining test can no longer resolve the removed input.
export function verificationInputs(files,roles=verificationRoles(files,{requireResolved:false})) {
    return ['verification-roles-v1',files.filter(file=>roles.has(file.path)).map(({path,content})=>{
        const {role,evidence,fixed}=roles.get(path);
        const input=[path,role,role==='subject'?evidence:content];
        if (fixed) input.push(fixed.map(([start,end])=>content.slice(start,end)));
        return input;
    }).sort(([a],[b])=>a<b?-1:a>b?1:0)];
}

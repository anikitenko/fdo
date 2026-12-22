const value=()=>({type:'Number',text:''});
export const newCase=()=>({args:[value()],expected:value()});
export const newCriterion=()=>({name:'',kind:'boundary',cases:[newCase()]});
export const newSuite=()=>({source:'',path:'',symbol:'',seed:String(crypto.getRandomValues(new Uint32Array(1))[0] || 1),
    criteria:[newCriterion()]});

function field(value) {
    if (value===null) return {type:'Null',text:''};
    if (typeof value==='object') return {type:'Number',text:value.number};
    return {type:typeof value==='number' ? 'Number' : typeof value==='boolean' ? 'Boolean' : 'Text',text:String(value)};
}
export function editExamples(suite) {
    return {source:suite.source,path:suite.path.slice(1),symbol:suite.symbol,seed:String(suite.seed),
        criteria:suite.criteria.map(({name,kind,cases})=>({name,kind,
            cases:cases.map(([args,result])=>({args:args.map(field),expected:field(result)}))}))};
}

const label=/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/;
function parse({type,text},where) {
    if (type==='Text') return text;
    if (type==='Boolean') return text==='true';
    if (type==='Null') return null;
    const raw=text.trim();
    if (['NaN','Infinity','-Infinity'].includes(raw)) return {number:raw};
    const result=Number(raw);
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(raw) || !Number.isFinite(result))
        throw Error(where+' needs a number. Use a decimal point or scientific notation.');
    return Object.is(result,-0) ? {number:'-0'} : result;
}
export function compileDraft(draft,files) {
    const path='/'+draft.path.replace(/^\//,'');
    const seed=Number(draft.seed);
    if (!label.test(draft.source)) throw Error('Give the suite a name of up to 64 characters starting with a letter or number.');
    if (!files.some(file=>file.path===path)) throw Error('Choose a JavaScript or TypeScript module from this workspace.');
    if (!/^[A-Za-z_$][\w$]*$/.test(draft.symbol)) throw Error('Enter a named export such as calculate.');
    if (!/^\d+$/.test(draft.seed) || !Number.isSafeInteger(seed) || seed<1 || seed>4294967295)
        throw Error('Use a seed from 1 to 4,294,967,295.');
    const names=new Set();
    const criteria=draft.criteria.map(({name,kind,cases},i)=>{
        if (!label.test(name) || names.has(name)) throw Error('Give criterion '+(i+1)+' a unique name of up to 64 characters.');
        names.add(name);
        return {name,kind,cases:cases.map(({args,expected},j)=>{
            const prefix=name+' · Case '+(j+1);
            return [args.map((item,k)=>parse(item,prefix+' · Input '+(k+1))),parse(expected,prefix+' · Expected result')];
        })};
    });
    return {version:1,source:draft.source,path,symbol:draft.symbol,seed,criteria};
}

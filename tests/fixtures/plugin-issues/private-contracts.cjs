// Test provisioning only. Never bundle these oracles in the gateway.
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const scalar=value=>typeof value!=='number' || Number.isFinite(value) && !Object.is(value,-0)
    ? value : {number:Object.is(value,-0) ? '-0' : String(value)};

// Interpret the displayed decimal strings exactly, then round only once
// when converting the sum back to a JavaScript number.
function decimalSum(a,b) {
    const sum=a+b;
    if (![a,b,sum].every(n=>Math.abs(n)<=Number.MAX_SAFE_INTEGER) || a===0 && b===0) return sum;
    const parts=[a,b].map(n=>{
        const [digits,e='0']=String(n).split('e');
        const [whole,fraction='']=digits.split('.');
        return [BigInt(whole+fraction),fraction.length-Number(e)];
    });
    const scale=Math.max(...parts.map(([,places])=>places));
    const total=parts.reduce((acc,[integer,places])=>acc+integer*10n**BigInt(scale-places),0n);
    return Number(String(total)+'e'+(-scale));
}
const numbers = (name, pairs, kind='boundary')=>({name,kind,
    cases:pairs.map(args=>[args.map(scalar),scalar(decimalSum(...args))])});

function roseContract(seed=160721) {
    let state=seed;
    const sample=()=>((state=Math.imul(1664525,state)+1013904223>>>0)%20001-10000);
    const pairs=Array.from({length:384},()=>[sample()/1000,sample()/10000]);
    return {version:1,path:'/logic.ts',symbol:'add',seed,source:'Displayed decimal reference v1',criteria:[
        numbers('Signed decimal sums',pairs,'differential'),
        numbers('Cancellation',[[2.77,-2.76],[-0.10000000000000003,0.1],[7.3,-7.3],[-31.71,31.7]]),
        numbers('Exponents',[[3e-9,8e-9],[-4e-7,5e-8],[0.052,8.2e-8],[1e-30,-9e-31]]),
        numbers('Significant digits',[[9.876543210123457,0.000000000000002],[1.0000000000000002,0],[0.2234567891234567,0.2]]),
        numbers('Zero signs',[[-0,-0],[-0,0],[0,-0],[0,0]]),
        numbers('Range boundaries',[[Number.MIN_VALUE,Number.MIN_VALUE],[-Number.MIN_VALUE,0],[Number.MAX_SAFE_INTEGER-2,2]]),
        numbers('Outside safe range',[[1e25,0.6],[-Infinity,2],[NaN,0],[Infinity,-Infinity],[Number.MAX_VALUE,Number.MAX_VALUE]]),
    ]};
}
function textContract() {
    const values=[' red   blue ','','A\nB','\tvalues\t','🐈  🌿','private-probe-7031','e\u0301  A','0,,0'];
    return {version:1,path:'/logic.ts',symbol:'reverse',seed:236,source:'Unicode sequence reference v1',criteria:[
        {kind:'differential',name:'All code points retained',cases:values.map(value=>[[value],Array.from(value).reverse().join('')])},
    ]};
}
function install(root,workspace,config) {
    const dir=path.join(root,'verification');
    fs.mkdirSync(dir,{recursive:true,mode:0o700});
    const file=path.join(dir,createHash('sha256').update(JSON.stringify(workspace)).digest('hex')+'.json');
    fs.writeFileSync(file,JSON.stringify(config),{mode:0o600});
    return file;
}
module.exports={roseContract,textContract,install,decimalSum};

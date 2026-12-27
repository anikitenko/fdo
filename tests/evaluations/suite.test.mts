import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {compileSuite,writeSuite,type Suite} from '../../scripts/evaluations/suite.mts'
import {rose} from '../fixtures/plugin-issues/rose.eval.mts'
import oracle from '../fixtures/plugin-issues/private-contracts.cjs'

const suite=rose(oracle.decimalSum)
test('typed generators reproduce all 407 private cases and special scalars across seeds',()=>{
    for (const seed of [160721,42,4294967295]) {
        const result=compileSuite(suite,seed)
        assert.deepEqual(result,oracle.roseContract(seed))
        assert.equal(result.criteria.flatMap(row=>row.cases).length,407)
    }
    assert.notDeepEqual(compileSuite(suite,1).criteria[0],compileSuite(suite,2).criteria[0])
})

test('trusted string, boolean, nullable and zero-argument checks use the same format',()=>{
    const spec:Suite<[string,boolean]>={source:'Flags v2',symbol:'read',path:'/flags.js',
        reference:(text,enabled)=>enabled?text:null,criteria:[{name:'Other',kind:'property',inputs:[['🌿',true],['',false]]}]}
    assert.deepEqual(compileSuite(spec,1).criteria[0].cases,[[['🌿',true],'🌿'],[['',false],null]])
    assert.deepEqual(compileSuite<[]>({...spec,reference:()=>false,criteria:[{kind:'boundary',name:'Empty',inputs:[[]]}]},1)
        .criteria[0].cases,[[[],false]])
})

test('bounds, ambiguity and unstable expected results fail before export',()=>{
    for (const invalid of [0,1.5,NaN,4294967296]) assert.throws(()=>compileSuite(suite,invalid))
    for (const path of ['/../a.ts','/node_modules/mod.ts','/src//a.js'] as const) assert.throws(()=>compileSuite({...suite,path},1))
    assert.throws(()=>compileSuite({...suite,criteria:[...suite.criteria,suite.criteria[0]]},1))
    let n=0
    assert.throws(()=>compileSuite<[number,number]>({...suite,reference:()=>n++},1),/Unstable/)
    assert.throws(()=>compileSuite({...suite,criteria:[{...suite.criteria[0],inputs:Array(1025).fill([1,1])}]},1))
    assert.throws(()=>compileSuite<[number,number]>({...suite,reference:()=>('x'.repeat(2048))},1),/512/)
})

test('export is data only, deterministic and refuses overwrites',()=>{
    const dir=mkdtempSync(join(tmpdir(),'evaluation-'))
    try {
        const file=join(dir,'rose.fdo-eval')
        writeSuite(file,suite,9)
        assert.throws(()=>writeSuite(file,suite,42))
        assert.equal(readFileSync(file,'utf8'),JSON.stringify(oracle.roseContract(9)))
        let n=0
        assert.throws(()=>writeSuite(file,{...suite,criteria:[{...suite.criteria[0],inputs:():[number,number][]=>[[++n,1]]}]},1),/Unstable generation/)
    } finally {rmSync(dir,{recursive:true,force:true})}
})

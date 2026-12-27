/** @jest-environment node */
import {numericGuidance,describeFailure,behaviorSchema,behaviorFeedback} from '../../src/utils/ai/gateway/repairBehavior';
import {focusedFailure} from '../../src/utils/ai/gateway/repairExamples';

const history={baselineChecks:[['a',true],['b',false],['c',false]],attempts:[],
    best:{id:'best',executed:[['a',true],['b',true],['c',false]]}};
const attempt={parent:'best',family:'same-checks',executed:[['a',true],['b',false],['c',false]]};
const measure=(name,body,actual)=>{
    const file={path:'/logic.ts',content:'export function transform('+name+':number){return '+body+';}'};
    const test={path:'/logic.test.ts',content:"import {test} from 'node:test'; import assert from 'node:assert/strict';"+
        "import {transform} from './logic';test('case',()=>assert.equal(transform(1),4));"};
    return focusedFailure({files:[file],workspace:[file,test],results:[{file:test.path,name:'case',passed:false,
        comparison:{expected:'4',actual},failureKind:'assertion'}]});
};

test('a lost improvement differs from an unresolved failure across routes and cosmetic changes',()=>{
    const behavior=describeFailure(history,attempt,measure('x','x+1','2'));
    expect(behaviorSchema.parse(behavior)).toMatchObject({lost:1,unresolved:1,protected:1,technique:'arithmetic',repeated:false});
    const next={...history,compacted:[{...attempt,behavior}]};
    const other=measure('renamed',' /* other model */ renamed + 2','3');
    expect(describeFailure(next,attempt,other).repeated).toBe(true);
    expect(describeFailure(next,{...attempt,parent:'other'},other).repeated).toBe(false);
    expect(describeFailure(next,attempt,measure('x','Math.floor(x)','1')).repeated).toBe(false);
    expect(describeFailure(next,attempt,{}).technique).toBe('unknown');
    expect(describeFailure(next,{...attempt,executed:[['d',false]]},other)).toBeUndefined();
    expect(behaviorFeedback({...attempt,behavior},history.best,other)).toMatch(/Restore lost behavior first/);
    expect(JSON.stringify(behavior)).not.toMatch(/renamed|other model|logic.ts/);
});

test('public sign and zero measurements guide a cold route without inventing operands',()=>{
    const focus={symbol:'transform',operations:['BigInt'],examples:[{expected:'-3.75',actual:'3.75'}],
        comparisons:[{expected:'0',actual:'-0'}]};
    expect(numericGuidance(focus)).toMatch(/Measured sign reversal/);
    expect(numericGuidance(focus)).toMatch(/Measured signed-zero mismatch/);
    expect(numericGuidance({...focus,symbol:undefined})).toBe('');
    expect(numericGuidance({...focus,controlsOnly:true,examples:[{expected:'-3.75'}],comparisons:[]})).not.toMatch(/Measured/);
});

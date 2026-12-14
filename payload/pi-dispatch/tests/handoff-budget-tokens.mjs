// Optional host-only replay. Run explicitly with js-tiktoken@1.0.21 installed.
// o200k_base is a comparison scale, not a claim about any provider's billing.
import test from 'node:test';
import assert from 'node:assert/strict';
import {getEncoding} from 'js-tiktoken';
import {recorded,repeated} from './handoff-context-fixtures.mjs';
import {piRuntime,finalizePiInput} from '../scripts/worker-runtime/pi/index.mjs';

const tokenizer = getEncoding('o200k_base');
const countTokens = text => tokenizer.encode(text,[],[]).length;
const base = {unit:'tokens',window:16000,system:300,tools:240,output:1024,pending:32,authorization:24,countTokens};
const request = {access:'read',timeoutSeconds:600};
const check = {available:false,reason:'fixture'};

for (const [sample,fixture,expectReduction] of [
  ['historical-result',recorded(),false],
  ['repeated-implementation',repeated(),true],
  ['repeated-observation',repeated('Malkuth'),true],
]) {
  test('actual host token count and one-token boundary for '+sample, t=>{
    const {task,upstreamResults} = fixture;
    const previous = process.env.YHWH_HANDOFF_CONTEXT;
    t.after(()=>{
      if (previous === undefined) delete process.env.YHWH_HANDOFF_CONTEXT;
      else process.env.YHWH_HANDOFF_CONTEXT = previous;
    });
    const compile = (mode,roleWindow=base.window) => {
      process.env.YHWH_HANDOFF_CONTEXT = mode;
      const prepared = piRuntime.prepare(request,task,{
        resultFormat:'json',upstreamResults,structuredResultTool:true,
        dispatchStarted:performance.now(),childEnvironment:()=>({}),
        handoffBudget:{...base,roles:{[task.role]:{window:roleWindow}}},
      });
      const {input,handoffContext:{budget}} = finalizePiInput(prepared,task,check);
      assert.equal(budget.chosen,countTokens(input));
      return {input,budget};
    };
    const plain = compile('off');
    const compact = compile('compact');
    const {chosen,original,reserved} = compact.budget;
    const limit = chosen+reserved;
    assert.equal(original,plain.budget.chosen);
    assert.equal(chosen < original,expectReduction);
    assert.equal(compile('compact',limit).input,compact.input);
    assert.throws(()=>compile('compact',limit-1),error =>
      error.code==='HANDOFF_BUDGET_EXCEEDED' && error.budget.overBy===1 && error.modelExecutionStarted===false);
    const shadow = compile('shadow',limit-1);
    assert.equal(shadow.input,plain.input);
    assert.equal(shadow.budget.projected,chosen);
    assert.equal(shadow.budget.projectedOverBy,1);
    t.diagnostic(JSON.stringify({sample,role:task.role,original,chosen,reserved,limit}));
  });
}

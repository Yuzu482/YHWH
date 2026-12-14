import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {writeFileSync} from 'node:fs';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {dispatch} from '../scripts/dispatch.mjs';
import {createGatewayRuntime,loadGatewayOptions} from '../scripts/gateway.mjs';
import {readHandoffBudget} from '../scripts/handoff-budget.mjs';
import {piRuntime,finalizePiInput} from '../scripts/worker-runtime/pi/index.mjs';
import {memoryFixture} from './vector-memory-fixture.mjs';
import {roleValue} from './contract-fixtures.mjs';
import {compileKetherTask} from '../extensions/kether-envelope.js';

const policy = {unit:'utf8-bytes',window:48000,system:512,tools:320,output:1536,pending:23,authorization:100};
const selection='TASK_COMPONENTS_JSON={"version":1,"components":["projectMemory"]}';
const request={access:'workspace-write',timeoutSeconds:600};
const task={
  role:'Chesed',objective:'Inspect the current change',context:['观察 🧪','latest constraint'],
  writeScope:['source.md'],acceptance:['Keep the verified result'],
  verify:{commands:[{id:'unit',argv:['node','tests/unit.mjs'],cwd:'.'}]},
};
const pi = (budget,extra={})=>piRuntime.prepare(request,task,{
  handoffBudget:budget,resultFormat:'json',structuredResultTool:true,
  childEnvironment:()=>({}),dispatchStarted:performance.now(),...extra,
});
const available={available:true,manifest:{commands:task.verify.commands}};
const unavailable={available:false,reason:'fixture-no-check'};

test.beforeEach(t=>{
  const saved={YHWH_HANDOFF_CONTEXT:'compact',YHWH_MEMORY_MODE:'keyword'};
  for(const [key,value] of Object.entries(saved)){
    const old=process.env[key];process.env[key]=value;
    t.after(()=>{if(old===undefined)delete process.env[key];else process.env[key]=old;});
  }
});

test('static gateway policy admits byte reserves only, never callbacks or task-selected indices',t=>{
  const {cwd}=memoryFixture(t);
  const path=join(cwd,'test-config.json');
  writeFileSync(path,JSON.stringify({tokenFile:join(cwd,'source.md'),requestLedgerDir:cwd,providerCircuitFile:'fixture',auditFile:'fixture'}));
  const env={PI_GATEWAY_CONFIG:path};
  assert.equal(loadGatewayOptions(env).handoffBudget,undefined);
  assert.deepEqual(loadGatewayOptions({...env,YHWH_HANDOFF_BUDGET:JSON.stringify(policy)}).handoffBudget,policy);
  for (const value of ['{', 'null', '[]', ' '.repeat(8193), ...[
    {unit:'tokens'}, {roles:{unknown:{}}}, {optionalContext:[]}, {countTokens:1}, {pending:undefined},
    {tools:-1}, {window:1.5}, {window:Number.MAX_SAFE_INTEGER+1},
  ].map(change=>JSON.stringify({...policy,...change}))]) {
    assert.throws(()=>readHandoffBudget(value),{code:'HANDOFF_BUDGET_INVALID',modelExecutionStarted:false});
  }
});

test('Pi measures the final text including the editor framing and late check availability',()=>{
  for(const check of [available,unavailable]){
    const editorBroker={catalog:[{operationId:'inspect',title:'Read metadata'}]};
    const prepared=pi(policy,{editorBroker});
    const {input,handoffContext}=finalizePiInput(prepared,task,check);
    assert.match(input,/EDITOR_AUTHORIZATION_JSON=/);
    assert.match(input,check.available?/Available yhwh_run_check commandIds: unit/:/Sandbox check tool unavailable: fixture-no-check/);
    assert.equal(handoffContext.budget.chosen,Buffer.byteLength(input));
    assert.ok(handoffContext.budget.chosen>prepared.handoffContext.budget.chosen);
    assert.equal(handoffContext.budget.chosen,Buffer.byteLength(finalizePiInput(pi(undefined,{editorBroker}),task,check).input));
    assert.doesNotMatch(JSON.stringify(handoffContext),/观察|source\.md|Read metadata/);
  }
});

test('a late suffix overflows the hard budget before WSL starts, shadow measures the same overrun',async()=>{
  const full=pi(policy).handoffContext.budget;
  const tight={...policy,window:full.original+full.reserved+10};
  const prepared=pi(tight);
  assert.equal(prepared.handoffContext.budget.status,'fit');
  await assert.rejects(piRuntime.run(prepared,{request,task,resourceLimits:{timeoutSeconds:60},disableChecks:true}),
    {code:'HANDOFF_BUDGET_EXCEEDED',modelExecutionStarted:false});
  process.env.YHWH_HANDOFF_CONTEXT='shadow';
  const {input,handoffContext}=finalizePiInput(pi(tight),task,unavailable);
  assert.equal(handoffContext.budget.status,'split-required');
  assert.equal(handoffContext.budget.chosen,Buffer.byteLength(input));
  assert.match(input,/latest constraint/);
});

test('a trusted counter receives the final input, with no byte-to-token conversion',()=>{
  const measured=[];
  const prepared=pi({...policy,unit:'tokens',countTokens:text=>{measured.push(text);return 1234;}});
  const last=finalizePiInput(prepared,task,available);
  assert.equal(last.handoffContext.budget.chosen,1234);
  assert.equal(measured.at(-1),last.input);
  assert.throws(()=>pi({...policy,unit:'tokens'}),{code:'HANDOFF_BUDGET_UNMEASURED'});
});

test('Claude independent review stays exact or is blocked before runner invocation',async()=>{
  const provided=text=>({status:'provided',content:[text]});
  const reviewer={role:'Geburah',objective:'Review the supplied change',acceptance:['Check the evidence'],
    reviewPacket:{version:1,stage:'post-change',requirements:provided('Original goal'),changes:provided('Complete synthetic change'),
      context:provided('All constraints'),verification:provided('Still unverified')}};
  const options={target:'model',provider:'claude-code-cli',model:'claude-sonnet-5',access:'none',thinking:'medium',timeoutSeconds:30,reviewTier:'T1'};
  let calls=0;
  const run=handoffBudget=>dispatch({...options},undefined,structuredClone(reviewer),{
    handoffBudget,claudeCliEntryResolver:()=>'/synthetic/cli.js',
    claudeReviewerRunner:async({packet})=>{
      calls++;
      assert.equal(packet,compileKetherTask(reviewer));
      return {status:'completed',text:'fixture',phaseTimings:{otherMs:2},modelExecutionStarted:true};
    },
  });
  const {phaseTimings}=await run(policy);
  assert.equal(phaseTimings.handoffContext.budget.chosen,Buffer.byteLength(compileKetherTask(reviewer)));
  assert.equal(phaseTimings.otherMs,2);
  await assert.rejects(run({...policy,window:1000}),{code:'HANDOFF_BUDGET_EXCEEDED',modelExecutionStarted:false});
  assert.equal(calls,1);
});

async function gatewayCase(t,handoffBudget) {
  const {cwd,entry}=memoryFixture(t);
  entry('bound','Checkpoint','Private synthetic checkpoint reminder.');
  const attempts=[], packets=[];
  const runtime=createGatewayRuntime({
    roots:[cwd],requestLedgerDir:join(cwd,'.ledger'),sandboxStatus:{ok:true,backend:'fixture',resourceLimits:true},handoffBudget,
    schedulerOptions:{availableMemoryBytes:()=>Number.MAX_SAFE_INTEGER,pollIntervalMs:5},
    dispatchFn:async (request,_signal,task,options)=>{
      attempts.push(options.handoffBudget);
      const input=piRuntime.prepare(request,task,{...options,childEnvironment:()=>({}),dispatchStarted:performance.now()});
      packets.push(input.input);
      return {ok:true,provider:request.provider,model:request.model,text:'KETHER_RESULT_JSON='+JSON.stringify(roleValue(task.role)),
        phaseTimings:{handoffContext:input.handoffContext}};
    },
  });
  const server=runtime.makeServer(),client=new Client({name:'budget-binding',version:'1'});
  const [a,b]=InMemoryTransport.createLinkedPair();
  t.after(async()=>{await client.close();await server.close();await runtime.shutdown();});
  await server.connect(b);await client.connect(a);
  const input={cwd,provider:'openai-codex',model:'gpt-6-luna',access:'read',resourceProfile:'small',
    requestId:'budgeted',parentRunId:'first',task:{role:'Malkuth',objective:'Checkpoint',
      context:['current user request',selection,'UNTRUSTED GIT REFERENCE DATA; caller supplied'],
      acceptance:['Required'],readScope:['source.md']}};
  const result=await client.callTool({name:'dispatch_subagent',arguments:input});
  return {response:JSON.parse(result.content[0].text),attempts,packets};
}

test('a real gateway marks only its own retrieved entries, preserving caller data and provenance',async t=>{
  const {response,attempts,packets}=await gatewayCase(t,{...policy,roles:{Malkuth:{optional:0}}});
  assert.equal(response.ok,true,response.error);
  const [ref]=attempts[0].optionalContext;
  assert.equal(ref.kind,'memory');
  assert.equal(ref.index,2);
  assert.match(ref.sha256,/^[0-9a-f]{64}$/);
  assert.equal(response.phaseTimings.handoffContext.budget.omitted,1);
  assert.match(packets[0],/current user request/);
  assert.match(packets[0],/caller supplied/);
  assert.doesNotMatch(packets[0],/Private synthetic checkpoint reminder/);
});

test('MCP reports budget exhaustion and a split action without attempting a model call',async t=>{
  const {response,attempts,packets}=await gatewayCase(t,{...policy,window:128});
  assert.equal(attempts.length,1);
  assert.equal(packets.length,0);
  assert.equal(response.ok,false);
  assert.equal(response.code,'HANDOFF_BUDGET_EXCEEDED');
  assert.equal(response.status,'blocked');
  assert.equal(response.modelExecutionStarted,false);
  assert.equal(response.nextAction,'split-task-preserve-required-evidence');
  assert.ok(response.phaseTimings.handoffContext.budget.overBy>0);
  assert.doesNotMatch(JSON.stringify(response.phaseTimings),/current user request|Private synthetic/);
});

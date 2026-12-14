import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {createGatewayRuntime} from '../scripts/gateway.mjs';
import {createProjectMemoryContext} from '../scripts/project-memory-context.mjs';
import {refreshVectorMemory} from '../scripts/vector-memory-index.mjs';
import {piRuntime} from '../scripts/worker-runtime/pi/index.mjs';
import {unpackHandoff} from '../scripts/handoff-context.mjs';
import {repeated} from './handoff-context-fixtures.mjs';
import {roleValue} from './contract-fixtures.mjs';
import {memoryFixture} from './vector-memory-fixture.mjs';

const selection = 'TASK_COMPONENTS_JSON={"version":1,"components":["projectMemory"]}';
const task = {role:'Chochmah',objective:'Inspect checkpoint compression',readScope:['source.md'],
  context:['original',selection],acceptance:['Retain the original']};
const parse = result=>JSON.parse(result.content[0].text);

test.beforeEach(t=>{
  for(const key of ['YHWH_HANDOFF_CONTEXT','YHWH_MEMORY_MODE','YHWH_MEMORY_E5_MODEL']) {
    const previous=process.env[key];
    delete process.env[key];
    t.after(()=>{if (previous===undefined) delete process.env[key]; else process.env[key]=previous;});
  }
});

test('MCP search advertises optional read-only retrieval with workflow and repository checks',async t=>{
  const {cwd,entry,index,file}=memoryFixture(t);
  entry('stored','Checkpoint compression','Use checkpoint compression for handoffs.');
  const runtime=createGatewayRuntime({roots:[cwd],sandboxStatus:{ok:false},dispatchFn:()=>assert.fail('No model dispatch')});
  const server=runtime.makeServer(),client=new Client({name:'memory-search',version:'1'});
  const [a,b]=InMemoryTransport.createLinkedPair();
  const call=args=>client.callTool({name:'project_memory',arguments:{cwd,action:'search',query:'checkpoint',...args}});
  try {
    await server.connect(b);await client.connect(a);
    const meta=(await client.listTools()).tools.find(tool=>tool.name==='project_memory');
    assert.equal(meta.annotations.readOnlyHint,true);
    assert.deepEqual(meta.inputSchema.properties.retrieval.enum,['keyword','hybrid','vector']);
    assert.equal(parse(await call({retrieval:'hybrid'})).code,'WORKFLOW_TOPIC_REQUIRED');
    const {receipt:workflowReceipt}=parse(await client.callTool({name:'get_workflow',arguments:{topic:'project-memory'}}));
    const args={workflowReceipt,retrieval:'vector'};
    assert.equal(parse(await call(args)).vectorState,'missing');
    assert.equal(parse(await call({workflowReceipt,retrieval:'hybrid'})).matches,1);
    assert.equal(existsSync(index),false);
    await refreshVectorMemory({cwd});
    const original=readFileSync(file,'utf8');
    assert.equal(parse(await call(args)).entries[0].id,'stored');
    assert.equal(parse(await call({workflowReceipt})).vectorState,undefined);
    for (const request of [{includeInactive:true},{action:'refresh'},{action:'list'},
      {retrieval:'remote'},{cwd:join(cwd,'..')}]) {
      assert.equal((await call({...args,...request})).isError,true);
    }
    assert.equal(readFileSync(file,'utf8'),original);
  } finally {await client.close();await server.close();await runtime.shutdown();}
});

test('worker filters every source before ranking, keeps scope and budgets, never writes an index',async t=>{
  const {cwd,entry,file,index}=memoryFixture(t);
  // More unauthorized matches than the existing retrieval limit.
  for(let i=0;i<51;i++) entry('a'+i,'Checkpoint compression','Hidden detail',{paths:['source.md','other.md']});
  for(let i=0;i<8;i++) entry('z'+i,'Checkpoint compression','Allowed checkpoint compression facts '+i);
  await refreshVectorMemory({cwd});
  const original=readFileSync(file,'utf8');
  for(const retrieval of ['hybrid','vector']) {
    const service=createProjectMemoryContext({roots:[cwd],retrieval});
    const inject=(value=task,access='read',operation='dispatch_subagent',signal)=>
      service.inject({cwd,task:value,access,operation,signal});
    try {
      const before=structuredClone(task);
      const got=await inject();
      assert.deepEqual(task,before);
      assert.equal(got.context[0],'original');
      assert.equal(got.context.length,6);
      for(const text of got.context.slice(1)) {
        assert.match(text,/UNTRUSTED PROJECT MEMORY REFERENCE DATA/);
        assert.match(text,/Allowed checkpoint/);
        assert.doesNotMatch(text,/Hidden|other\.md/);
      }
      assert.ok(Buffer.byteLength(got.context.join('\n'))<=8192);
      assert.equal((await inject({...task,context:['x'.repeat(3950),'y'.repeat(3950),selection]})).context.length,2);
      assert.equal((await inject({...task,context:['original']})).context.length,1);
      assert.equal((await inject({...task,readScope:[]})).context.length,1);
      assert.equal((await inject({...task,role:'Geburah'})).context.length,1);
      assert.equal((await inject(task,'none')).context.length,1);
      assert.equal((await inject(task,'read','probe_model')).context.length,1);
      const canceled=new AbortController();canceled.abort();
      await assert.rejects(inject(task,'read','dispatch_subagent',canceled.signal),{name:'AbortError'});
    } finally {service.close();}
  }
  assert.equal(readFileSync(file,'utf8'),original);
  assert.equal(existsSync(join(index,'index.json')),false);
  writeFileSync(join(cwd,'source.md'),'edited');
  const service=createProjectMemoryContext({roots:[cwd],retrieval:'hybrid'});
  try {assert.deepEqual((await service.inject({cwd,task,access:'read'})).context,['original']);}
  finally {service.close();}
});

test('a complete MCP task chain combines scoped recall with reversible handoff and replays once',async t=>{
  const {cwd,entry}=memoryFixture(t);
  process.env.YHWH_HANDOFF_CONTEXT='compact';
  process.env.YHWH_MEMORY_MODE='hybrid';
  entry('a','Checkpoint compression','Preserve the latest unfinished check.');
  await refreshVectorMemory({cwd});
  const calls=[];
  const observed=repeated('Malkuth').entry.handoffResult;
  const runtime=createGatewayRuntime({
    roots:[cwd],requestLedgerDir:join(cwd,'.ledger'),sandboxStatus:{ok:true,backend:'fixture',resourceLimits:true},
    schedulerOptions:{availableMemoryBytes:()=>Number.MAX_SAFE_INTEGER,pollIntervalMs:5},
    dispatchFn:async (request,_signal,task,options)=>{
      const packet=piRuntime.prepare(request,task,{...options,childEnvironment:()=>({}),dispatchStarted:performance.now()});
      calls.push({packet,task,upstreamResults:options.upstreamResults});
      const value=task.role==='Malkuth' ? observed : roleValue(task.role);
      return {ok:true,provider:request.provider,model:request.model,text:'KETHER_RESULT_JSON='+JSON.stringify(value)};
    },
  });
  const server=runtime.makeServer(),client=new Client({name:'handoff-flow-test',version:'1'});
  const [a,b]=InMemoryTransport.createLinkedPair();
  const common={version:2,runGoal:'Inspect checkpoint compression',runAcceptance:['Retain the original'],phaseIndex:1};
  const run=async(requestId,role,stage,inputs)=>parse(await client.callTool({name:'dispatch_subagent',arguments:{
    cwd,provider:'openai-codex',model:'gpt-6-luna',access:'read',resourceProfile:'small',requestId,
    parentRunId:'handoff-flow',dependsOnRequestIds:inputs.map(i=>i.requestId),
    task:{...task,role,handoff:{...common,stage,inputs}},
  }}));
  try {
    await server.connect(b);await client.connect(a);
    const scout=await run('scout','Malkuth','scouted',[]);
    assert.equal(scout.ok,true,scout.error);
    const ref={requestId:'scout',role:'Malkuth',stage:'scouted',resultSha256:scout.contract.resultSha256};
    const plan=await run('plan','Chochmah','planned',[ref]);
    assert.equal(plan.ok,true,plan.error);
    const last=calls.at(-1);
    assert.equal(last.packet.handoffContext.reason,'compact');
    assert.match(last.packet.input,/Preserve the latest unfinished check/);
    assert.match(last.packet.input,/UNTRUSTED PROJECT MEMORY/);
    assert.equal(last.task.context.filter(s=>s.includes('UNTRUSTED PROJECT MEMORY')).length,1);
    const packed=JSON.parse(last.packet.input.match(/UPSTREAM_VIEW_JSON=(.*)/)[1]);
    assert.deepEqual(unpackHandoff(last.task,packed),last.upstreamResults);
    const replay=await run('plan','Chochmah','planned',[ref]);
    assert.equal(replay.idempotency.status,'replayed');
    assert.equal(calls.length,2);
  } finally {await client.close();await server.close();await runtime.shutdown();}
});

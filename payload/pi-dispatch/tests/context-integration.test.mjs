import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {workspaceDigest} from '../extensions/stage-handoff.js';
import {sha256} from '../scripts/host-handoff.mjs';
import {createHandoffStream} from '../scripts/host-handoff-session.mjs';
import {inspectHandoff, restoreHandoff, unpackHandoff} from '../scripts/handoff-context.mjs';
import {createProjectMemoryContext} from '../scripts/project-memory-context.mjs';
import {refreshVectorMemory} from '../scripts/vector-memory-index.mjs';
import {piRuntime, finalizePiInput} from '../scripts/worker-runtime/pi/index.mjs';
import {claudeCliRuntime} from '../scripts/worker-runtime/claude-code-cli/index.mjs';
import {memoryFixture} from './vector-memory-fixture.mjs';
import {recorded, repeated} from './handoff-context-fixtures.mjs';

const selection = 'TASK_COMPONENTS_JSON={"version":1,"components":["projectMemory"]}';
const reserve = {unit:'utf8-bytes',window:50000,system:200,tools:300,pending:120,authorization:40,output:1500};
const row = (packet,key) => JSON.parse(packet.split('\n').find(s=>s.startsWith(key+'=')).slice(key.length+1));
const copy = value => JSON.parse(JSON.stringify(value));
const proof = (ticket,status) => ({...ticket,status,receiptSha256:sha256(JSON.stringify([ticket,status]))});
const mustSplit = {code:'HANDOFF_BUDGET_EXCEEDED',modelExecutionStarted:false};
const expired = {code:'HANDOFF_CHECKPOINT_INVALID'};

test.beforeEach(t=>{
  for (const key of ['YHWH_MEMORY_E5_MODEL','YHWH_HANDOFF_CONTEXT']) {
    const original = process.env[key];
    delete process.env[key];
    t.after(()=>{if (original === undefined) delete process.env[key]; else process.env[key]=original;});
  }
});

// Use real runtime preparation and late host guidance, without launching a worker.
function materialize(task,upstreamResults,handoffBudget,mode) {
  if (mode) process.env.YHWH_HANDOFF_CONTEXT=mode;
  else delete process.env.YHWH_HANDOFF_CONTEXT;
  const prepared=piRuntime.prepare({access:'read',timeoutSeconds:180},task,{
    childEnvironment:()=>({}),dispatchStarted:performance.now(),upstreamResults,handoffBudget,
  });
  return finalizePiInput(prepared,task,{available:false,reason:'integration-fixture'});
}

for (const source of ['Malkuth','Chesed']) {
  test(source+' checkpoint → authorized recall → Pi packet preserves unresolved work and late messages',async t=>{
    const {cwd,entry,file}=memoryFixture(t);
    entry('visible','Checkpoint compression','Visible checkpoint compression evidence.');
    entry('hidden','Checkpoint compression','Other source must stay hidden.',{paths:['source.md','other.md']});
    await refreshVectorMemory({cwd});
    const initialIndex=readFileSync(file);
    const service=createProjectMemoryContext({roots:[cwd],retrieval:'hybrid'});
    t.after(()=>service.close());

    const sample=repeated(source);
    const {task,input,entry:{contract}}=sample;
    sample.cwd=cwd;
    contract.workspaceSha256=workspaceDigest(cwd);
    task.readScope=['source.md'];
    task.objective='Inspect checkpoint compression';
    if (source==='Chesed') task.verify={commands:[{id:'unit',argv:['node','tests/unit.mjs'],cwd:'.'}]};
    const inspection=inspectHandoff(sample);
    assert.equal(inspection.acceptanceVerified,false);
    const issues=source==='Chesed' ? inspection.openChecks.map(c=>c.name) : ['missing-source'];
    const evidence=source==='Chesed' ? inspection.openChecks : inspection.fields.deliverable.limitations;
    const binding=()=>({
      parentRunId:input.parentRunId,phaseIndex:task.handoff.phaseIndex,model:'fixture/model',
      sender:source,recipient:task.role,runAnchorSha256:contract.runAnchorSha256,workspaceSha256:contract.workspaceSha256,
      sourceSha256:sha256(JSON.stringify([task,contract,readFileSync(join(cwd,'source.md'),'utf8')])),
    });
    const events=[
      {sequence:1,requestId:'e1',text:'Initial observation'},
      {sequence:2,requestId:'e2',text:JSON.stringify(evidence),openItems:issues},
      {sequence:3,requestId:'e3',text:'用户更正：保留失败记录 🧪'},
      {sequence:4,requestId:'e4',text:'Recheck on the host before acceptance.'},
    ];
    const stream=createHandoffStream(binding);
    for (const index of [0,1]) {
      stream.append(events[index]);
      stream.recordReceipt(proof(stream.next().ticket,'acknowledged'));
    }
    const frozen=stream.freeze();
    stream.append(events[2]);
    const {ticket}=stream.next();
    stream.recordReceipt(proof(ticket,'delivered'));
    const summaryText='Original goal retained. Check the unresolved items below.';
    stream.install(frozen,{summaryId:'summary-1',summarySha256:sha256(summaryText)});
    const expectedHeadSha256=stream.snapshot().headSha256;
    const resume={events,expectedHeadSha256,snapshot:copy(stream.snapshot())};
    const restored=createHandoffStream(binding,resume);
    assert.deepEqual(restored.next(),{action:'check-receipt',ticket});
    const confirmed=proof(ticket,'acknowledged');
    restored.recordReceipt(confirmed);
    assert.equal(restored.recordReceipt(confirmed).applied,false);
    assert.deepEqual(restored.pending(),[events[3]]);
    const context=restored.context(summaryText);
    assert.deepEqual(context.messages,events.slice(1));
    const required=[context.summaryText,...context.messages.map(m=>m.text)];
    const selected={...task,context:[...required,selection]};
    let references=[];
    const augmented=await service.inject({cwd,task:selected,access:'read',onReferences:r=>{references=r;}});
    assert.deepEqual(augmented.context.slice(0,-1),required);
    assert.match(augmented.context.at(-1),/Visible checkpoint/);
    assert.doesNotMatch(JSON.stringify(augmented.context),/Other source|other\.md/);
    assert.deepEqual(references,[{kind:'memory',index:required.length,sha256:sha256(augmented.context.at(-1))}]);
    const projected={...sample,task:augmented};
    assert.throws(()=>restoreHandoff(inspection,projected),{code:'HANDOFF_CONTEXT_INVALID'});
    const refreshed=inspectHandoff(projected);
    assert.deepEqual(refreshed.openChecks,inspection.openChecks);
    const records=restoreHandoff(refreshed,projected);
    const policy={...reserve,roles:{[task.role]:{optional:0}},optionalContext:references};
    const shadow=materialize(augmented,records,policy,'shadow');
    const compact=materialize(augmented,records,policy,'compact');
    assert.deepEqual(row(shadow.input,'TASK_PACKET_JSON').context,augmented.context);
    assert.equal(shadow.handoffContext.budget.projectedOmitted,1);
    const payload=row(compact.input,'TASK_PACKET_JSON');
    assert.deepEqual(payload.context,required);
    assert.deepEqual(payload.forbidden,task.forbidden);
    assert.deepEqual(payload.acceptance,task.acceptance);
    assert.deepEqual(payload.readScope,task.readScope);
    assert.deepEqual(unpackHandoff(payload,row(compact.input,'UPSTREAM_VIEW_JSON')),records);
    const {budget}=compact.handoffContext;
    assert.equal(budget.omitted,1);
    assert.equal(budget.chosen,Buffer.byteLength(compact.input));
    assert.doesNotMatch(JSON.stringify(compact.handoffContext),/用户更正|Visible checkpoint|source\.md/);
    if (source==='Chesed') {
      assert.deepEqual(inspection.openChecks.map(c=>c.outcome),['unverified','failed']);
      assert.match(compact.input,/Sandbox check tool unavailable: integration-fixture/);
    }
    assert.throws(()=>materialize(augmented,records,{...policy,window:budget.chosen+budget.reserved-1},'compact'),mustSplit);
    // A declined prompt must not acknowledge anything, or rewrite the journal.
    assert.deepEqual(restored.pending(),[events[3]]);
    assert.equal(restored.next().ticket.sequence,4);
    assert.throws(()=>createHandoffStream(binding,{...resume,expectedHeadSha256:restored.snapshot().headSha256}),expired);
    writeFileSync(join(cwd,'source.md'),'Changed upstream evidence\n');
    assert.throws(()=>restored.context(summaryText),expired);
    assert.throws(()=>createHandoffStream(binding,resume),expired);
    const stale=await service.inject({cwd,task:selected,access:'read',onReferences:()=>assert.fail('stale reference')});
    assert.deepEqual(stale.context,required);
    assert.deepEqual(readFileSync(file),initialIndex);
  });
}

test('Geburah keeps the full review packet and distinguishes measurement from a hard limit',async t=>{
  const sample=recorded();
  const view=inspectHandoff(sample);
  const [{result}]=restoreHandoff(view,sample);
  const provided=text=>({status:'provided',content:[text]});
  const diff=['diff --git a/fixture.js b/fixture.js','--- a/fixture.js','+++ b/fixture.js',
    '@@ -1 +1 @@','-const outcome = "pending";','+const outcome = "unverified";',''].join('\n');
  const reviewPacket={
    version:1,stage:'post-change',
    requirements:provided(sample.task.handoff.runGoal),changes:provided(diff),
    context:provided('Independent review context 🧪'),verification:provided(JSON.stringify(result.deliverable.checks)),
  };
  const task={role:'Geburah',objective:'Review all supplied evidence',reviewPacket,context:['Full review instructions']};
  const service=createProjectMemoryContext({retrieval:'hybrid'});
  t.after(()=>service.close());
  const selected=await service.inject({task:{...task,context:[...task.context,selection]},access:'none',
    onReferences:()=>assert.fail('Reviewer cannot receive automatic recall')});
  assert.deepEqual(selected,task);
  const prepare=handoffBudget=>claudeCliRuntime.prepare({},selected,{resultFormat:'json',handoffBudget});
  const raw=prepare().packet;
  assert.deepEqual(row(raw,'TASK_PACKET_JSON').reviewPacket,reviewPacket);
  for (const mode of ['shadow','compact']) {
    process.env.YHWH_HANDOFF_CONTEXT=mode;
    const current=prepare({...reserve,roles:{Geburah:{optional:0}}});
    assert.equal(current.packet,raw);
    assert.doesNotMatch(current.packet,/UPSTREAM_VIEW_JSON=|UNTRUSTED PROJECT MEMORY/);
    assert.equal(current.handoffContext.budget.omitted,0);
    const window=Buffer.byteLength(raw)+current.handoffContext.budget.reserved;
    assert.equal(prepare({...reserve,window}).packet,raw);
    if (mode==='shadow') {
      const measurement=prepare({...reserve,window:window-1});
      assert.equal(measurement.packet,raw);
      assert.equal(measurement.handoffContext.budget.status,'split-required');
      assert.equal(measurement.handoffContext.budget.overBy,1);
    } else assert.throws(()=>prepare({...reserve,window:window-1}),mustSplit);
  }
});

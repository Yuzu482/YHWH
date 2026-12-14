import test from 'node:test';
import assert from 'node:assert/strict';
import {linked, repeated, recorded, largeHandoff, projectionLimit} from './handoff-context-fixtures.mjs';
import {roleValue} from './contract-fixtures.mjs';
import {collectHandoffResults, handoffProjectionState} from '../extensions/stage-handoff.js';
import {inspectHandoff, restoreHandoff, packHandoff, unpackHandoff} from '../scripts/handoff-context.mjs';
import {prepareRoleWorkerTaskPrompt as prepare} from '../scripts/task-packet-guidance.mjs';
import {piRuntime} from '../scripts/worker-runtime/pi/index.mjs';

test('inspection retains checks, evidence dependencies, unresolved work and all bindings', () => {
  const prior = repeated();
  const view = inspectHandoff(prior);
  assert.equal(view.state,'inspection');
  assert.equal(view.acceptanceVerified,false);
  assert.deepEqual(view.goal.runAcceptance, prior.task.handoff.runAcceptance);
  assert.deepEqual(view.openChecks.map(c=>c.outcome),['unverified','failed']);
  assert.equal(view.openChecks[0].executionLimitation.executor,'host');
  assert.deepEqual(new Set(view.omitted), new Set(['result','deliverable.summary','deliverable.changes']));
  const result = prior.upstreamResults[0].result;
  for (const key of ['evidence','changedFiles','assumptions','errors','status','uncertainty','nextAction']) {
    assert.deepEqual(view.fields[key],result[key]);
  }
  assert.deepEqual(view.fields.deliverable.checks,result.deliverable.checks);
  assert.deepEqual(restoreHandoff(structuredClone(view),prior),prior.upstreamResults);
  view.openChecks.pop();
  assert.throws(()=>restoreHandoff(view,prior),/modified/);
  assert.equal(inspectHandoff(prior).openChecks.length,2);
  assert.equal(inspectHandoff(linked()).acceptanceVerified,false);
});

test('observation selection keeps independent arrays, including limitations', () => {
  const prior = repeated('Malkuth');
  const view = inspectHandoff(prior);
  assert.deepEqual(view.fields.deliverable,prior.upstreamResults[0].result.deliverable);
  assert.equal(view.fields.deliverable.sources.length,1);
  assert.equal(view.fields.deliverable.observations.length,2);
  assert.deepEqual(view.omitted,['result']);
  assert.deepEqual(restoreHandoff(view,prior),prior.upstreamResults);
});

test('pending and awaiting-host-verification never become completed, stale views cannot be restored', () => {
  for (const state of ['pending','awaiting-host-verification']) {
    const prior = linked(), view = inspectHandoff(prior);
    prior.entry.state = state;
    assert.deepEqual(inspectHandoff(prior),{state:'waiting'});
    assert.throws(()=>restoreHandoff(view,prior));
  }
  for (const mutate of [
    s=>s.task.handoff.runGoal+=' edited', s=>s.task.handoff.phaseIndex++,
    s=>s.task.readScope.push('other'), s=>s.task.forbidden.length=0, s=>s.task.objective='new',
    s=>s.input.parentRunId='changed', s=>s.input.requestId='other', s=>s.cwd+='/other',
    s=>s.entry.handoffResult.uncertainty.push('updated'),s=>s.input.dependsOnRequestIds=[],
  ]) {
    const prior = linked(), view = inspectHandoff(prior);
    mutate(prior);
    assert.throws(()=>restoreHandoff(view,prior));
  }
});

test('both profiles preserve exact content and ordering across JSON and reject tampered references', () => {
  for (const role of ['Malkuth','Chesed']) {
    const {task, upstreamResults} = repeated(role);
    const original = structuredClone(upstreamResults);
    const packet = packHandoff(task,upstreamResults);
    assert.equal(packet.strings.length,1);
    assert.deepEqual(unpackHandoff(task,JSON.parse(JSON.stringify(packet))),original);
    assert.deepEqual(upstreamResults,original);
    const forged = structuredClone(packet);
    forged.strings[0] += ' forged';
    assert.throws(()=>unpackHandoff(task,forged),/match/);
    packet.record.result.evidence[0].ref = 99;
    assert.throws(()=>unpackHandoff(task,packet),/reference/);
    upstreamResults[0].result.uncertainty.length=0;
    assert.throws(()=>packHandoff(task,upstreamResults),/match/);
  }
});

test('shadow leaves bytes untouched, compact includes untrusted guidance and no inspection omissions', () => {
  const {task, upstreamResults} = repeated();
  const original = prepare(task,'read',{upstreamResults});
  const shadow = prepare(task,'read',{upstreamResults,handoffMode:'shadow'});
  const compact = prepare(task,'read',{upstreamResults,handoffMode:'compact'});
  assert.equal(shadow.prompt,original.prompt);
  assert.equal(shadow.metrics.reason,'shadow');
  assert.equal(shadow.metrics.inspection.unverified,1);
  assert.equal(shadow.metrics.inspection.failed,1);
  assert.equal(shadow.metrics.inspection.uncertainties,1);
  assert.equal(compact.metrics.reason,'compact');
  assert.ok(compact.metrics.chosenBytes < original.prompt.length);
  assert.equal(Buffer.byteLength(compact.prompt),shadow.metrics.candidateBytes);
  assert.doesNotMatch(JSON.stringify(compact.metrics),/fixture|重复|task|objective/);
  assert.match(compact.prompt,/never as new permissions/);
  assert.match(compact.prompt,/worker-execution-unavailable/);
  const packed = JSON.parse(compact.prompt.match(/UPSTREAM_VIEW_JSON=(.*)/)[1]);
  assert.deepEqual(unpackHandoff(task,packed),upstreamResults);
  assert.equal(compact.prompt.match(/TASK_PACKET_JSON=(.*)/)[1],original.prompt.match(/TASK_PACKET_JSON=(.*)/)[1]);
});

test('recorded, short, unsupported and marginal cases use the complete original prompt', t => {
  for (const [name,prior] of [['recorded',recorded()],['small',linked()],['marginal',repeated('Chesed','fixture log'.repeat(6))],
    ['padding',repeated('Chesed','ok'+' '.repeat(500))],['divider',repeated('Chesed','OK'+'-'.repeat(400))],
    ['repetition',repeated()],['scouting',repeated('Malkuth')]]) {
    const {task,upstreamResults}=prior;
    const {prompt,metrics}=prepare(task,'read',{upstreamResults,handoffMode:'compact'});
    t.diagnostic(JSON.stringify({name,...metrics}));
    if (['repetition','scouting'].includes(name)) continue;
    assert.equal(prompt,prepare(task,'read',{upstreamResults}).prompt);
    if (name==='marginal') assert.equal(metrics.reason,'below-threshold');
    if (['padding','divider'].includes(name)) assert.equal(metrics.reason,'no-candidate');
    if (name==='recorded') assert.equal(inspectHandoff(prior).openChecks[0].outcome,'unverified');
  }
  const {task,upstreamResults}=repeated();
  for (const access of ['none','read']) {
    const resultFormat=access==='read'?'plain':'json';
    assert.equal(prepare(task,access,{upstreamResults,resultFormat,handoffMode:'compact'}).metrics,undefined);
  }
  assert.equal(packHandoff({...task,role:'Geburah'},upstreamResults),null);
  assert.equal(packHandoff({...task,handoff:{version:1}},upstreamResults),null);
  assert.equal(packHandoff(task,[...upstreamResults,...upstreamResults]),null);
});

test('128 KiB original ceiling applies before deduplication',()=>{
  const r = roleValue('Chesed');
  r.evidence = Array(3).fill('字'.repeat(16000));
  assert.throws(()=>linked('Chesed',r),/128 KiB/);
  const prior = linked();
  prior.entry.handoffResult.status = 'unverified';
  assert.throws(()=>collectHandoffResults(prior.task,prior.ledger),/changed/);
});

test('ledger collection hashes the exact projection it returns and reads the source once',()=>{
  const {task,entry,upstreamResults} = repeated();
  let reads = 0;
  const ledger = {getOutcome:()=>({
    contract:entry.contract,
    get handoffResult() {
      reads++;
      return reads === 1 ? entry.handoffResult : {...entry.handoffResult,evidence:['changed']};
    },
  })};
  const records = collectHandoffResults(task,ledger);
  assert.equal(reads,1);
  assert.deepEqual(records,upstreamResults);
  assert.equal(handoffProjectionState(records).matches,true);
  assert.deepEqual(packHandoff(task,records),packHandoff(task,upstreamResults));
});

test('a projection seal covers all serialized fields and is never inherited by a copy',()=>{
  for (const source of ['Malkuth','Chesed']) {
    const {task,upstreamResults} = repeated(source);
    const copy = JSON.parse(JSON.stringify(upstreamResults));
    assert.equal(handoffProjectionState(copy).matches,null);
    assert.deepEqual(packHandoff(task,copy),packHandoff(task,upstreamResults));
    copy[0].result.evidence[1] = 'Changed observation';
    assert.throws(()=>packHandoff(task,copy),{code:'HANDOFF_CONTEXT_INVALID'});
    const state = handoffProjectionState(upstreamResults);
    const contract = upstreamResults[0].contract;
    contract.workspaceSha256 = contract.workspaceSha256.replace(/^./,c=>c==='0'?'1':'0');
    assert.deepEqual(handoffProjectionState(upstreamResults),{bytes:state.bytes,matches:false});
    assert.throws(()=>packHandoff(task,upstreamResults),{code:'HANDOFF_CONTEXT_INVALID'});
  }
});

test('rechecking a restored projection requires the same sanitized text, not just a matching result digest',()=>{
  const source = roleValue('Chesed');
  source.evidence = ['password=synthetic-fixture-only'];
  const {task,upstreamResults} = linked('Chesed',source);
  const restored = structuredClone(upstreamResults);
  assert.notEqual(restored[0].result.evidence[0],source.evidence[0]);
  assert.doesNotThrow(()=>packHandoff(task,restored));
  restored[0].result.evidence[0] = source.evidence[0];
  assert.throws(()=>packHandoff(task,restored),{code:'HANDOFF_CONTEXT_INVALID'});
});

test('both exact-limit projections preserve evidence, reject one extra byte and recheck mutations',()=>{
  for (const duplicate of [true,false]) {
    const {task,upstreamResults} = largeHandoff({duplicate,bytes:projectionLimit});
    assert.equal(Buffer.byteLength(JSON.stringify(upstreamResults)),131072);
    const original = prepare(task,'read',{upstreamResults}).prompt;
    const options = {upstreamResults,handoffMode:'compact'};
    const {metrics,prompt} = prepare(task,'read',options);
    assert.equal(metrics.inspection.failed,1);
    assert.equal(metrics.inspection.unverified,1);
    if (duplicate) {
      const json = prompt.split('\n').find(s=>s.startsWith('UPSTREAM_VIEW_JSON=')).slice('UPSTREAM_VIEW_JSON='.length);
      const packed = JSON.parse(json);
      assert.deepEqual(unpackHandoff(task,packed),upstreamResults);
      assert.equal(JSON.stringify(packed),json);
    } else {
      assert.equal(metrics.roundTrip,false);
      assert.equal(prompt,original);
    }
    assert.throws(()=>largeHandoff({duplicate,bytes:projectionLimit+1}),/128 KiB/);
    const evidence = upstreamResults[0].result.evidence;
    evidence[0] = 'X'+evidence[0].slice(1);
    assert.throws(()=>prepare(task,'read',options),{code:'HANDOFF_CONTEXT_INVALID'});
  }
});

test('Pi applies the host mode only, ignoring the request mode',t=>{
  const {task, upstreamResults} = repeated();
  const input = {access:'read',timeoutSeconds:300,handoffMode:'compact'};
  const ctx = {resultFormat:'json',upstreamResults,dispatchStarted:performance.now(),childEnvironment:()=>({})};
  const old = process.env.YHWH_HANDOFF_CONTEXT;
  t.after(()=>{if (old===undefined) delete process.env.YHWH_HANDOFF_CONTEXT; else process.env.YHWH_HANDOFF_CONTEXT=old;});
  delete process.env.YHWH_HANDOFF_CONTEXT;
  assert.match(piRuntime.prepare(input,task,ctx).input,/UPSTREAM_RESULTS_JSON=/);
  process.env.YHWH_HANDOFF_CONTEXT='compact';
  const result = piRuntime.prepare(input,task,ctx);
  assert.equal(result.handoffContext.reason,'compact');
  assert.match(result.input,/UPSTREAM_VIEW_JSON=/);
});

test('60 deterministic mixed-language handoffs preserve repeated strings, literal references and dependencies',()=>{
  let seed=465;
  const next=n=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed%n;};
  const words=['line\nbreak','{"ref":0}','路径/🧪','e\u0301','é','\\','"quoted"','$&','unverified','\u2028'];
  for(let i=0;i<60;i++) {
    const source=i%2===0?'Chesed':'Malkuth';
    const piece=Array.from({length:32},()=>words[next(words.length)]).join(' ');
    const value=roleValue(source);
    value.evidence=[piece,'{"ref":0}',piece,'retained',piece+'!'];
    value.uncertainty=[piece];
    value.assumptions=['same text with a different role'];
    if (source==='Chesed') {
      value.deliverable.checks[0].outcome=['passed','unverified','failed'][next(3)];
      value.deliverable.checks[0].evidence=piece;
    } else {
      value.deliverable.sources=[piece];
      value.deliverable.observations=[piece,'another observation'];
      value.deliverable.limitations=[piece];
    }
    const prior=linked(source,value);
    const packed=packHandoff(prior.task,prior.upstreamResults);
    assert.ok(packed);
    assert.equal(packed.record.result.evidence[1],'{"ref":0}');
    assert.equal(packed.record.result.uncertainty[0],piece);
    assert.deepEqual(unpackHandoff(prior.task,JSON.parse(JSON.stringify(packed))),prior.upstreamResults);
    const view=inspectHandoff(prior);
    assert.deepEqual(restoreHandoff(JSON.parse(JSON.stringify(view)),prior),prior.upstreamResults);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {sha256} from '../scripts/host-handoff.mjs';
import {createHandoffStream,createStageHandoff,resumeStage,stageSummary} from '../scripts/host-handoff-session.mjs';

const binding = {
  parentRunId:'run-1',runAnchorSha256:sha256('goal/acceptance'),workspaceSha256:sha256('workspace'),
  phaseIndex:1,sender:'Malkuth',recipient:'Chochmah',model:'fixture/small',sourceSha256:sha256('task/scope/files'),
};
const message = sequence => ({sequence,requestId:'id-'+sequence,text:'Original 🧪 原文 #'+sequence});
const summary = n => ({summaryId:'s-'+n,summarySha256:sha256('summary-'+n)});
const observation = (ticket,status) => ({...ticket,status,receiptSha256:sha256(JSON.stringify([ticket,status]))});
const ack = stream => {
  const {ticket,action} = stream.next();
  assert.equal(action,'send');
  stream.recordReceipt(observation(ticket,'acknowledged'));
  return ticket;
};
const copy = value => JSON.parse(JSON.stringify(value));
const restoreArgs = (snapshot,events) => ({events,snapshot:copy(snapshot),expectedHeadSha256:snapshot.headSha256});
const invalid = fn => assert.throws(fn,{code:'HANDOFF_CHECKPOINT_INVALID'});

test('generated, reserved, delivered and consumed are separate; only contiguous consumption can be frozen',()=>{
  const s = createHandoffStream(binding);
  const status = () => {
    const {generatedThrough,deliveredThrough,acknowledgedThrough} = s.snapshot();
    return [generatedThrough,deliveredThrough,acknowledgedThrough];
  };
  assert.equal(s.next().action,'idle');
  s.append(message(1));s.append(message(2));
  assert.deepEqual(status(),[2,0,0]);
  const first = s.next();
  assert.equal(first.text,message(1).text);
  assert.equal(first.ticket.inputSha256,sha256(first.text));
  assert.equal(s.freeze(),null);
  assert.deepEqual(s.next(),{action:'check-receipt',ticket:first.ticket});
  const delivered = observation(first.ticket,'delivered');
  s.recordReceipt(delivered);
  assert.deepEqual(status(),[2,1,0]);
  assert.equal(s.freeze(),null);
  assert.equal(s.recordReceipt(delivered).applied,false);
  invalid(()=>s.recordReceipt(observation(first.ticket,'not-delivered')));
  assert.deepEqual(s.pending(),[message(1),message(2)]);
  const confirmed = observation(first.ticket,'acknowledged');
  s.recordReceipt(confirmed);
  assert.deepEqual(status(),[2,1,1]);
  assert.equal(s.freeze().through,1);
  const before = s.snapshot();
  assert.equal(s.recordReceipt(confirmed).applied,false);
  assert.equal(s.append(message(1)).duplicate,true);
  assert.deepEqual(s.snapshot(),before);
  assert.equal(ack(s).sequence,2);
  assert.deepEqual(status(),[2,2,2]);
  assert.equal(s.next().action,'idle');
});

test('a new process reconciles uncertain sends and preserves messages appended after persistence',()=>{
  const s = createHandoffStream(binding);
  const events = [message(1),message(2)];
  s.append(events[0]);
  const {ticket} = s.next();
  const snapshot = s.snapshot();
  const url = new URL('../scripts/handoff-checkpoint.mjs',import.meta.url).href;
  const code = [
    'import {readFileSync} from "node:fs";',
    'const {url,binding,resume,proof}=JSON.parse(readFileSync(0,"utf8"));',
    'const s=(await import(url)).createHandoffStream(binding,resume);',
    'const action=s.next(); s.recordReceipt(proof);',
    'console.log(JSON.stringify({action,pending:s.pending(),next:s.next()}));',
  ].join('\n');
  const input = JSON.stringify({url,binding,resume:restoreArgs(snapshot,events),proof:observation(ticket,'acknowledged')});
  const child = spawnSync(process.execPath,['--input-type=module','--eval',code],{input,encoding:'utf8'});
  assert.equal(child.status,0,child.stderr);
  const result = JSON.parse(child.stdout);
  assert.deepEqual(result.action,{action:'check-receipt',ticket});
  assert.deepEqual(result.pending,[events[1]]);
  assert.equal(result.next.ticket.sequence,2);
  assert.equal(result.next.action,'send');
});

test('unknown, missing or stale receipts never retry; a proven non-delivery retries only the same message',()=>{
  const events = [message(1)];
  const s = createHandoffStream(binding);
  s.append(events[0]);
  const first = s.next();
  s.recordReceipt({...first.ticket,status:'unknown'});
  invalid(()=>s.recordReceipt({...first.ticket,status:'not-delivered'}));
  invalid(()=>s.recordReceipt({...first.ticket,status:'acknowledged',receiptSha256:'invalid'}));
  assert.equal(s.next().action,'check-receipt');
  const proof = observation(first.ticket,'not-delivered');
  s.recordReceipt(proof);
  const fresh = createHandoffStream(binding,restoreArgs(s.snapshot(),events));
  const retry = fresh.next();
  assert.deepEqual(retry,{...first,ticket:{...first.ticket,attempt:2}});
  invalid(()=>fresh.recordReceipt(proof));
  assert.equal(fresh.next().action,'check-receipt');
  fresh.recordReceipt(observation(retry.ticket,'delivered'));
  const delivered = createHandoffStream(binding,restoreArgs(fresh.snapshot(),events));
  assert.equal(delivered.next().action,'check-receipt');
  delivered.recordReceipt(observation(retry.ticket,'acknowledged'));
  assert.deepEqual(delivered.pending(),[]);
  assert.equal(createHandoffStream(binding,restoreArgs(delivered.snapshot(),events)).next().action,'idle');
});

test('late positive evidence before a retry prevents re-execution',()=>{
  const s = createHandoffStream(binding);
  s.append(message(1));
  const {ticket} = s.next();
  s.recordReceipt(observation(ticket,'not-delivered'));
  s.recordReceipt(observation(ticket,'delivered'));
  assert.equal(s.next().action,'check-receipt');
  s.recordReceipt(observation(ticket,'acknowledged'));
  assert.equal(s.next().action,'idle');
});

test('receipt tickets bind the recipient, attempt, message, prior events and exact journal prefix',()=>{
  const s = createHandoffStream(binding);
  const other = createHandoffStream(binding);
  for (const stream of [s,other]) {
    stream.append({...message(1),text:stream === s ? 'path A' : 'path B'});
    stream.append(message(2));
    ack(stream);
  }
  const {ticket} = s.next();
  const fork = other.next().ticket;
  assert.equal(fork.inputSha256,ticket.inputSha256);
  assert.notEqual(fork.prefixSha256,ticket.prefixSha256);
  invalid(()=>s.recordReceipt(observation(fork,'acknowledged')));
  for (const key of Object.keys(ticket)) {
    const changed = {...ticket,[key]:typeof ticket[key] === 'number' ? ticket[key]+1 : sha256('wrong')};
    invalid(()=>s.recordReceipt(observation(changed,'acknowledged')));
  }
  assert.equal(s.next().action,'check-receipt');
  assert.equal(s.snapshot().acknowledgedThrough,1);
});

test('incremental summaries pin unresolved originals, retain new acknowledgements and never consume the suffix',()=>{
  const events = [message(1),{...message(2),openItems:['lint-failed','host-unverified']},message(3),message(4)];
  const s = createHandoffStream(binding);
  s.append(events[0]);s.append(events[1]);ack(s);ack(s);
  const frozen = s.freeze();
  assert.deepEqual([frozen.from,frozen.through,frozen.previousSha256],[1,2,null]);
  s.append(events[2]);ack(s);s.append(events[3]);
  const first = s.install(copy(frozen),summary(1));
  assert.equal(first.through,2);
  assert.deepEqual(s.context().messages,events.slice(1));
  assert.equal(s.context().requiresSummary,true);
  assert.deepEqual(s.pending(),[events[3]]);
  invalid(()=>s.context('wrong summary'));
  assert.equal(s.context('summary-1').requiresSummary,false);
  assert.deepEqual(s.restoreMessage(events[0]),events[0]);
  invalid(()=>s.restoreMessage({...events[0],text:'changed'}));
  invalid(()=>s.install(frozen,summary(2)));
  const resumed = createHandoffStream(binding,restoreArgs(s.snapshot(),events));
  const second = resumed.freeze();
  assert.deepEqual([second.from,second.through,second.previousSha256],[3,3,first.checkpointSha256]);
  assert.deepEqual(second.openItems,first.openItems);
  invalid(()=>resumed.install(second,summary(1)));
  resumed.install(second,summary(2));
  assert.equal(resumed.freeze(),null);
  assert.deepEqual(resumed.context().messages,[events[1],events[3]]);
  const snapshot = resumed.snapshot();
  assert.doesNotMatch(JSON.stringify(snapshot),/原文|summary-2/);
  const final = createHandoffStream(binding,restoreArgs(snapshot,events));
  assert.deepEqual(final.context('summary-2'),resumed.context('summary-2'));
  assert.equal(ack(final).sequence,4);
});

test('a modified, superseded or uninstalled freeze cannot be reused and no copies mutate the stream',()=>{
  const s = createHandoffStream(binding);
  const event = {...message(1),openItems:['todo']};
  s.append(event);
  event.text='bad';event.openItems.length=0;
  assert.equal(s.pending()[0].text,message(1).text);
  ack(s);
  const old = s.freeze();
  invalid(()=>s.install({...old,through:2},summary(1)));
  invalid(()=>s.install({...old,openItems:[]},summary(1)));
  s.append(message(2));ack(s);
  const candidate = s.freeze();
  invalid(()=>s.install(old,summary(1)));
  const restored = createHandoffStream(binding,restoreArgs(s.snapshot(),[{...message(1),openItems:['todo']},message(2)]));
  invalid(()=>restored.install(candidate,summary(1)));
  const installed = s.install(candidate,summary(1));
  const expected = s.snapshot();
  candidate.openItems.length=0;
  installed.openItems.length=0;
  s.snapshot().checkpoint.openItems[0].openItems.length=0;
  s.context().messages[0].text='bad';
  assert.deepEqual(s.snapshot(),expected);
  assert.equal(s.context().messages[0].text,message(1).text);
});

test('resume requires trusted current head, exact journal, complete binding and unmodified coverage',()=>{
  const events = [message(1),message(2),message(3)];
  const s = createHandoffStream(binding);
  events.forEach(s.append);
  const old = s.snapshot();
  ack(s);s.install(s.freeze(),summary(1));
  const current = s.snapshot();
  const args = restoreArgs(current,events);
  invalid(()=>createHandoffStream(binding,{...args,snapshot:old}));
  invalid(()=>createHandoffStream(binding,{events,snapshot:current}));
  invalid(()=>createHandoffStream(binding,{events}));
  for (const key of Object.keys(binding)) {
    const changed = {...binding,[key]:key==='phaseIndex' ? 2 : sha256('other')};
    invalid(()=>createHandoffStream(changed,args));
  }
  for (const journal of [events.slice(0,2),events.toReversed(),[events[0],events[0],events[2]],
      [{...events[0],text:'changed'},...events.slice(1)],
      [...events.slice(0,2),{...events[2],text:'lost tail'}],[...events,message(5)]]) {
    invalid(()=>createHandoffStream(binding,{...args,events:journal}));
  }
  for (const mutate of [
    v=>v.generatedThrough--, v=>v.deliveredThrough++, v=>v.acknowledgedThrough++, v=>v.receiptsSha256=sha256('wrong'),
    v=>v.accepted=true, v=>v.checkpoint.through=2, v=>v.checkpoint.previousSha256=sha256('fork'),
    v=>v.checkpoint.openItems.push('extra'), v=>v.checkpoint.summarySha256=sha256('edited'),
  ]) {
    const snapshot = copy(current);mutate(snapshot);
    invalid(()=>createHandoffStream(binding,{...args,snapshot}));
  }
});

test('invalid or ambiguous input is rejected before mutating any offset',()=>{
  const s = createHandoffStream(binding);
  s.append(message(1));
  const before = s.snapshot();
  for (const event of [null,message(3),{...message(2),requestId:'id-1'},{...message(1),text:'edited'},
      {...message(1),openItems:['late']},{...message(2),openItems:['u','u']},
      {...message(2),text:'\uD800'},{...message(2),text:''},{...message(2),accepted:true}]) {
    invalid(()=>s.append(event));
  }
  assert.deepEqual(s.snapshot(),before);
  invalid(()=>s.install(null,summary(1)));
  invalid(()=>createHandoffStream({...binding,phaseIndex:0}));
  invalid(()=>createHandoffStream({...binding,sourceSha256:null}));
  invalid(()=>createHandoffStream({...binding,recipient:''}));
});

test('the stage adapter rechecks original scopes, sources, phase, model and artifact without changing legacy behavior',()=>{
  const patch = 'diff --git a/a b/a\n';
  const requestId = 'worker-1', parentRunId = 'parent-1', cwd = process.cwd(), tier = 'T1';
  const artifactSha256 = sha256(patch), result = {requestId,patch,patchSha256:artifactSha256};
  const handoff = {ok:true,requestId,parentRunId,tier,workspaceSha256:sha256(cwd),anchorSha256:sha256('goal'),
    artifactSha256,requiredCheckNames:['unit']};
  const request = {requestId,parentRunId,cwd,tier,model:'worker',task:{role:'Chesed',readScope:['a'],handoff:{phaseIndex:1}}};
  const input = {request,candidate:{handoff,requestId,artifactSha256,result,resultSha256:sha256(JSON.stringify(result))},
    sources:[{path:'a',text:'test',sha256:sha256('test')}]};
  const route = {recipient:'Netzach',model:'verifier'};
  const s = createStageHandoff(input,route);
  const events = [message(1)];
  s.append(events[0]);ack(s);
  const args = restoreArgs(s.snapshot(),events);
  assert.equal(createStageHandoff(input,route,args).next().action,'idle');
  assert.equal(resumeStage({...stageSummary(input),stage:'accepted'},input).stage,'candidate-ready');
  invalid(()=>createStageHandoff(input,{...route,model:'different'},args));
  assert.throws(()=>createStageHandoff(input,{...route,phaseIndex:2},args),/phase mismatch/);
  for (const mutate of [
    i=>i.sources[0].text='other', i=>i.request.task.readScope.push('extra'), i=>i.request.task.handoff.phaseIndex++,
    i=>i.request.model='different', i=>i.candidate.handoff.anchorSha256=sha256('changed'),
  ]) {
    const drift = structuredClone(input);mutate(drift);
    invalid(()=>createStageHandoff(drift,route,args));
  }
  const drift = structuredClone(input);drift.candidate.result.patch='changed';
  assert.throws(()=>createStageHandoff(drift,route,args),/hash mismatch/);
  const cut = s.freeze();
  input.sources[0].text = 'changed during summary';
  invalid(()=>s.install(cut,summary(1)));
  invalid(()=>s.context());
  invalid(()=>s.next());
});

test('interleavings preserve the exact unconsumed suffix and keep cumulative checkpoints incremental',()=>{
  // Vary the count appended or acknowledged at snapshot, freeze and install.
  let schedules = 0;
  for (let count = 1; count <= 6; count++) {
    const events = Array.from({length:count},(_,i)=>message(i+1));
    for (let atFreeze = 1; atFreeze <= count; atFreeze++) {
      for (let atSave = atFreeze; atSave <= count; atSave++) {
        for (let consumed = atFreeze; consumed <= atSave; consumed++) {
          const s = createHandoffStream(binding);
          for (let i = 0; i < atFreeze; i++) {s.append(events[i]);ack(s);}
          const cut = s.freeze();
          events.slice(atFreeze,atSave).forEach(s.append);
          for (let i = atFreeze; i < consumed; i++) ack(s);
          s.install(cut,summary(1));
          const t = createHandoffStream(binding,restoreArgs(s.snapshot(),events));
          assert.deepEqual(t.context().messages,events.slice(atFreeze));
          assert.deepEqual(t.pending(),events.slice(consumed));
          for (let i = consumed; i < count; i++) assert.equal(ack(t).sequence,i+1);
          if (atFreeze !== count) {
            const next = t.freeze();
            assert.deepEqual([next.from,next.through],[atFreeze+1,count]);
            t.install(next,summary(2));
          }
          assert.deepEqual(t.context().messages,[]);
          assert.equal(t.next().action,'idle');
          schedules++;
        }
      }
    }
  }
  assert.equal(schedules,126);
});

test('serialized state size stays independent of unpinned raw history',()=>{
  const s = createHandoffStream(binding);
  const payload = '字'.repeat(1024);
  for (let sequence=1; sequence<=512; sequence++) {
    s.append({...message(sequence),text:payload+sequence});
    ack(s);
    if (sequence % 32 === 0) s.install(s.freeze(),summary(sequence));
  }
  const snapshot = s.snapshot();
  assert.equal(snapshot.checkpoint.from,481);
  assert.equal(snapshot.checkpoint.through,512);
  assert.deepEqual(s.context().messages,[]);
  assert.ok(Buffer.byteLength(JSON.stringify(snapshot))<2048);
});

function fixtureStore() {
  let snapshot = null, head = null, writes = 0;
  return {
    get writes() {return writes;},
    resume:events => ({snapshot:copy(snapshot),expectedHeadSha256:head,events}),
    cas({streamSha256,expectedHeadSha256,snapshot:proposed}) {
      assert.equal(streamSha256,proposed.streamSha256);
      assert.doesNotMatch(JSON.stringify(proposed),/原文|🧪/);
      if (head !== expectedHeadSha256) return false;
      snapshot = copy(proposed);
      head = proposed.headSha256;
      writes++;
      return true;
    },
  };
}

test('competing hosts expose one send only after a successful create or update', async()=>{
  const events = [message(1),message(2)];
  const db = fixtureStore();
  const conflict = {code:'HANDOFF_CHECKPOINT_CONFLICT'};
  let winner;
  for (const event of events) {
    const hosts = Array.from({length:2},()=>{
      const host = createHandoffStream(binding,db.writes ? db.resume(events) : undefined);
      events.forEach(host.append);
      return host;
    });
    const claims = await Promise.allSettled(hosts.map(host=>host.reserveNext(db.cas)));
    assert.equal(claims.filter(c=>c.status==='fulfilled').length,1);
    const index = claims.findIndex(c=>c.status==='fulfilled');
    const {action,text,ticket} = claims[index].value;
    assert.equal(action,'send');
    assert.equal(text,event.text);
    assert.equal(ticket.sequence,event.sequence);
    assert.equal(claims[1-index].reason.code,conflict.code);
    assert.throws(hosts[1-index].next,conflict);
    const restarted = createHandoffStream(binding,db.resume(events));
    assert.deepEqual(await restarted.reserveNext(db.cas),{action:'check-receipt',ticket});
    winner = hosts[index];
    winner.recordReceipt(observation(ticket,'acknowledged'));
    const ref = winner.install(winner.freeze(),summary(event.sequence));
    const saved = await winner.save(db.cas);
    assert.equal(saved.headSha256,db.resume(events).expectedHeadSha256);
    assert.deepEqual(db.resume(events).snapshot.checkpoint,ref);
  }
  assert.equal(db.writes,4);
  assert.deepEqual(await winner.reserveNext(db.cas),{action:'idle'});
  assert.equal(db.writes,4);
});

test('a lost persistence response or cancellation after commit requires a fresh receipt check', async()=>{
  const events = [message(1)];
  for (const failure of ['lost','cancelled','revoked']) {
    const db = fixtureStore();
    const controller = new AbortController();
    const live = {...binding};
    const stream = createHandoffStream(()=>live);
    stream.append(events[0]);
    await assert.rejects(stream.reserveNext(async state=>{
      assert.ok(db.cas(state));
      if (failure === 'lost') throw new Error('response lost');
      if (failure === 'cancelled') controller.abort();
      if (failure === 'revoked') live.sourceSha256 = sha256('new scope');
      return true;
    },{signal:controller.signal}),failure === 'lost' ? /response lost/ :
      failure === 'cancelled' ? {name:'AbortError'} : {code:'HANDOFF_CHECKPOINT_INVALID'});
    assert.throws(stream.next,{code:'HANDOFF_CHECKPOINT_CONFLICT'});
    if (failure === 'revoked') {
      invalid(()=>createHandoffStream(live,db.resume(events)));
      continue;
    }
    const restored = createHandoffStream(binding,db.resume(events));
    const status = await restored.reserveNext(db.cas);
    assert.equal(status.action,'check-receipt');
    assert.equal('text' in status,false);
    restored.recordReceipt(observation(status.ticket,'not-delivered'));
    const retry = await restored.reserveNext(db.cas);
    assert.equal(retry.ticket.attempt,2);
    assert.equal(retry.ticket.requestId,status.ticket.requestId);
    assert.equal(db.resume(events).snapshot.active.attempt,2);
  }
});

test('append during persistence survives restart without mutating the reserved prefix',async()=>{
  const events = [message(1),message(2)];
  const db = fixtureStore();
  const stream = createHandoffStream(binding);
  stream.append(events[0]);
  const before = stream.snapshot();
  await assert.rejects(stream.reserveNext(db.cas,{signal:AbortSignal.abort()}),{name:'AbortError'});
  await assert.rejects(stream.reserveNext(null),{code:'HANDOFF_CHECKPOINT_INVALID'});
  assert.deepEqual(stream.snapshot(),before);
  const decision = await stream.reserveNext(async state=>{
    stream.append(events[1]);
    assert.throws(stream.next,{code:'HANDOFF_CHECKPOINT_CONFLICT'});
    assert.throws(stream.freeze,{code:'HANDOFF_CHECKPOINT_CONFLICT'});
    assert.equal(state.snapshot.generatedThrough,1);
    assert.deepEqual(stream.pending(),events);
    return db.cas(state);
  });
  assert.equal(decision.text,events[0].text);
  const restored = createHandoffStream(binding,db.resume(events));
  assert.deepEqual(restored.snapshot(),stream.snapshot());
  restored.recordReceipt(observation(decision.ticket,'acknowledged'));
  const followup = await restored.reserveNext(db.cas);
  assert.equal(followup.text,events[1].text);
  assert.equal(db.resume(events).snapshot.acknowledgedThrough,1);
  assert.equal(db.resume(events).snapshot.generatedThrough,2);
});

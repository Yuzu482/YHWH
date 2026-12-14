// Offline source-checkout verification. Use the standalone 4.36.0 distribution
// directly. No Lake, toolchain installation, downloads or project build output.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,mkdtempSync,readFileSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter,dirname,join} from 'node:path';
import {performance} from 'node:perf_hooks';
import {fileURLToPath} from 'node:url';
import {compileWriteScope,isAllowedPath} from '../payload/pi-dispatch/extensions/write-scope-guard.js';
import {fitHandoffBudget} from '../payload/pi-dispatch/scripts/handoff-budget.mjs';
import {createHandoffStream} from '../payload/pi-dispatch/scripts/handoff-checkpoint.mjs';
import {packHandoff,unpackHandoff} from '../payload/pi-dispatch/scripts/handoff-context.mjs';
import {roleValue} from '../payload/pi-dispatch/tests/contract-fixtures.mjs';
import {linked} from '../payload/pi-dispatch/tests/handoff-context-fixtures.mjs';

const cwd = fileURLToPath(new URL('.',import.meta.url));
const vectors = JSON.parse(readFileSync(join(cwd,'vectors.json'),'utf8'));
assert.equal(vectors.version,1);
const exe = process.platform==='win32' ? 'lean.exe' : 'lean';
const candidates = process.argv.slice(2);
if (candidates.length>1) throw Error('Usage: node proofs/check.mjs [path-to-lean]');
if (!candidates.length) {
  for (const dir of (process.env.PATH??'').split(delimiter).filter(Boolean)) candidates.push(join(dir,exe));
}
// Skip toolchain manager shims, which could otherwise start a download.
const binary = candidates.filter(p=>existsSync(p)).map(p=>realpathSync(p))
  .find(p=>existsSync(join(dirname(p),'../lib/lean/Std.olean')));
if (!binary) throw Error('Supply the existing Lean 4.36.0 toolchain binary, e.g. node proofs/check.mjs /path/to/bin/lean');

const dir = mkdtempSync(join(tmpdir(),'yhwh-lean-'));
const env = {...process.env,LEAN_PATH:dir};
delete env.LEAN_SYSROOT;
delete env.LEAN_SRC_PATH;
const run = (...args)=>execFileSync(binary,args,{cwd,env,encoding:'utf8',timeout:90000,windowsHide:true});
const ms = start=>Number((performance.now()-start).toFixed(2));
let output, compiler, compileMs, replayMs;
try {
  compiler = run('--version').trim();
  assert.match(compiler,/^Lean \(version 4\.36\.0,/);
  const start = performance.now();
  run('-DwarningAsError=true','-o',join(dir,'Handoff.olean'),'Handoff.lean');
  compileMs = ms(start);
  const replay = performance.now();
  output = run('-DwarningAsError=true','--run','Replay.lean','vectors.json');
  replayMs = ms(replay);
} finally {
  rmSync(dir,{recursive:true,force:true});
}
const theorems = output.split(/\r?\n/).filter(s=>s.startsWith('theorem ')).map(s=>s.slice(8)).sort();
// A new, unrelated theorem must not be able to replace a required property.
const requiredTheorems = [
  'required_retained','dependencies_retained','least_closed','protected_survives',
  'acknowledgement_idempotent','acknowledgement_contiguous','checkpoint_does_not_cover_pending',
  'late_messages_preserved','incremental_suffix','pins_preserved','visible_after_append',
  'slot_round_trip','projection_round_trip','all_sources_in_scope','mixed_sources_rejected',
  'admitted_within_both_limits',
];
for (const property of requiredTheorems) {
  assert.ok(theorems.includes('Yhwh.Handoff.'+property),'Missing compiled theorem: '+property);
}
assert.doesNotMatch(output,/sorryAx/);
const js = performance.now();

const sha = text=>createHash('sha256').update(text,'utf8').digest('hex');
const binding = {
  parentRunId:'conformance',runAnchorSha256:sha('goal'),workspaceSha256:sha('fixture'),
  phaseIndex:1,sender:'Chesed',recipient:'Netzach',model:'fixture',sourceSha256:sha('task'),
};
const message = (sequence,mask=0)=>({
  sequence,requestId:'event-'+sequence,text:'原文 🧪 '+sequence,
  ...(mask & (1<<(sequence-1)) ? {openItems:['pending-'+sequence]} : {}),
});
const receipt = ticket=>({...ticket,status:'acknowledged',receiptSha256:sha(JSON.stringify(ticket))});
const summary = {summaryId:'summary',summarySha256:sha('summary')};
const collect = type => output.split(/\r?\n/).filter(s=>s.startsWith(type+' '))
  .map(s=>JSON.parse(s.slice(type.length+1)));
const views = collect('view'), advances = collect('ack');
assert.equal(views.length,769);
assert.equal(advances.length,42);

for (const [count,cut,mask,kept,pending] of views) {
  const stream = createHandoffStream(binding);
  const events = Array.from({length:count},(_,i)=>message(i+1,mask));
  for (const event of events.slice(0,cut)) {
    stream.append(event);
    stream.recordReceipt(receipt(stream.next().ticket));
  }
  const frozen = stream.freeze();
  events.slice(cut).forEach(stream.append);
  if (cut) stream.install(frozen,summary);
  else assert.equal(frozen,null);
  const snapshot = stream.snapshot();
  // Test fixture only. A deployed host reads the latest head from trusted storage.
  const restored = createHandoffStream(binding,{
    events, snapshot:JSON.parse(JSON.stringify(snapshot)), expectedHeadSha256:snapshot.headSha256,
  });
  for (const view of [stream,restored]) {
    assert.deepEqual(view.context(cut ? 'summary' : undefined).messages,kept.map(n=>events[n-1]));
    assert.deepEqual(view.pending(),pending.map(n=>events[n-1]));
  }
}

const events = Array.from({length:6},(_,i)=>message(i+1));
const fresh = ()=>{
  const stream = createHandoffStream(binding);
  events.forEach(stream.append);
  return stream;
};
const reference = fresh();
const receipts = events.map(()=>{
  const proof = receipt(reference.next().ticket);
  reference.recordReceipt(proof);
  return proof;
});
for (const [consumed,seq,expected] of advances) {
  const stream = fresh();
  for (let i=0;i<consumed;i++) {
    stream.next();
    stream.recordReceipt(receipts[i]);
  }
  stream.next();
  const apply = ()=>stream.recordReceipt(receipts[seq-1]);
  if (seq > consumed+1) assert.throws(apply,{code:'HANDOFF_CHECKPOINT_INVALID'});
  else apply();
  assert.equal(stream.snapshot().acknowledgedThrough,expected);
}

// Compare actual JS byte accounting with the Lean dual-window decision.
const budgets = collect('budget'), scopes = collect('scope'), dictionaries = collect('dictionary');
assert.equal(budgets.length,vectors.budgets.length);
assert.equal(scopes.length,vectors.scopes.length);
assert.equal(dictionaries.length,vectors.dictionaries.length);
assert.ok(budgets.length>=8 && scopes.length>=10 && dictionaries.length>=5,
  'Incomplete shared handoff vectors');
for (const [i,{input,reserve,model,role,expected}] of vectors.budgets.entries()) {
  const spec = {unit:'utf8-bytes',window:model,system:0,tools:0,pending:0,
    authorization:0,output:reserve,roles:{Netzach:{window:role}}};
  let accepted = false;
  try {
    const result = fitHandoffBudget({task:{role:'Netzach'},mode:'off',spec,original:'x'.repeat(input)});
    assert.equal(result.budget.chosen,input);
    accepted = true;
  } catch (error) {
    assert.equal(error.code,'HANDOFF_BUDGET_EXCEEDED');
  }
  assert.equal(accepted,expected);
  assert.equal(accepted,budgets[i]);
}

// Compare normalized segments using the real JS path matcher. Filesystem
// access, canonicalization and source freshness have separate host tests.
const path = segments=>segments.join('/');
for (const [i,{files,trees,sources,expected}] of vectors.scopes.entries()) {
  const rules = [...files.map(path),...trees.map(parts=>path(parts)+'/**')];
  const compiled = rules.length ? compileWriteScope(rules) : [];
  const allowed = sources.length>0 && sources.every(parts=>isAllowedPath(path(parts),compiled));
  assert.equal(allowed,expected);
  assert.equal(allowed,scopes[i]);
}

// Use actual v2 records and long evidence slots. Compare reference placement,
// then require full field equality after serialization and expansion.
for (const [i,{slots,expected}] of vectors.dictionaries.entries()) {
  const source = roleValue('Chesed');
  source.evidence = slots.map(s=>'This synthetic observation belongs to the authorized fixture and remains open. '+s);
  const {task,upstreamResults} = linked('Chesed',source);
  const packed = packHandoff(task,upstreamResults);
  const evidence = packed?.record.result.evidence ?? source.evidence;
  const indices = evidence.map(item=>typeof item==='string' ? -1 : item.ref);
  assert.deepEqual(indices,expected);
  assert.deepEqual(indices,dictionaries[i]);
  if (packed) assert.deepEqual(unpackHandoff(task,JSON.parse(JSON.stringify(packed))),upstreamResults);
}
console.log(JSON.stringify({
  compiler,node:process.version,theorems:theorems.length,sorryAx:false,checked:theorems,
  views:views.length,receipts:advances.length,budgets:budgets.length,scopes:scopes.length,
  dictionaries:dictionaries.length,total:views.length+advances.length+budgets.length+scopes.length+dictionaries.length,
  timingMs:{compile:compileMs,leanReplay:replayMs,jsComparison:ms(js)},
},null,2));

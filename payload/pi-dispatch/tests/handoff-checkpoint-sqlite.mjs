// Explicit local test only. Requires Node with node:sqlite. This single-stream
// test store uses fixture data only and is never imported by the gateway.
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import {createHandoffStream} from '../scripts/handoff-checkpoint.mjs';

const sha = text=>createHash('sha256').update(text).digest('hex');
const binding = {
  parentRunId:'storage',runAnchorSha256:sha('goal'),workspaceSha256:sha('workspace'),
  phaseIndex:1,sender:'Malkuth',recipient:'Chochmah',model:'fixture',sourceSha256:sha('sources'),
};
const receipt = (ticket,status)=>({...ticket,status,receiptSha256:sha(JSON.stringify([ticket,status]))});

function store(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout=10000');
  const load = ()=>{
    const row = db.prepare('SELECT head, state FROM heads').get();
    const events = db.prepare('SELECT body FROM journal ORDER BY seq').all().map(row=>JSON.parse(row.body));
    if (row) return createHandoffStream(binding,{
      events,snapshot:JSON.parse(row.state),expectedHeadSha256:row.head,
    });
    const stream = createHandoffStream(binding);
    events.forEach(stream.append);
    return stream;
  };
  const cas = ({streamSha256,expectedHeadSha256,snapshot})=>{
    const data = JSON.stringify(snapshot);
    const result = expectedHeadSha256 === null
      ? db.prepare('INSERT INTO heads VALUES (?,?,?) ON CONFLICT(stream) DO NOTHING')
          .run(streamSha256,snapshot.headSha256,data)
      : db.prepare('UPDATE heads SET head=?, state=? WHERE stream=? AND head=?')
          .run(snapshot.headSha256,data,streamSha256,expectedHeadSha256);
    return result.changes===1;
  };
  return {db,load,cas};
}

async function compete(file) {
  const children = Array.from({length:4},()=>fork(fileURLToPath(import.meta.url),['claim',file],{
    execArgv:[],
  }));
  const wait = async child=>{
    const [message] = await once(child,'message',{signal:AbortSignal.timeout(15000)});
    return message;
  };
  const exits = children.map(child=>once(child,'exit'));
  const watchdog = setTimeout(()=>{
    for (const child of children) if (child.exitCode===null) child.kill();
  },20000);
  watchdog.unref();
  try {
    // All contestants read the same predecessor before any write is allowed.
    const ready = await Promise.all(children.map(wait));
    assert.equal(new Set(ready).size,1);
    const responses = children.map(wait);
    for (const child of children) child.send('go');
    const claims = await Promise.all(responses);
    assert.equal(claims.filter(r=>r.action==='conflict').length,3);
    assert.equal(claims.filter(r=>r.action==='send').length,1);
    for (const claim of claims) if (claim.action!=='send') assert.equal('text' in claim,false);
    return claims.find(r=>r.action==='send');
  } finally {
    for (const child of children) if (child.connected) child.disconnect();
    const statuses = await Promise.all(exits).finally(()=>clearTimeout(watchdog));
    for (const [code] of statuses) assert.equal(code,0);
  }
}

if (process.argv[2]==='claim') {
  const {db,load,cas} = store(process.argv[3]);
  try {
    const stream = load();
    const go = once(process,'message',{signal:AbortSignal.timeout(15000)});
    process.send(stream.snapshot().headSha256);
    assert.equal((await go)[0],'go');
    try {
      process.send(await stream.reserveNext(cas));
    } catch (error) {
      if (error.code!=='HANDOFF_CHECKPOINT_CONFLICT') throw error;
      process.send({action:'conflict'});
    }
  } finally {
    db.close();
  }
} else {
  const {test} = await import('node:test');
  test('four processes compete for one durable reservation, retry and next message',async t=>{
    const dir = mkdtempSync(join(tmpdir(),'yhwh-checkpoint-'));
    const file = join(dir,'消息 交接.sqlite');
    const {db,load,cas} = store(file);
    t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
    db.exec('CREATE TABLE heads(stream TEXT PRIMARY KEY, head TEXT, state TEXT);'+
      'CREATE TABLE journal(seq INTEGER PRIMARY KEY, body TEXT)');
    const add = event=>db.prepare('INSERT INTO journal VALUES (?,?)').run(event.sequence,JSON.stringify(event));
    const first = {sequence:1,requestId:'one',text:'原文 🧪',openItems:['unverified']};
    const late = {sequence:2,requestId:'two',text:'后到的约束'};
    add(first);

    const claim = await compete(file);
    assert.equal(claim.text,first.text);
    const uncertain = load();
    assert.deepEqual(await uncertain.reserveNext(cas),{action:'check-receipt',ticket:claim.ticket});
    uncertain.recordReceipt(receipt(claim.ticket,'not-delivered'));
    await uncertain.save(cas);
    const retry = await compete(file);
    assert.deepEqual(retry.ticket,{...claim.ticket,attempt:2});
    const received = load();
    received.recordReceipt(receipt(retry.ticket,'acknowledged'));
    const cut = received.freeze();
    add(late);
    received.install(cut,{summaryId:'range-1',summarySha256:sha('summary')});
    await received.save(cas);
    const restored = load();
    assert.deepEqual(restored.pending(),[late]);
    assert.deepEqual(restored.context('summary').messages,[first,late]);

    const next = await compete(file);
    assert.equal(next.text,late.text);
    const done = load();
    done.recordReceipt(receipt(next.ticket,'acknowledged'));
    await done.save(cas);
    assert.deepEqual(await load().reserveNext(cas),{action:'idle'});
    assert.equal(load().snapshot().acknowledgedThrough,2);
    assert.doesNotMatch(db.prepare('SELECT state FROM heads').get().state,/原文|后到的约束/);
  });
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {getEventListeners} from 'node:events';
import {readFileSync, readdirSync, unlinkSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {sparseEncoder} from '../scripts/memory-embeddings.mjs';
import {projectFiles} from '../scripts/project-memory.mjs';
import {refreshVectorMemory, vectorMemoryStatus} from '../scripts/vector-memory-index.mjs';
import {searchVectorMemory} from '../scripts/vector-memory.mjs';
import {memoryFixture} from './vector-memory-fixture.mjs';

const read = file => readFileSync(file, 'utf8');
const request = (cwd, retrieval='vector', query='checkpoint') => ({cwd, retrieval, query});
async function prepared(t) {
  const f = memoryFixture(t);
  f.entry('resume','Checkpoint','Recall the most recent checkpoint for this task.');
  await refreshVectorMemory({cwd:f.cwd, encoder:sparseEncoder});
  return f;
}

test('pending query or refresh detaches on cancellation, never writes or waits for late inference',async t=>{
  const {cwd, index, file} = await prepared(t);
  const before = read(file);
  for (const purpose of ['query','passage']) {
    const gate = Promise.withResolvers();
    const entered = Promise.withResolvers();
    const controller = new AbortController(), {signal} = controller;
    const encoder = {...sparseEncoder, encode:(_texts,kind)=>{
      entered.resolve(kind);
      return gate.promise;
    }};
    const op = purpose === 'query'
      ? searchVectorMemory(request(cwd,'hybrid'),{encoder,signal})
      : refreshVectorMemory({cwd,encoder,signal,rebuild:true});
    const cause = Error('caller stopped');
    const cancellation = assert.rejects(op, e=>e===cause);
    assert.equal(await entered.promise, purpose);
    controller.abort(cause);
    let timer;
    try {
      await Promise.race([cancellation,new Promise((_,reject)=>{
        timer = setTimeout(()=>reject(Error('Operation blocked on cancelled inference')),1000);
      })]);
    } finally {
      clearTimeout(timer);
      gate.reject(Error('discarded late local model failure'));
      await cancellation;
    }
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(getEventListeners(signal,'abort').length,0);
    assert.equal(read(file),before);
    assert.deepEqual(readdirSync(index),['vectors.local.json']);
  }
});

test('withdrawing a local vector file during query inference disables vector hits',async t=>{
  const {cwd,file} = await prepared(t);
  const encoder = {...sparseEncoder, encode:texts=>{
    unlinkSync(file);
    return sparseEncoder.encode(texts);
  }};
  const output = await searchVectorMemory(request(cwd,'hybrid'),{encoder});
  assert.equal(output.vectorState,'missing');
  assert.deepEqual(output.entries[0].matchedBy,['keyword']);
  assert.equal((await searchVectorMemory(request(cwd),{encoder})).matches,0);
});

test('no inference or similarity before an eligible, authorized and current record exists',async t=>{
  const {cwd} = await prepared(t);
  const calls = [];
  const encoder = {...sparseEncoder, encode:texts=>{
    calls.push('encode');
    return sparseEncoder.encode(texts);
  }, similarity:()=>{calls.push('similarity');return 1;}};
  const result = await searchVectorMemory(request(cwd,'hybrid'),{encoder,allowed:()=>false});
  assert.equal(result.eligible,0);
  assert.equal(result.matches,0);
  const denied = await searchVectorMemory(request(cwd,'hybrid'),{encoder,allowed:async()=>false});
  assert.equal(denied.matches,0);
  writeFileSync(join(cwd,'source.md'),'The original source was superseded.');
  const stale = await searchVectorMemory(request(cwd,'hybrid'),{encoder});
  assert.equal(stale.vectorState,'stale');
  assert.deepEqual(calls,[]);
});

test('authorization is rechecked after a delayed model call, before ranking both lists',async t=>{
  const {cwd} = await prepared(t);
  let authorized = true;
  const encoder = {...sparseEncoder,encode:texts=>{
    authorized = false;
    return sparseEncoder.encode(texts);
  },similarity:()=>assert.fail('Revoked entry reached similarity scoring')};
  const result = await searchVectorMemory(request(cwd,'hybrid'),{encoder,allowed:()=>authorized});
  assert.equal(authorized,false);
  assert.equal(result.eligible,0);
  assert.equal(result.matches,0);
});

test('masked-only input or punctuation cannot become a synthetic keyword or vector match',async t=>{
  const {cwd,entry} = memoryFixture(t);
  entry('one','Checkpoint','Keep the latest checkpoint. password=fixture-a');
  await refreshVectorMemory({cwd,encoder:sparseEncoder});
  const seen = [];
  const encoder = {...sparseEncoder,encode:values=>{
    seen.push(...values);
    return sparseEncoder.encode(values);
  }};
  for (const text of ['password=fixture-b','{"password":"fixture-c"}','[REDACTED]','.']) {
    const output = await searchVectorMemory(request(cwd,'hybrid',text),{encoder,keywordQuery:'password fixture-b'});
    assert.equal(output.matches,0);
  }
  assert.deepEqual(seen,[]);
  const good = await searchVectorMemory(request(cwd,'hybrid','checkpoint password=fixture-b'),{encoder});
  assert.deepEqual(good.entries.map(e=>e.id),['one']);
  assert.deepEqual(seen,['checkpoint']);
});

test('unexpected rows are corrupt even when the checksum was recomputed',async t=>{
  const {cwd,file} = await prepared(t);
  const index = JSON.parse(read(file));
  index.data.rows.push(['0'.repeat(64),index.data.rows[0][1]]);
  index.checksum = projectFiles.digest(JSON.stringify(index.data));
  writeFileSync(file,JSON.stringify(index));
  const opts = {cwd,encoder:sparseEncoder};
  assert.equal((await vectorMemoryStatus(opts)).state,'corrupt');
  assert.equal((await searchVectorMemory(request(cwd),opts)).matches,0);
  const result = await searchVectorMemory(request(cwd,'hybrid'),opts);
  assert.deepEqual(result.entries[0].matchedBy,['keyword']);
  await refreshVectorMemory(opts);
  assert.equal(JSON.parse(read(file)).data.rows.length,1);
});

test('a malformed query batch cannot supply a hit or disclose a model error',async t=>{
  const {cwd} = await prepared(t);
  const encoder = {...sparseEncoder,encode:values=>sparseEncoder.encode([...values,...values])};
  for (const mode of ['hybrid','vector']) {
    const result = await searchVectorMemory(request(cwd,mode),{encoder});
    assert.equal(result.vectorState,'encoder-unavailable');
    assert.equal(result.matches,mode==='hybrid'?1:0);
  }
  const failure = {...sparseEncoder,encode(){throw Error('private fixture path');}};
  const result = await searchVectorMemory(request(cwd,'hybrid'),{encoder:failure});
  assert.doesNotMatch(JSON.stringify(result),/private fixture/);
  await assert.rejects(refreshVectorMemory({cwd,encoder:failure,rebuild:true}),
    {message:'Local memory encoder unavailable'});
});

test('a host withdrawing approval during inference cannot leave a prior eligible result',async t=>{
  const {cwd,entry} = await prepared(t);
  const encoder = {...sparseEncoder,encode:texts=>{
    entry('resume','Checkpoint','A withdrawn checkpoint should not be recalled.',{status:'deprecated'});
    return sparseEncoder.encode(texts);
  }};
  const result = await searchVectorMemory(request(cwd,'hybrid'),{encoder});
  assert.equal(result.vectorState,'stale');
  assert.equal(result.eligible,0);
  assert.equal(result.matches,0);
});

test('sparse and hybrid retrieval distinguish related questions from function-word overlap',async t=>{
  const {cwd,entry,file} = memoryFixture(t);
  const cases = [
    ['messages','消息消费','检查点只覆盖已经消费的消息，未确认的后续消息要按序号重放。','消息消费与重放'],
    ['memory','知识过期','来源指纹变化后只允许重新审核过的知识参与检索。','来源指纹变化'],
    ['artifact','工件基线','应用补丁前检查冻结的文件版本和工件快照，避免覆盖并发改动。','冻结补丁和工件基线'],
    ['prompt','Window budget','Reserve space for the model output. Keep mandatory acceptance evidence.','reserve budget for output'],
    ['retry','Retry on failure','Check the receipt and request identifier to avoid duplicate execution.','retry duplicate execution'],
    ['language','LSP report','Report one-based locations and preserve unsupported language diagnostics.','language diagnostics'],
  ];
  for (const [id,title,body] of cases) entry(id,title,body);
  const unrelated = ['橙子什么时候成熟','数据库端口号是多少','How to bake bread',
    'Where is the nearest grocery store','offline license renewal'];
  const options = {encoder:sparseEncoder};
  await refreshVectorMemory({cwd,...options});
  for (const retrieval of ['vector','hybrid']) {
    for (const [expected,,,query] of cases) {
      const result = await searchVectorMemory(request(cwd,retrieval,query),options);
      assert.equal(result.entries[0]?.id,expected,query);
    }
    for (const query of unrelated) {
      assert.equal((await searchVectorMemory(request(cwd,retrieval,query),options)).matches,0,query);
    }
  }
  unlinkSync(file);
  const missing = await searchVectorMemory(request(cwd,'hybrid',unrelated[2]),options);
  assert.equal(missing.vectorState,'missing');
  assert.equal(missing.matches,0);
  entry('sql','Database syntax','Filter matching rows with WHERE.');
  const literal = await searchVectorMemory(request(cwd,'hybrid','WHERE'),options);
  assert.deepEqual(literal.entries.map(e=>e.id),['sql']);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, linkSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {memoryFixture} from './vector-memory-fixture.mjs';
import {projectFiles} from '../scripts/project-memory.mjs';
import {sparseEncoder as encoder, memoryEncoder, validVector} from '../scripts/memory-embeddings.mjs';
import {refreshVectorMemory as refresh,vectorMemoryStatus} from '../scripts/vector-memory-index.mjs';
import {searchVectorMemory as search} from '../scripts/vector-memory.mjs';

const read = file => readFileSync(file,'utf8');
const options = {encoder};
const query = (cwd,text,retrieval='vector') => ({cwd,query:text,retrieval});
const cli = fileURLToPath(new URL('../scripts/vector-memory.mjs',import.meta.url));
const run = (...args) => JSON.parse(execFileSync(process.execPath,[cli,...args],{
  env:{...process.env,YHWH_MEMORY_E5_MODEL:''},encoding:'utf8',windowsHide:true,
}));

test('CLI hybrid fallback preserves literal, versioned, code and Chinese terms',t=>{
  const {entry,cwd,index} = memoryFixture(t);
  entry('sql','SQL syntax','WHERE clauses filter the output.');
  entry('flags','Tooling','Use the --from=v2.5 flag to compare runs.');
  entry('method','API','Inspect context.toJSON() before sending.');
  entry('chinese','交接窗口','仅允许使用已确认消息。');
  for (const [query,id] of [['WHERE','sql'],['how to --from=v2.5','flags'],
    ['what is context.toJSON()','method'],['已确认消息 交接','chinese'],['where is the',null]]) {
    const result = run('search',cwd,query,'hybrid');
    assert.equal(result.vectorState,'missing');
    assert.deepEqual(result.entries.map(e=>e.id),id ? [id] : [],query);
  }
  assert.equal(existsSync(index),false);
});

test('explicit publication survives separate CLI processes and never stores raw text or queries',t=>{
  const {entry,cwd,index,file} = memoryFixture(t);
  entry('handoff','中断任务的上下文交接','Use the verified checkpoint to resume interrupted work.');
  entry('draft','draft content','do not include draft knowledge',{status:'draft'});
  entry('obsolete','old knowledge','do not include deprecated knowledge',{status:'deprecated'});
  assert.equal(run('status',cwd).state,'missing');
  assert.equal(existsSync(index),false);
  assert.equal(run('refresh',cwd).entries,1);
  const before=read(file), modified=statSync(file).mtimeMs;
  assert.doesNotMatch(before,/任务|interrupted|checkpoint|source\.md|handoff|draft|obsolete/);
  if (process.platform!=='win32') assert.equal(statSync(file).mode & 0o077,0);
  const found=run('search',cwd,'上下文交接','vector');
  assert.equal(found.matches,1);
  assert.equal(found.entries[0].id,'handoff');
  assert.equal(found.entries[0].freshness,'fresh');
  assert.equal(found.entries[0].body,undefined);
  assert.equal(run('status',cwd).state,'ready');
  assert.equal(run('search',cwd,'萨克斯风演奏曲目','vector').matches,0);
  assert.equal(read(file),before);
  assert.equal(statSync(file).mtimeMs,modified);
  assert.deepEqual(readdirSync(index),['vectors.local.json']);
});

test('incremental refresh reuses unchanged vectors and evicts removed or withdrawn memory',async t=>{
  const {entry,cwd,dir,file}=memoryFixture(t);
  entry('a','SQLite database','SQLite database backup checkpoint');
  entry('b','Packet','Packet delivery acknowledgment');
  const opts={cwd,encoder};
  const first=await refresh(opts);
  assert.equal(first.encoded,2);
  const same=await refresh(opts);
  assert.equal(same.written,false);
  assert.equal(same.reused,2);
  entry('a','SQLite database','New schema rollback policy');
  assert.equal((await vectorMemoryStatus(opts)).state,'stale');
  assert.equal((await search(query(cwd,'SQLite'),options)).matches,0);
  const changed=await refresh(opts);
  assert.equal(changed.encoded,1);
  assert.equal(changed.reused,1);
  assert.equal((await refresh({...opts,rebuild:true})).encoded,2);
  entry('a','SQLite database','New schema rollback policy',{status:'deprecated'});
  unlinkSync(join(dir,'b.md'));
  assert.equal((await search(query(cwd,'SQLite','hybrid'),options)).matches,0);
  assert.equal((await refresh(opts)).entries,0);
  assert.deepEqual(JSON.parse(read(file)).data.rows,[]);
});

test('sparse vector search can recover a misspelling without any keyword hit',async t=>{
  const {cwd,entry}=memoryFixture(t);
  entry('storage','Compression dictionary','Compress repeated evidence');
  await refresh({cwd,encoder});
  const result=await search(query(cwd,'compresion','hybrid'),options);
  assert.equal(result.matches,1);
  assert.deepEqual(result.entries[0].matchedBy,['vector']);
});

test('only current, fresh, allowed records can appear, even with a stale or missing index',async t=>{
  const {entry,cwd,index}=memoryFixture(t);
  entry('a','storage','storage compression index');
  entry('b','storage','storage storage retrieval',{paths:['source.md','other.md']});
  const missing=await search(query(cwd,'storage','hybrid'),options);
  assert.equal(missing.vectorState,'missing');
  assert.equal(missing.matches,2);
  assert.equal(existsSync(index),false);
  await refresh({cwd,encoder});
  const result=await search({...query(cwd,'storage','hybrid'),limit:1},{encoder,allowed:e=>e.sources.length===1});
  assert.equal(result.eligible,1);
  assert.deepEqual(result.entries.map(e=>e.id),['a']);
  assert.deepEqual(result.entries[0].matchedBy,['vector','keyword']);
  writeFileSync(join(cwd,'other.md'),'changed\n');
  const stale=await search(query(cwd,'storage','hybrid'),options);
  assert.equal(stale.vectorState,'stale');
  assert.deepEqual(stale.entries.map(e=>e.id),['a']);
  assert.deepEqual(stale.entries[0].matchedBy,['keyword']);
  unlinkSync(join(cwd,'source.md'));
  assert.equal((await search(query(cwd,'storage','hybrid'),options)).matches,0);
});

test('redaction happens before local encoding, multi-passage search returns the relevant excerpt once',async t=>{
  const {entry,cwd}=memoryFixture(t);
  entry('long','handbook','filler '.repeat(150)+'rebuild checkpoints after rollback. password=fixture-opaque');
  const seen=[];
  const recording={...encoder,encode:async(texts,...args)=>{seen.push(...texts);return encoder.encode(texts,...args);}};
  const result=await refresh({cwd,encoder:recording});
  assert.ok(result.passages>2);
  const hits=await search(query(cwd,'checkpoints rollback'),{encoder:recording});
  assert.equal(hits.matches,1);
  assert.match(hits.entries[0].excerpt,/rebuild checkpoints/);
  assert.match(hits.entries[0].excerpt,/REDACTED/);
  assert.doesNotMatch(JSON.stringify([seen,hits]),/fixture-opaque/);
});

test('different workspaces, different encoders, corrupt bytes and non-finite vectors cannot supply matches',async t=>{
  const a=memoryFixture(t), b=memoryFixture(t);
  for (const f of [a,b]) f.entry('a','Storage','Storage vector search');
  await refresh({cwd:a.cwd,encoder});
  const text=read(a.file);
  mkdirSync(b.index);
  writeFileSync(b.file,text);
  assert.equal((await search(query(b.cwd,'Storage'),options)).vectorState,'workspace-mismatch');
  const other=await search(query(a.cwd,'Storage'),{encoder:{...encoder,id:'other'}});
  assert.equal(other.vectorState,'encoder-mismatch');
  const altered=JSON.parse(text);
  const buffer=Buffer.from(altered.data.rows[0][1],'base64');
  buffer.writeFloatLE(Number.NaN,4);
  altered.data.rows[0][1]=buffer.toString('base64');
  altered.checksum=projectFiles.digest(JSON.stringify(altered.data));
  for (const value of ['broken',text.replace('rows','drop'),JSON.stringify(altered)]) {
    writeFileSync(a.file,value);
    const result=await search(query(a.cwd,'Storage'),options);
    assert.equal(result.vectorState,'corrupt');
    assert.equal(result.matches,0);
    assert.equal((await search(query(a.cwd,'Storage','hybrid'),options)).matches,1);
    assert.equal(read(a.file),value);
  }
  await refresh({cwd:a.cwd,encoder});
  assert.equal(read(a.file),text);
});

test('publication rechecks revisions, source fingerprints, concurrent writes and cancellations',async t=>{
  const f=memoryFixture(t);
  f.entry('a','A','Some body');
  await refresh({cwd:f.cwd,encoder});
  const before=read(f.file);
  const rebuild=async mutate=>{
    const abort=new AbortController();
    const custom={...encoder,encode:async texts=>{mutate(abort);return encoder.encode(texts);}};
    return refresh({cwd:f.cwd,encoder:custom,rebuild:true,signal:abort.signal});
  };
  await assert.rejects(rebuild(abort=>abort.abort()),{name:'AbortError'});
  await assert.rejects(rebuild(()=>f.entry('b','B','New record')),/changed/);
  await assert.rejects(rebuild(()=>writeFileSync(join(f.cwd,'source.md'),'change')),/changed/);
  writeFileSync(join(f.cwd,'source.md'),f.sources['source.md']);
  assert.equal(read(f.file),before);
  await assert.rejects(rebuild(()=>writeFileSync(f.file,'concurrent')),/changed/);
  assert.equal(read(f.file),'concurrent');
  assert.deepEqual(readdirSync(f.index),['vectors.local.json']);
});

test('prior file survives invalid embedding output, lock contention and hardlinks', async t=>{
  const f=memoryFixture(t);
  f.entry('a','A','Stored body');
  await refresh({cwd:f.cwd,encoder});
  const before=read(f.file), lock=join(f.index,'refresh.lock');
  for (const result of [[],[[[3,NaN]]],[[[3,0.4]]]]) {
    await assert.rejects(refresh({cwd:f.cwd,encoder:{...encoder,encode:async()=>result},rebuild:true}),/Invalid/);
  }
  writeFileSync(lock,'owned elsewhere');
  await assert.rejects(refresh({cwd:f.cwd,encoder}),/locked/);
  assert.equal(read(lock),'owned elsewhere');
  unlinkSync(lock);
  linkSync(f.file,join(f.cwd,'linked'));
  await assert.rejects(refresh({cwd:f.cwd,encoder}),/hardlinked/);
  assert.equal((await search(query(f.cwd,'Stored'),options)).vectorState,'unavailable');
  assert.equal(read(f.file),before);
});

test('reject an oversized dense index before loading a model or acquiring a lock',async t=>{
  const {cwd,index,entry}=memoryFixture(t);
  const body='sample '.repeat(2100);
  for (let i=0;i<80;i++) entry('doc'+i,'Large document',body);
  const dense={id:'oversize',format:'dense',dimensions:384,encode:()=>assert.fail('Unexpected inference')};
  await assert.rejects(refresh({cwd,encoder:dense}),/8 MiB/);
  assert.equal(existsSync(index),false);
});

test('encoder failures fall back only in hybrid mode and cancelled inference does not inject',async t=>{
  const {cwd,entry}=memoryFixture(t);
  entry('a','Storage','Storage vector search');
  await refresh({cwd,encoder});
  const failed={...encoder,encode:async()=>{throw Error('No local model');}};
  for (const mode of ['vector','hybrid']) {
    const result=await search(query(cwd,'Storage',mode),{encoder:failed});
    assert.equal(result.vectorState,'encoder-unavailable');
    assert.equal(result.matches,mode==='hybrid'?1:0);
  }
  const canceled=new AbortController();
  const cancel={...encoder,encode:async texts=>{canceled.abort();return encoder.encode(texts);}};
  await assert.rejects(search(query(cwd,'Storage'),{encoder:cancel,signal:canceled.signal}),{name:'AbortError'});
  const mutate={...encoder,encode:async texts=>{writeFileSync(join(cwd,'source.md'),'edited');return encoder.encode(texts);}};
  assert.equal((await search(query(cwd,'Storage','hybrid'),{encoder:mutate})).matches,0);
});

test('strict input and vector validation, no network fallback for an unavailable local E5 path',async t=>{
  const {cwd}=memoryFixture(t);
  for (const input of [{query:''},{query:'a'.repeat(201)},{retrieval:'other'},{action:'refresh'},
    {includeInactive:true},{limit:51},{model:'untrusted'},{encoder:{}}]) {
    await assert.rejects(search({...query(cwd,'test'),...input},options),/active knowledge/);
  }
  assert.equal(validVector([[1,1],[1,1]],encoder),false);
  assert.equal(validVector([1,0],{format:'dense',dimensions:384}),false);
  await assert.rejects(memoryEncoder('relative').encode(['text'],'query'),/absolute/);
  await assert.rejects(memoryEncoder(join(cwd,'missing')).encode(['text'],'query'),{code:'ENOENT'});
});

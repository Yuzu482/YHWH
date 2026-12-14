// Separate from prompt timing. All records, repositories and indexes are
// temporary fixtures. Dense inference requires an explicitly supplied model.
import assert from 'node:assert/strict';
import {cpus,release} from 'node:os';
import {performance} from 'node:perf_hooks';
import {projectFiles} from '../scripts/project-memory.mjs';
import {memoryEncoder,encodeMemoryBatch,sparseEncoder} from '../scripts/memory-embeddings.mjs';
import {refreshVectorMemory} from '../scripts/vector-memory-index.mjs';
import {searchVectorMemory} from '../scripts/vector-memory.mjs';
import {memoryFixture} from './vector-memory-fixture.mjs';

const dense = process.argv[2]==='--e5';
if (process.argv.length!==(dense ? 3 : 2)) throw Error('Usage: node tests/handoff-memory-performance.mjs [--e5]');
if (dense && !process.env.YHWH_MEMORY_E5_MODEL) throw Error('Set YHWH_MEMORY_E5_MODEL to the existing local E5 model');
const encoder = dense ? memoryEncoder() : sparseEncoder;
const round = ms=>Number(ms.toFixed(3));
const time = async operation=>{
  const start = performance.now();
  const value = await operation();
  return {value,ms:round(performance.now()-start)};
};
async function sample(operation,verify) {
  const warmup = 3, n = 30, samples = [];
  for (let i=-warmup;i<n;i++) {
    const {ms,value} = await time(operation);
    verify(value);
    if (i>=0) samples.push(ms);
  }
  samples.sort((a,b)=>a-b);
  return {warmup,n,p50Ms:samples[Math.ceil(n*0.5)-1],p95Ms:samples[Math.ceil(n*0.95)-1]};
}
const cleanup = [];
try {
  const {cwd,entry} = memoryFixture({after:fn=>cleanup.push(fn)});
  const paths = ['source.md','other.md'];
  const record = (i,note='')=>entry('item-'+i,'Handoff notes '+i,
    'Restore the authorized checkpoint and preserve the pending messages. Revision '+i+'. '+note,
    {paths:[paths[i%2]]});
  for (let i=0;i<12;i++) record(i);
  const ctx = await projectFiles.context(cwd);
  const fingerprints = await sample(()=>projectFiles.fingerprints({...ctx,readBytes:0},paths),
    value=>assert.ok(paths.every(path=>value.get(path)?.state==='available')));
  const query = 'Restore a checkpoint and preserve pending messages';
  const encode = ()=>encodeMemoryBatch(encoder,[query],'query');
  const first = await time(encode);
  assert.equal(first.value.length,1);
  if (dense) assert.equal(memoryEncoder(),encoder);
  const warm = await sample(encode,value=>assert.equal(value.length,1));
  const refresh = async(expectedEncoded,expectedReused)=>{
    const {value,ms} = await time(()=>refreshVectorMemory({cwd,encoder}));
    const {entries,passages,encoded,reused,written} = value;
    assert.deepEqual([entries,passages,encoded,reused,written],[12,12,expectedEncoded,expectedReused,expectedEncoded>0]);
    return {ms,entries,passages,encoded,reused,written};
  };
  const initial = await refresh(12,0);
  const unchanged = await refresh(0,12);
  record(3,'One reviewed fixture was updated.');
  const edited = await refresh(1,11);
  const lookup = await sample(()=>searchVectorMemory({cwd,query,retrieval:'vector',limit:1},{encoder}),value=>{
    assert.equal(value.vectorState,'ready');
    assert.equal(value.eligible,12);
    assert.equal(value.entries.length,1);
  });
  console.log(JSON.stringify({
    version:1,environment:{platform:process.platform,arch:process.arch,release:release(),cpu:cpus()[0]?.model,node:process.version},
    provider:{requests:0,latencyMs:null},encoder:encoder.id,
    twoSourceFingerprints:fingerprints,firstQueryEmbeddingMs:first.ms,warmQueryEmbedding:warm,
    refresh:{initial,unchanged,edited},warmVectorLookupIncludingSourceChecks:lookup,
    notes:['First use in a fresh process includes loading local E5 assets when enabled. OS file caches are not flushed.',
      'Lookup includes index reads, source checks, query embedding and ranking. Do not add component times to it.',
      'Refresh times are single observations. No provider calls, Lean or worker prompt compilation.'],
  },null,2));
} finally {
  for (const fn of cleanup.reverse()) await fn();
}

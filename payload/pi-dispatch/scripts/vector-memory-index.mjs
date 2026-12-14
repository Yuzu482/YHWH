import {randomUUID} from 'node:crypto';
import {open, rename, unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {redactSensitiveText} from '../extensions/audit-log.js';
import {authorizedMemoryEntries, projectFiles as safe} from './project-memory.mjs';
import {readMemorySnapshot, withMemoryIndexLock} from './project-memory-index.mjs';
import {encodeMemoryBatch, memoryEncoder, validVector} from './memory-embeddings.mjs';

const DIR = '.yhwh/memory-index', FILE = DIR + '/vectors.local.json';
const MAX = 8 * 1024 * 1024, BATCH = 8;
const clean = value => redactSensitiveText(value,{compact:false});
const hash = value => safe.digest(JSON.stringify(value));

// Bind every passage to a reviewed revision (including its source fingerprints).
// The text, path and user query never appear as payload fields in the vector file.
function passages(entry) {
  const prefix = Array.from([entry.title,...entry.tags].join(' ')).slice(0,96).join('');
  const chars = Array.from(entry.body), chunks = [];
  for (let start=0; start<chars.length; start+=288) {
    const excerpt = chars.slice(start,start+320).join('');
    const text = prefix + '\n' + excerpt;
    chunks.push({key:hash([entry.id,entry.revision,start,text]),text,excerpt});
    if (start + 320 >= chars.length) break;
  }
  return chunks;
}

export async function vectorSnapshot(ctx, signal, allowed) {
  signal?.throwIfAborted();
  const {entries,inventory} = await readMemorySnapshot({...ctx,readBytes:0,signal});
  signal?.throwIfAborted();
  const active = entries.filter(e=>e.usable);
  const stamp = hash([inventory,entries.map(e=>[e.id,e.usable,e.sources])]);
  const docs = [];
  for (const raw of await authorizedMemoryEntries(active,allowed,signal)) {
    signal?.throwIfAborted();
    const entry = {...raw,title:clean(raw.title),tags:raw.tags.map(clean),body:clean(raw.body),freshness:'fresh'};
    docs.push({entry,chunks:passages(entry)});
  }
  signal?.throwIfAborted();
  return {stamp,docs,complete:docs.length===active.length};
}

function serialize(vector, encoder) {
  if (!validVector(vector,encoder)) throw Error('Invalid local memory embedding');
  const sparse = encoder.format === 'sparse';
  const buffer = Buffer.alloc(vector.length * (sparse ? 8 : 4));
  vector.forEach((item,i)=>{
    if (sparse) {
      buffer.writeUInt32LE(item[0],i*8);
      buffer.writeFloatLE(item[1],i*8+4);
    } else buffer.writeFloatLE(item,i*4);
  });
  return buffer.toString('base64');
}

function deserialize(value,encoder) {
  if (typeof value !== 'string' || value.length > 4096) throw Error('Invalid vector length');
  const bytes = Buffer.from(value,'base64'), sparse = encoder.format === 'sparse';
  const stride = sparse ? 8 : 4;
  if (bytes.toString('base64') !== value || bytes.length % stride) throw Error('Invalid vector bytes');
  const vector = [];
  for (let i=0; i<bytes.length; i+=stride) {
    vector.push(sparse ? [bytes.readUInt32LE(i),bytes.readFloatLE(i+4)] : bytes.readFloatLE(i));
  }
  if (!validVector(vector,encoder)) throw Error('Invalid stored vector');
  return vector;
}

async function disk(ctx) {
  try { return await safe.readText({...ctx,readBytes:0},FILE,MAX); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function decode(ctx, encoder, text) {
  if (text === null) return {state:'missing'};
  try {
    const {data,checksum} = JSON.parse(text);
    if (checksum !== hash(data) || data.version !== 1 || !Array.isArray(data.rows)) return {state:'corrupt'};
    if (data.workspace !== safe.digest(ctx.root)) return {state:'workspace-mismatch'};
    if (data.encoder !== encoder.id || data.dimensions !== encoder.dimensions ||
        data.format !== encoder.format) return {state:'encoder-mismatch'};
    const rows = new Map();
    for (const row of data.rows) {
      if (!Array.isArray(row) || row.length !== 2 || typeof row[0] !== 'string' ||
          !/^[a-f0-9]{64}$/.test(row[0]) || rows.has(row[0])) return {state:'corrupt'};
      rows.set(row[0],deserialize(row[1],encoder));
    }
    return {state:'ready', stamp:data.stamp, rows};
  } catch { return {state:'corrupt'}; }
}

export async function readVectorIndex(ctx, encoder, previous) {
  try {
    const text = await disk(ctx);
    ctx.signal?.throwIfAborted();
    if (text === null) return {state:'missing'};
    const revision = safe.digest(text);
    if (previous?.revision === revision) return previous;
    return {...decode(ctx,encoder,text),revision};
  } catch {
    ctx.signal?.throwIfAborted();
    return {state:'unavailable'};
  }
}

export function vectorIndexState(index, snapshot) {
  if (index.state !== 'ready') return index.state;
  if (index.stamp !== snapshot.stamp) return 'stale';
  // Scoped snapshots intentionally omit other records. A complete snapshot
  // must match the exact row set, including deletion of withdrawn passages.
  if (snapshot.complete && index.rows.size !== snapshot.docs.reduce((n,d)=>n+d.chunks.length,0)) return 'corrupt';
  return snapshot.docs.every(doc=>doc.chunks.every(chunk=>index.rows.has(chunk.key))) ? 'ready' : 'corrupt';
}

export async function vectorMemoryStatus({cwd,signal,encoder=memoryEncoder()}) {
  signal?.throwIfAborted();
  const ctx = await safe.context(cwd,signal);
  const index = await readVectorIndex(ctx,encoder);
  const snapshot = await vectorSnapshot(ctx,signal);
  return {ok:true,state:vectorIndexState(index,snapshot),encoder:encoder.id,dimensions:encoder.dimensions,
    eligible:snapshot.docs.length,stored:index.rows?.size ?? 0};
}

async function publish(ctx, text, previous, stamp, signal) {
  const check = async () => {
    signal?.throwIfAborted();
    if ((await vectorSnapshot(ctx,signal)).stamp !== stamp) throw Error('Memory or sources changed during embedding');
    if (await disk(ctx) !== previous) throw Error('Vector index changed during embedding');
    signal?.throwIfAborted();
  };
  return withMemoryIndexLock(ctx, async () => {
    await check();
    if (text === previous) return false;
    const name = DIR + '/vectors.local.' + randomUUID() + '.tmp';
    await safe.checkedPath(ctx.root,DIR,true);
    const file = join(ctx.root,name);
    const handle = await open(file,'wx',0o600);
    let published = false;
    try {
      try { await handle.writeFile(text,'utf8'); await handle.sync(); }
      finally { await handle.close(); }
      await check();
      await safe.checkedPath(ctx.root,name);
      if (previous !== null) await safe.checkedPath(ctx.root,FILE);
      signal?.throwIfAborted();
      await rename(file,join(ctx.root,FILE));
      published = true;
      return true;
    } finally {
      if (!published) {
        await safe.checkedPath(ctx.root,DIR,true);
        await unlink(file).catch(error=>{if (error.code !== 'ENOENT') throw error;});
      }
    }
  });
}

// Only an explicit host operation publishes. Queries cannot create or refresh files.
export async function refreshVectorMemory({cwd,signal,encoder=memoryEncoder(),rebuild=false}) {
  signal?.throwIfAborted();
  const ctx = await safe.context(cwd,signal);
  const previous = await disk(ctx);
  const old = rebuild ? null : decode(ctx,encoder,previous).rows;
  const {stamp,docs} = await vectorSnapshot(ctx,signal);
  const chunks = docs.flatMap(doc=>doc.chunks);
  // Fail before spending inference time on a dense index that cannot fit.
  if (encoder.format === 'dense' && chunks.length * (64 + 4*Math.ceil(encoder.dimensions*4/3)) > MAX) {
    throw Error('Vector index exceeds 8 MiB');
  }
  const rows = [], missing = [];
  let reused = 0, size = 0;
  function append(key,vector) {
    const row = [key,serialize(vector,encoder)];
    size += Buffer.byteLength(JSON.stringify(row)) + 1;
    if (size > MAX) throw Error('Vector index exceeds 8 MiB');
    rows.push(row);
  }
  for (const {key,text} of chunks) {
    if (old?.has(key)) { append(key,old.get(key)); reused++; }
    else missing.push({key,text});
  }
  for (let i=0; i<missing.length; i+=BATCH) {
    signal?.throwIfAborted();
    const batch = missing.slice(i,i+BATCH);
    const vectors = await encodeMemoryBatch(encoder,batch.map(chunk=>chunk.text),'passage',signal);
    batch.forEach(({key},j)=>append(key,vectors[j]));
  }
  rows.sort((a,b)=>a[0]<b[0] ? -1 : a[0]>b[0] ? 1 : 0);
  const data = {version:1, workspace:safe.digest(ctx.root), stamp, encoder:encoder.id,
    dimensions:encoder.dimensions, format:encoder.format, rows};
  const text = JSON.stringify({data,checksum:hash(data)});
  if (Buffer.byteLength(text) > MAX) throw Error('Vector index exceeds 8 MiB');
  const written = await publish(ctx,text,previous,stamp,signal);
  return {ok:true,written,encoder:encoder.id,entries:docs.length,passages:rows.length,
    reused,encoded:missing.length,bytes:Buffer.byteLength(text)};
}

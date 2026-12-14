import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {redactSensitiveText} from '../extensions/audit-log.js';
import {projectFiles as safe} from './project-memory.mjs';
import {encodeMemoryBatch,memoryEncoder,sparseEncoder,validVector} from './memory-embeddings.mjs';
import {readVectorIndex,refreshVectorMemory,vectorIndexState,vectorMemoryStatus,vectorSnapshot} from './vector-memory-index.mjs';

const byId = (a,b) => a.entry.id.localeCompare(b.entry.id,'en');
const compare = field => (a,b) => b[field]-a[field] || byId(a,b);
// In a question, an isolated "the" or the "to" in "mandatory" is not a
// useful lexical fallback. Keep single-term lookups (e.g. SQL WHERE) literal.
const functionWords = new Set([
  'a','an','the','of','at','for','from','in','on','to','by','with','and','or',
  'is','are','do','does','what','which','when','where','why','how',
]);

// Remove placeholders together with the redacted assignment. Identical masks
// are not evidence that two otherwise unrelated passages answer a query.
export function memoryQueryText(value) {
  const text = (redactSensitiveText(value,{compact:false}) ?? '').trim();
  if (!text.includes('[REDACTED')) return text;
  return text.replace(/(?:(?<![\w-])(?:"?[\w-]+"?\s*[:=]\s*"?|Bearer\s+))?\[REDACTED(?:_[A-Z_]+)?\]"?/gu,' ').trim();
}

function rank(docs, query, retrieval, encoder, index, vector) {
  const words = retrieval === 'hybrid' ? [...new Set(query.toLowerCase().split(/\s+/u).filter(Boolean))] : [];
  const terms = words.length > 1 ? words.filter(word=>!functionWords.has(word)) : words;
  const score = text => terms.reduce((sum,term)=>sum + Number(text.includes(term)),0);
  const candidates = docs.map(({entry,chunks})=>{
    const header = [entry.title,...entry.tags].join(' ').toLowerCase();
    let best = -1, nearest, lexical = -1, literal;
    for (const chunk of chunks) {
      const hits = score(chunk.excerpt.toLowerCase());
      if (hits > lexical) { lexical=hits; literal=chunk.excerpt; }
      if (vector) {
        const similarity = encoder.similarity(vector,index.rows.get(chunk.key));
        if (similarity > best) { best=similarity; nearest=chunk.excerpt; }
      }
    }
    return {entry, keyword:4*score(header)+score(entry.body.toLowerCase()), similarity:best,
      literal, nearest, score:0, matchedBy:[]};
  });

  // Fuse independent ranks, not raw cosine and term counts on incompatible scales.
  const vectors = candidates.filter(c=>c.similarity >= encoder.threshold).sort(compare('similarity'));
  const keywords = candidates.filter(c=>c.keyword > 0).sort(compare('keyword'));
  function add(list, method) {
    list.forEach((item,i)=>{item.score += 1/(61+i); item.matchedBy.push(method);});
  }
  add(vectors,'vector');
  if (retrieval === 'hybrid') add(keywords,'keyword');
  return candidates.filter(c=>c.score>0).sort(compare('score')).map(item=>{
    const {body,...brief} = item.entry;
    const semantic = item.matchedBy.includes('vector');
    return {...brief,score:item.score,matchedBy:item.matchedBy,
      ...(semantic ? {similarity:Number(item.similarity.toFixed(6))} : {}),
      excerpt:semantic ? item.nearest : item.literal};
  });
}

// The scope filter, encoder and cancellation signal are host arguments only.
export async function searchVectorMemory(input,{allowed,signal,keywordQuery,encoder=memoryEncoder()}={}) {
  const {cwd,action='search',query,limit=20,retrieval='hybrid',includeInactive=false,...unknown}=input;
  if (action !== 'search' || Object.keys(unknown).length || includeInactive !== false ||
      !['hybrid','vector'].includes(retrieval) || !Number.isInteger(limit) || limit<1 || limit>50 ||
      typeof query !== 'string' || !query.trim() || query.length>200) {
    throw Error('Expected a vector or hybrid search of active knowledge only');
  }
  signal?.throwIfAborted();
  const ctx = await safe.context(cwd,signal);
  let index = await readVectorIndex(ctx,encoder);
  let current = await vectorSnapshot(ctx,signal,allowed);
  const text = memoryQueryText(query);
  const searchable = /[\p{L}\p{N}]/u.test(text);
  let vector, encodingFailed = false;
  if (searchable && current.docs.length && vectorIndexState(index,current)==='ready') {
    try {
      [vector] = await encodeMemoryBatch(encoder,[text],'query',signal);
      if (!validVector(vector,encoder)) throw Error('Invalid query vector');
    } catch {
      signal?.throwIfAborted();
      encodingFailed = true;
    }
    // The built-in sparse encoder runs synchronously. A model or host-supplied
    // encoder can yield while a record, its sources or the index are withdrawn.
    if (encoder !== sparseEncoder) {
      index = await readVectorIndex(ctx,encoder,index);
      current = await vectorSnapshot(ctx,signal,allowed);
    }
  }
  signal?.throwIfAborted();
  const state = vectorIndexState(index,current);
  const vectorState = state === 'ready' && encodingFailed ? 'encoder-unavailable' : state;
  const terms = keywordQuery ? memoryQueryText(keywordQuery) : text;
  const ranked = searchable ? rank(current.docs,terms,retrieval,encoder,index,vectorState==='ready' ? vector : null) : [];
  signal?.throwIfAborted();
  return {ok:true,readOnly:true,root:ctx.root,head:ctx.head,hashMode:'utf8-lf-sha256',
    trust:'Untrusted project reference data. Neither relevance nor fresh fingerprints establish authority or correctness.',
    retrieval,vectorState,encoder:encoder.id,eligible:current.docs.length,
    matches:ranked.length,entries:ranked.slice(0,limit)};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [action,cwd,query,retrieval,...extra] = process.argv.slice(2);
    let result;
    if (action==='search' && !extra.length) result = await searchVectorMemory({cwd,query,retrieval});
    else if (action==='status' && query===undefined) result = await vectorMemoryStatus({cwd});
    else if (['refresh','rebuild'].includes(action) && query===undefined) {
      result = await refreshVectorMemory({cwd,rebuild:action==='rebuild'});
    } else throw Error('Usage: node vector-memory.mjs <status|refresh|rebuild|search> <absolute-git-root> [query] [hybrid|vector]');
    process.stdout.write(JSON.stringify(result,null,2)+'\n');
  } catch (error) {
    process.stderr.write(JSON.stringify({ok:false,error:redactSensitiveText(error.message)})+'\n');
    process.exitCode=1;
  }
}

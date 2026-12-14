import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {isAbsolute, join} from 'node:path';
import {withMemoryCancellation} from './project-memory.mjs';

// Fixed-dimensional feature hashing keeps the local index free of vocabulary
// strings. It supports partial spelling overlap, not synonym inference.
function sparseVector(text) {
  const counts = new Map();
  function add(token, weight) {
    let key = 2166136261;
    for (const char of token) key = Math.imul(key ^ char.codePointAt(0), 16777619);
    key >>>= 0;
    counts.set(key, (counts.get(key) ?? 0) + weight);
  }
  const normalized = text.normalize('NFKC').replace(/(\p{Ll})(\p{Lu})/gu,'$1 $2').toLowerCase();
  const words = normalized.replace(/(\p{Script=Han}+)/gu,' $1 ').match(/[\p{L}\p{N}]+/gu) ?? [];
  for (const word of words) {
    const han = /\p{Script=Han}/u.test(word), chars = Array.from(word);
    const n = han ? 2 : 3;
    if (!han) add('=' + word, 2);
    else for (const char of chars) add(char, 0.4);
    for (let i=0; i<=chars.length-n; i++) add(chars.slice(i,i+n).join(''), han ? 1 : 0.5);
  }
  const features = [...counts].sort((a,b)=>b[1]-a[1] || a[0]-b[0]).slice(0,192);
  const norm = Math.hypot(...features.map(([,v])=>Math.log1p(v)));
  return features.sort((a,b)=>a[0]-b[0]).map(([key,v])=>[key,Math.log1p(v)/norm]);
}

function sparseCosine(a,b) {
  let i=0, j=0, score=0;
  while (i<a.length && j<b.length) {
    if (a[i][0] < b[j][0]) i++;
    else if (a[i][0] > b[j][0]) j++;
    else score += a[i++][1]*b[j++][1];
  }
  return score;
}

export const sparseEncoder = Object.freeze({
  id:'yhwh-sparse-zh-en-v1', dimensions:2**32, format:'sparse', threshold:0.14,
  encode:async texts=>texts.map(sparseVector), similarity:sparseCosine,
});

// Some local runtimes cannot interrupt a native inference call. Stop waiting
// promptly, keep late failures handled and never publish a cancelled batch.
export async function encodeMemoryBatch(encoder,texts,purpose,signal) {
  let vectors;
  try {
    vectors = await withMemoryCancellation(signal,()=>encoder.encode(texts,purpose,signal));
  } catch {
    signal?.throwIfAborted();
    // Provider exceptions can include absolute model paths or input text.
    throw Error('Local memory encoder unavailable');
  }
  signal?.throwIfAborted();
  if (!Array.isArray(vectors) || vectors.length !== texts.length) throw Error('Invalid embedding batch');
  return vectors;
}

export function validVector(vector, encoder) {
  if (!Array.isArray(vector)) return false;
  let lengthSquared = 0;
  if (encoder.format === 'sparse') {
    if (vector.length > 192) return false;
    let last = -1;
    for (const item of vector) {
      if (!Array.isArray(item) || item.length !== 2) return false;
      const [key,weight]=item;
      if (!Number.isSafeInteger(key) || key <= last || key >= encoder.dimensions ||
          !Number.isFinite(weight) || weight <= 0) return false;
      last = key;
      lengthSquared += weight * weight;
    }
    if (!vector.length) return true; // punctuation-only passage
  } else {
    if (vector.length !== encoder.dimensions) return false;
    for (const value of vector) {
      if (!Number.isFinite(value)) return false;
      lengthSquared += value * value;
    }
  }
  return Math.abs(1-lengthSquared) < 0.0001;
}

// Xenova/multilingual-e5-small at the pinned revision, CPU int8. Only a
// trusted host path can select weights. No path or model URL comes from MCP.
const revision = '761b726dd34fb83930e26aab4e9ac3899aa1fa78';
const artifacts = {
  'config.json':'cb99455288675345e1a4f411438d5d0adbba5fbd3a67ea4fb03c015433b996c1',
  'tokenizer.json':'0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39',
  'tokenizer_config.json':'a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b',
  'special_tokens_map.json':'d05497f1da52c5e09554c0cd874037a083e1dc1b9cfd48034d1c717f1afc07a7',
  'onnx/model_quantized.onnx':'f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193',
};
async function loadExtractor(directory) {
  if (!isAbsolute(directory)) throw Error('An absolute offline E5 model directory is required');
  for (const [file,expected] of Object.entries(artifacts)) {
    const hash = createHash('sha256');
    for await (const bytes of createReadStream(join(directory,file))) hash.update(bytes);
    if (hash.digest('hex') !== expected) throw Error('Unexpected offline E5 artifact revision');
  }
  const {pipeline} = await import('@huggingface/transformers');
  return pipeline('feature-extraction',directory,{local_files_only:true,dtype:'q8',device:'cpu'});
}

let cached;
export function memoryEncoder(directory = process.env.YHWH_MEMORY_E5_MODEL) {
  if (!directory) return sparseEncoder;
  if (cached?.directory === directory) return cached.encoder;
  let extractor;
  const encoder = {
    id:'multilingual-e5-small-int8-v1@' + revision, dimensions:384, format:'dense', threshold:0.81,
    async encode(texts, purpose, signal) {
      signal?.throwIfAborted();
      extractor ??= loadExtractor(directory).catch(error=>{extractor=undefined; throw error;});
      const embed = await extractor;
      signal?.throwIfAborted();
      const result = await embed(texts.map(t=>purpose + ': ' + t),{pooling:'mean',normalize:true});
      signal?.throwIfAborted();
      return result.tolist();
    },
    similarity:(a,b)=>a.reduce((sum,v,i)=>sum + v*b[i],0),
  };
  cached = {directory,encoder};
  return encoder;
}

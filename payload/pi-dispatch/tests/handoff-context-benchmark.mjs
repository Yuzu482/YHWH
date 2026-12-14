// Replay real and synthetic results inside the same v2 task envelope. No dispatch.
import assert from 'node:assert/strict';
import {linked,repeated,recorded} from './handoff-context-fixtures.mjs';
import {prepareRoleWorkerTaskPrompt as prepare} from '../scripts/task-packet-guidance.mjs';

const tokens = process.argv.includes('--tokens')
  ? (await import('js-tiktoken')).getEncoding('o200k_base') : null;
const count = text=>tokens.encode(text,[],[]).length;
const results = [];
for (const [sample,{task,upstreamResults}] of [
  ['historical-result',recorded()], ['short',linked()],
  ['marginal',repeated('Chesed','fixture log'.repeat(6))],
  ['long-padding',repeated('Chesed','ok'+' '.repeat(500))],
  ['divider',repeated('Chesed','OK'+'-'.repeat(400))],
  ['repeated-implementation',repeated()], ['repeated-observation',repeated('Malkuth')],
  ['repeated-English',repeated('Chesed','The user requested an offline-only knowledge index. The host verification is pending. Observed failure in artifact disk test. Keep source hashes and the previous accepted entry untouched.')],
]) {
  const raw=prepare(task,'read',{upstreamResults});
  const shadow=prepare(task,'read',{upstreamResults,handoffMode:'shadow'});
  const {prompt,metrics}=prepare(task,'read',{upstreamResults,handoffMode:'compact'});
  assert.equal(raw.prompt,shadow.prompt);
  assert.ok(metrics.chosenBytes<=metrics.originalBytes);
  results.push({sample,beforeBytes:metrics.originalBytes,afterBytes:metrics.chosenBytes,reason:metrics.reason,
    ...(tokens ? {beforeTokens:count(raw.prompt),afterTokens:count(prompt)} : {})});
}
console.log(JSON.stringify({encoding:tokens?'o200k_base':null,results},null,2));

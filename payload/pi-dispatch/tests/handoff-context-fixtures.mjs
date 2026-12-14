import {readFileSync} from 'node:fs';
import {roleValue} from './contract-fixtures.mjs';
import {resultDigest} from '../extensions/role-contract.js';
import {completedContract, prepareHandoff, collectHandoffResults} from '../extensions/stage-handoff.js';

export function linked(source = 'Chesed', result = roleValue(source)) {
  const scouting = source === 'Malkuth';
  const cwd = '/synthetic', requestId = 'upstream', parentRunId = 'test-handoff';
  const base = {version:2, runGoal:'Inspect the change', runAcceptance:['Preserve the evidence'], phaseIndex:1};
  const prev = {role:source, handoff:{...base, stage:scouting ? 'scouted' : 'implementing',
    inputs:scouting ? [] : [{requestId:'review',role:'Geburah',stage:'pre-review',resultSha256:'a'.repeat(64)}]}};
  const ref = {requestId,role:source,stage:prev.handoff.stage,resultSha256:resultDigest(result)};
  const task = {role:scouting ? 'Chochmah' : 'Netzach', objective:scouting ? 'Plan' : 'Verify',
    readScope:['fixture.js'], acceptance:base.runAcceptance, forbidden:['Do not edit'],
    handoff:{...base, stage:scouting ? 'planned' : 'verifying', inputs:[ref]}};
  const contract = completedContract(prev,{parentRunId,requestId},cwd,result);
  const entry = {state:'completed', contract, handoffResult:result};
  const ledger = {enabled:true,getOutcome(id){if (id !== requestId) throw Error('Unexpected request'); return entry;}};
  const input = {parentRunId, requestId:'inspect', dependsOnRequestIds:[requestId]};
  if (!prepareHandoff(task, input, cwd, ledger)()) throw Error('Fixture unavailable');
  return {task,input,cwd,ledger,entry,upstreamResults:collectHandoffResults(task,ledger)};
}

export function repeated(source = 'Chesed', text = '重复的证据 🧪 "$&"\n'.repeat(80)) {
  const result = roleValue(source);
  result.evidence = [text, 'Another observation', text];
  result.changedFiles = ['fixture.js'];
  result.uncertainty = ['Still waiting for a check'];
  if (source === 'Malkuth') {
    result.deliverable = {observations:[text,'Second fact'], sources:['fixture.js'], limitations:['Source unavailable']};
  } else {
    result.deliverable.changes = [text];
    result.deliverable.checks = [
      {name:'unit', outcome:'passed', evidence:'Seen in fixture'},
      {name:'integration', outcome:'unverified', evidence:text,
        executionLimitation:{executor:'host', reason:'worker-execution-unavailable'}},
      {name:'lint', outcome:'failed', evidence:'lint failed'},
    ];
  }
  return linked(source, result);
}

export function recorded() {
  const url = new URL('./fixtures/od8445-system-changed-20260928-chesed-2.final.json',import.meta.url);
  return linked('Chesed', JSON.parse(readFileSync(url,'utf8')).result.response.structuredResult);
}

// Measure the sanitized v2 ledger projection, before prompt framing. Keep the
// repeated and unique fixtures byte-matched even when the schema changes.
export const projectionLimit = 128*1024;
export function largeHandoff({duplicate,bytes=projectionLimit-512}) {
  const result = roleValue('Chesed');
  result.deliverable.checks.push(
    {name:'pending',outcome:'unverified',evidence:'Run the host check on the current artifact.'},
    {name:'lint',outcome:'failed',evidence:'The fixture lint check failed.'},
  );
  result.uncertainty = ['Host validation is still pending.'];
  const count = 32;
  result.evidence = Array(count).fill('x');
  const placeholder = linked('Chesed',result);
  const overhead = Buffer.byteLength(JSON.stringify(placeholder.upstreamResults))-count;
  const total = bytes-overhead;
  if (!Number.isInteger(total) || total<count*128) throw Error('Invalid fixture size');
  const makeText = (i,length)=>{
    let text = '';
    for (let j=0;text.length<length;j++) {
      const id = String(i*1000+j).padStart(6,'0');
      text += 'Observation '+id+' concerns source revision '+(137921+(i*1000+j)*97)+
        '. Check the selected module and verify its artifact before acceptance. ';
    }
    return text.slice(0,length);
  };
  result.evidence = Array.from({length:count},(_,i)=>
    makeText(duplicate ? 0 : i,Math.floor(total/count)+Number(i<total%count)));
  const fixture = linked('Chesed',result);
  if (Buffer.byteLength(JSON.stringify(fixture.upstreamResults))!==bytes) throw Error('Unexpected ledger projection size');
  return fixture;
}

export function performanceFixtures() {
  return [
    ['historical-result',recorded()],
    ['repeated-implementation',repeated()],
    ['repeated-observation',repeated('Malkuth')],
    ['repeated-121643',largeHandoff({duplicate:true,bytes:121643})],
    ['near-limit-repeated',largeHandoff({duplicate:true})],
    ['near-limit-unique',largeHandoff({duplicate:false})],
  ];
}

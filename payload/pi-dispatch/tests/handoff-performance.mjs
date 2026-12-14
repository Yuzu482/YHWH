// Independent host benchmark. Fixture construction, checks and I/O are untimed.
import assert from 'node:assert/strict';
import {appendFileSync} from 'node:fs';
import {availableParallelism,cpus,release} from 'node:os';
import {performance} from 'node:perf_hooks';
import {prepareRoleWorkerTaskPrompt as prepare} from '../scripts/task-packet-guidance.mjs';
import {unpackHandoff} from '../scripts/handoff-context.mjs';
import {performanceFixtures} from './handoff-context-fixtures.mjs';

const flags = new Set(process.argv.slice(2));
for (const flag of flags) if (!['--budget','--ci','--enforce'].includes(flag)) throw Error('Unknown option '+flag);
const warmup = 30, blocks = 3, perBlock = 120, targetMs = 5;
const modes = ['off','shadow','compact'];
const policy = {unit:'utf8-bytes',window:262144,system:8192,tools:4096,pending:2048,
  authorization:1024,output:16384,overhead:256,optional:4096};
const round = ms=>Number(ms.toFixed(4));
const quantile = (samples,q)=>[...samples].sort((a,b)=>a-b)[Math.ceil(q*samples.length)-1];
function summarize(values) {
  const series = values.flat();
  const p95 = values.map(block=>quantile(block,0.95));
  return {n:series.length,p50Ms:round(quantile(series,0.5)),p95Ms:round(quantile(series,0.95)),
    blockP95Ms:p95.map(round),medianBlockP95Ms:round(quantile(p95,0.5)),
    aboveTarget:p95.filter(ms=>ms>targetMs).length>=2};
}

function measure([sample,{task,upstreamResults}]) {
  const original = prepare(task,'read',{upstreamResults}).prompt;
  const runs = [];
  for (const budget of flags.has('--budget') ? [false,true] : [false]) {
    for (const mode of modes) {
      const options = {upstreamResults,handoffMode:mode,...(budget ? {handoffBudget:policy} : {})};
      const run = ()=>prepare(task,'read',options);
      const {prompt,metrics} = run();
      if (mode!=='compact' || ['historical-result','near-limit-unique'].includes(sample)) {
        assert.equal(prompt,original);
      } else {
        assert.equal(metrics.reason,'compact');
        const line = prompt.split('\n').find(s=>s.startsWith('UPSTREAM_VIEW_JSON='));
        const restored = unpackHandoff(task,JSON.parse(line.slice('UPSTREAM_VIEW_JSON='.length)));
        assert.deepEqual(restored,upstreamResults);
      }
      if (budget) {
        assert.equal(prompt,runs.find(r=>r.mode===mode).expected);
        assert.equal(metrics.budget.chosen,Buffer.byteLength(prompt));
      }
      runs.push({budget,mode,run,expected:prompt,values:Array.from({length:blocks},()=>[])});
    }
  }
  // Rotate order on every iteration. Report every block including GC and
  // scheduling pauses. A single noisy block never fails the timing target.
  for (let i=-warmup;i<blocks*perBlock;i++) {
    for (let j=0;j<runs.length;j++) {
      const row = runs[(i+warmup+j)%runs.length];
      const start = performance.now();
      const result = row.run();
      const elapsed = performance.now()-start;
      assert.equal(result.prompt,row.expected);
      if (i>=0) row.values[Math.floor(i/perBlock)].push(elapsed);
    }
  }
  const measurements = runs.map(({budget,mode,expected,values})=>({
    mode,budget,chosenBytes:Buffer.byteLength(expected),...summarize(values),
  }));
  for (const metric of measurements) {
    if (metric.budget) metric.budgetDeltaP50Ms = round(metric.p50Ms-
      measurements.find(m=>m.mode===metric.mode && !m.budget).p50Ms);
  }
  return {sample,role:task.role,upstreamBytes:Buffer.byteLength(JSON.stringify(upstreamResults)),measurements};
}

const report = {
  version:1,operation:'prepareRoleWorkerTaskPrompt',unit:'ms',
  environment:{platform:process.platform,arch:process.arch,release:release(),cpu:cpus()[0]?.model,
    parallelism:availableParallelism(),node:process.version,v8:process.versions.v8,ci:process.env.CI==='true'},
  parameters:{warmup,blocks,perBlock,targetMs,decision:'At least two block P95 values above target',
    ...(flags.has('--budget') ? {budget:policy} : {})},
  excluded:['fixture setup','source fingerprints','retrieval','embedding','provider calls','Lean','process startup'],
  results:performanceFixtures().map(measure),
};
const rows = report.results.flatMap(({sample,measurements})=>measurements.map(m=>({sample,...m})));
const slow = rows.filter(m=>m.aboveTarget);
report.aboveTarget = slow.map(({sample,mode,budget})=>({sample,mode,budget}));
console.log(JSON.stringify(report,null,2));
if (flags.has('--ci')) {
  const summary = ['## Handoff prompt compilation',
    process.platform+' '+process.arch+' · Node '+process.version+' · '+(blocks*perBlock)+' samples per row after '+warmup+' warmups.',
    'The 5 ms target is advisory. A warning requires two of three block P95s above target.',
    '', '| Sample | Mode | Byte policy | P50 ms | P95 ms | Median block P95 ms |',
    '|---|---|---|---:|---:|---:|',
    ...rows.map(m=>'| '+[m.sample,m.mode,m.budget?'yes':'no',m.p50Ms,m.p95Ms,m.medianBlockP95Ms].join(' | ')+' |'),
    ''].join('\n');
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,summary);
  for (const m of slow) console.error('::warning title=Handoff timing::'+m.sample+' '+m.mode+
    ' budget='+m.budget+' exceeded the advisory target in at least two blocks.');
}
if (slow.length && flags.has('--enforce')) process.exitCode=1;

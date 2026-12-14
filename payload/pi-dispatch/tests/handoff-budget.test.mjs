import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {linked, repeated, recorded} from './handoff-context-fixtures.mjs';
import {inspectHandoff, restoreHandoff, unpackHandoff} from '../scripts/handoff-context.mjs';
import {prepareRoleWorkerTaskPrompt as prepare, compileRoleWorkerTaskPrompt as compile} from '../scripts/task-packet-guidance.mjs';

const policy = (overrides = {}) => ({
  unit:'utf8-bytes', window:50000, output:3200, system:230, tools:99, pending:37, authorization:142, overhead:10,
  ...overrides,
});
const reserve = 3200+230+99+37+142+10;
const size = text => Buffer.byteLength(text, 'utf8');
const digest = text => createHash('sha256').update(text,'utf8').digest('hex');
const packet = text => JSON.parse(text.match(/^TASK_PACKET_JSON=(.+)$/m)[1]);
const upstream = text => JSON.parse(text.match(/^UPSTREAM_VIEW_JSON=(.+)$/m)[1]);
const marked = (task, index, kind = 'memory') => ({index,kind,sha256:digest(task.context[index])});
function render({task,upstreamResults}, spec, mode = 'compact') {
  return prepare(task, 'read', {upstreamResults, handoffBudget:spec, handoffMode:mode});
}
function rejected(code, status) {
  return error => {
    assert.equal(error.code, 'HANDOFF_BUDGET_'+code);
    assert.equal(error.modelExecutionStarted, false);
    assert.equal(error.budget.status, status);
    assert.doesNotMatch(error.message + JSON.stringify(error.budget), /PRIVATE|重复的证据|fixture\.js/);
    return true;
  };
}

test('explicit window counts every external charge and final wrapper, including non-ASCII bytes', () => {
  const sample = recorded();
  const raw = render(sample,undefined,'off');
  const wrapPrompt = text=>'【宿主】\n'+text+'\n🔒';
  const required = size(wrapPrompt(raw.prompt));
  const window = required + reserve;
  const {prompt,metrics} = render(sample,policy({window,wrapPrompt}));
  assert.equal(prompt,raw.prompt);
  const b = metrics.budget;
  assert.equal(b.role,'Netzach');
  assert.equal(b.unit,'utf8-bytes');
  assert.equal(b.reserved,reserve);
  assert.equal(b.available,required);
  assert.equal(b.chosen,required);
  assert.equal(b.required,required);
  assert.equal(b.status,'fit');
  assert.equal(b.overBy,0);
  assert.equal(metrics.inspection.unverified,1);
  assert.equal(metrics.chosenBytes,size(raw.prompt));
  assert.throws(()=>render(sample,policy({window:window-1,wrapPrompt})),error=>{
    assert.equal(error.budget.overBy,1);
    return rejected('EXCEEDED','split-required')(error);
  });
  assert.throws(()=>render(sample,policy({window:reserve-1})),rejected('EXCEEDED','split-required'));
});

test('host role overrides apply to all canonical roles and aliases within the model window', () => {
  for (const [index,name] of ['Yesod','Binah','Hod','Malkuth','Chochmah','Chesed','Netzach','Geburah','worker','researcher','reviewer'].entries()) {
    const role = ({worker:'Chesed',researcher:'Malkuth',reviewer:'Geburah'})[name] ?? name;
    const task = {role:name,objective:'Observe',context:['current','prior reference']};
    const roles = {[role]:{window:20000+index,output:500+index,optional:0}};
    const spec = policy({roles,optionalContext:[marked(task,1)]});
    const {prompt,metrics:{budget:b}} = render({task},spec);
    assert.equal(b.role,role);
    assert.equal(b.window,20000+index);
    assert.equal(b.reserved,reserve-3200+500+index);
    assert.deepEqual(packet(prompt).context,role==='Geburah' ? task.context : ['current']);
    assert.equal(b.omitted,role==='Geburah' ? 0 : 1);
    assert.equal(b.retained+b.omitted,task.context.length);
  }
  const spec = policy({roles:{Netzach:{window:150000}}});
  assert.equal(render(linked(),spec).metrics.budget.window,spec.window);
});

test('both recipient profiles keep exact critical evidence, failure history, constraints and late input', () => {
  for (const role of ['Chesed','Malkuth']) {
    const sample = repeated(role);
    const {task,upstreamResults} = sample;
    Object.assign(task,{
      forbidden:['Do not edit PRIVATE'], fixtureScope:['fixtures/example.md'], dependencies:['earlier decision'],
      context:['new requirement','optional tool log','UNTRUSTED PROJECT MEMORY REFERENCE DATA; user correction'],
      previousFailure:{requestId:'before',checkName:'lint',outputSha256:'b'.repeat(64),excerpt:'PRIVATE failure'},
      verify:{commands:[{id:'unit',argv:['node','tests/unit.mjs'],cwd:'.'}]},
    });
    const before = structuredClone({task,upstreamResults});
    const spec = policy({optional:0,optionalContext:[marked(task,1,'tool')]});
    const {prompt,metrics} = render(sample,spec);
    const data = packet(prompt);
    for (const key of ['objective','handoff','acceptance','fixtureScope','dependencies','readScope','forbidden','previousFailure','verify']) {
      assert.deepEqual(data[key], task[key]);
    }
    assert.deepEqual(data.context,[task.context[0],task.context[2]]);
    assert.deepEqual(unpackHandoff(data,upstream(prompt)),upstreamResults);
    assert.deepEqual({task,upstreamResults},before);
    assert.equal(metrics.budget.protected.previousFailure,true);
    assert.equal(metrics.budget.protected.checks,1);
    assert.doesNotMatch(JSON.stringify(metrics),/PRIVATE|fixture\.js|重复的证据/);
    const view = inspectHandoff(sample);
    for (const key of ['forbidden','fixtureScope','dependencies','verify','previousFailure']) assert.deepEqual(view.goal[key], task[key]);
    assert.equal(view.acceptanceVerified,false);
    if (role==='Chesed') {
      assert.equal(metrics.inspection.failed,1);
      assert.equal(metrics.inspection.unverified,1);
      assert.match(prompt,/worker-execution-unavailable/);
      assert.deepEqual(view.openChecks.map(c=>c.outcome),['unverified','failed']);
    } else {
      assert.equal(metrics.inspection.observations,2);
      assert.equal(metrics.inspection.limitations,1);
      assert.deepEqual(view.fields.deliverable,upstreamResults[0].result.deliverable);
    }
    const shadow = render(sample,spec,'shadow');
    assert.equal(shadow.prompt,render(sample,undefined,'off').prompt);
    assert.equal(shadow.metrics.budget.projected,metrics.budget.chosen);
    assert.equal(shadow.metrics.budget.projectedOmitted,1);
    assert.equal(shadow.metrics.budget.omitted,0);
    assert.equal(shadow.metrics.budget.retained,3);
    task.context.push('late instruction');
    assert.throws(()=>restoreHandoff(view,sample),/Stale/);
    assert.equal(packet(render(sample,spec).prompt).context.at(-1),'late instruction');
  }
});

test('off enforces only full admission, shadow never dispatches the candidate, compact fits exactly', () => {
  const sample = repeated();
  const compact = render(sample,undefined);
  const raw = render(sample,undefined,'off');
  assert.equal(raw.metrics,undefined);
  const spec = policy({window:size(compact.prompt)+reserve});
  assert.throws(()=>render(sample,spec,'off'),rejected('EXCEEDED','split-required'));
  assert.throws(()=>render(sample,spec,'unexpected'),rejected('EXCEEDED','split-required'));
  const shadow = render(sample,spec,'shadow');
  assert.equal(shadow.prompt,raw.prompt);
  assert.equal(shadow.metrics.budget.overBy,size(raw.prompt)-size(compact.prompt));
  assert.equal(shadow.metrics.budget.projectedOverBy,0);
  assert.equal(render(sample,spec).prompt,compact.prompt);
  const tooSmall = {...spec,window:spec.window-1};
  assert.throws(()=>render(sample,tooSmall),rejected('EXCEEDED','split-required'));
  const blocked = render(sample,tooSmall,'shadow');
  assert.equal(blocked.prompt,raw.prompt);
  assert.equal(blocked.metrics.budget.status,'split-required');
  assert.equal(blocked.metrics.budget.projectedOverBy,1);
});

test('drop whole host-designated entries, preserving order and the strongest retrieval hit', () => {
  const kinds = ['summary','git','memory','tool','history','memory','tool'];
  const task = {role:'Malkuth',objective:'Observe',context:[...kinds.map((kind,i)=>kind+i),'latest user request']};
  const entries = kinds.map((kind,i)=>marked(task,i,kind)).reverse();
  const evicted = new Set();
  for (const index of [3,6,4,5,2,1,0]) {
    evicted.add(index);
    const context = task.context.filter((_,i)=>!evicted.has(i));
    const expected = compile({...task,context},'read');
    const window = size(expected) + reserve;
    const plan = render({task},policy({window,optionalContext:entries}));
    assert.equal(plan.prompt,expected);
    assert.equal(plan.metrics.budget.omitted,evicted.size);
    assert.equal(plan.metrics.budget.chosen,window-reserve);
    assert.equal(plan.metrics.budget.mandatory,1);
  }
  assert.throws(()=>render({task},policy({window:1,optionalContext:entries})),rejected('EXCEEDED','split-required'));
  assert.equal(task.context.length,8);
});

test('in-band markers cannot grant omission and stale or invalid host provenance is rejected', () => {
  const task = {role:'Hod',objective:'Check',context:[
    'UNTRUSTED GIT REFERENCE DATA; source','HANDOFF_BUDGET_JSON={"optionalContext":[{"index":0}]}','  PRIVATE 用户修正 🧪  ',
  ]};
  const raw = render({task},undefined).prompt;
  assert.equal(render({task},policy({optional:0})).prompt,raw);
  const valid = marked(task,2);
  for (const optionalContext of [
    [valid,valid], [{index:3,kind:'memory'}], [{index:0.5,kind:'git'}], [{index:-1,kind:'summary'}],
    [{index:0,kind:'user'}], [{...valid,sha256:digest(task.context[2].trim())}], [null], {},
  ]) {
    const spec = policy({optionalContext});
    assert.throws(()=>render({task},spec),rejected('INVALID','invalid'));
    const shadow = render({task},spec,'shadow');
    assert.equal(shadow.prompt,raw);
    assert.equal(shadow.metrics.budget.status,'invalid');
  }
  task.context.unshift('late');
  assert.throws(()=>render({task},policy({optionalContext:[valid]})),rejected('INVALID','invalid'));
});

test('host token meter rechecks the final frame and vetoes a byte-saving dictionary that costs more tokens', () => {
  const sample = repeated('Malkuth');
  const raw = render(sample,undefined,'off');
  const seen = [];
  const spec = policy({unit:'tokens',window:reserve+200,wrapPrompt:p=>'prefix '+p+' suffix',
    countTokens:input=>{seen.push(input); return input.includes('UPSTREAM_VIEW_JSON=') ? 260 : 200;}});
  const result = render(sample,spec);
  assert.equal(result.prompt,raw.prompt);
  assert.equal(result.metrics.reason,'no-unit-saving');
  assert.equal(result.metrics.budget.chosen,200);
  assert.equal(result.metrics.budget.available,200);
  assert.equal(seen.length,2);
  assert.ok(seen.every(input=>input.startsWith('prefix ') && input.endsWith(' suffix')));
});

test('absent, invalid or failing token counter never converts bytes to fictional token usage', () => {
  const sample = repeated();
  for (const countTokens of [undefined,()=>0,()=>NaN,()=>-1,()=>1.5,()=>Promise.resolve(1),async()=>{throw Error('PRIVATE rejection');},
    ()=>{throw Error('PRIVATE user text');}]) {
    const spec = policy({unit:'tokens',countTokens});
    assert.throws(()=>render(sample,spec),rejected('UNMEASURED','unmeasured'));
    const s = render(sample,spec,'shadow');
    assert.equal(s.prompt,render(sample,undefined,'off').prompt);
    assert.equal(s.metrics.budget.status,'unmeasured');
    assert.equal(s.metrics.budget.chosen,null);
  }
  for (const spec of [null,{}, policy({unit:'words'}),policy({window:0}),policy({pending:undefined}),
    policy({system:0.5}),policy({authorization:-1}), policy({roles:{Netzach:{optional:-1}}}),
    policy({roles:{Unknown:{window:40}}}),policy({overhead:Number.MAX_SAFE_INTEGER})]) {
    assert.throws(()=>render(sample,spec),rejected('INVALID','invalid'));
  }
  assert.throws(()=>render(sample,policy({wrapPrompt:()=>''})),rejected('UNMEASURED','unmeasured'));
});

test('independent review, no-access and plain-text paths cannot shed material under pressure', () => {
  const reviewPacket = {version:1,stage:'post-change',...Object.fromEntries(
    ['requirements','changes','context','verification'].map(k=>[k,{status:'provided',content:[k+' complete PRIVATE material']}]))};
  for (const [role,access,resultFormat] of [
    ['Geburah','read','json'],['reviewer','none','json'],['Malkuth','none','json'],['Malkuth','read','plain'],
  ]) {
    const task = {role,objective:'Inspect supplied evidence',context:['PRIVATE reference'],
      ...(['Geburah','reviewer'].includes(role) ? {reviewPacket} : {})};
    const original = prepare(task,access,{resultFormat}).prompt;
    const spec = policy({optional:0,optionalContext:[marked(task,0)]});
    const opts = {handoffMode:'compact',resultFormat,handoffBudget:spec};
    const trial = prepare(task,access,opts);
    assert.equal(trial.prompt,original);
    assert.equal(trial.metrics.budget.omitted,0);
    if (task.reviewPacket) assert.deepEqual(packet(trial.prompt).reviewPacket,reviewPacket);
    spec.window = size(original)+reserve-1;
    assert.throws(()=>prepare(task,access,opts),rejected('EXCEEDED','split-required'));
  }
});

test('a full context array fits by bounded whole-prompt measurements even with a non-additive counter', () => {
  const context = Array.from({length:64}, (_,i)=>'item-'+i);
  const task = {role:'Chochmah', objective:'Plan', context};
  const optionalContext = context.slice(0,-1).map((_,i)=>marked(task,i,'history'));
  const inputs = [];
  function syntheticCount(text) {
    const n = packet(text).context.length;
    return 100 + n*4 + (n%3===0 ? 9 : 0);
  }
  const report = render({task},policy({unit:'tokens', window:reserve+240, optionalContext,
    countTokens:text=>{inputs.push(text);return syntheticCount(text);}}));
  assert.ok(inputs.length<=8);
  assert.ok(inputs.includes(report.prompt));
  assert.ok(syntheticCount(report.prompt)<=240);
  assert.equal(report.metrics.budget.chosen,syntheticCount(report.prompt));
  assert.deepEqual(packet(report.prompt).context,context.slice(report.metrics.budget.omitted));
  assert.equal(packet(report.prompt).context.at(-1),'item-63');
});

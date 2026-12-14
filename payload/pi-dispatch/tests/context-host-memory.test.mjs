import test from 'node:test';
import assert from 'node:assert/strict';
import {getEventListeners} from 'node:events';
import {memoryFixture} from './vector-memory-fixture.mjs';
import {projectMemory,projectFiles} from '../scripts/project-memory.mjs';
import {refreshProjectMemoryIndex} from '../scripts/project-memory-index.mjs';
import {createProjectMemoryContext} from '../scripts/project-memory-context.mjs';
import {searchVectorMemory} from '../scripts/vector-memory.mjs';

const selection = 'TASK_COMPONENTS_JSON={"version":1,"components":["projectMemory"]}';
const makeTask = objective => ({
  role:'Chochmah', objective, readScope:['source.md'], context:['current user constraints', selection],
  acceptance:['Preserve all required information'],
});

test('keyword eligibility precedes the top-50 cutoff on fresh Markdown and on a valid index',async t=>{
  const {cwd,entry}=memoryFixture(t);
  for(let n=0;n<52;n++) entry('outside-'+n, 'Checkpoint', 'Not in task scope.', {paths:['other.md']});
  entry('mixed','Checkpoint','Partially authorized.',{paths:['other.md','source.md']});
  entry('visible','Handoff','The checkpoint binds a run and source revision.');
  entry('draft','Checkpoint','Not approved.',{status:'draft'});
  const input={cwd,action:'search',query:'checkpoint',limit:1};
  const allowed=e=>e.sources.every(s=>s.path==='source.md');
  for(const useIndex of [false,true]) {
    if(useIndex) assert.equal((await refreshProjectMemoryIndex({cwd})).ok,true);
    const r=await projectMemory(input,{allowed});
    assert.equal(r.matches,1);
    assert.deepEqual(r.entries.map(e=>e.id),['visible']);
    assert.equal((await projectMemory(input,{allowed:()=>false})).matches,0);
    const asynchronous=await projectMemory(input,{allowed:async entry=>allowed(entry)});
    assert.deepEqual(asynchronous.entries,r.entries);
    assert.equal((await projectMemory(input,{allowed:async()=>'yes'})).matches,0);
  }
  await assert.rejects(projectMemory({...input,allowed:true}), /request fields/);
  const context=createProjectMemoryContext({roots:[cwd],retrieval:'keyword'});
  t.after(()=>context.close());
  const task=makeTask('Inspect checkpoint');
  const original=structuredClone(task);
  let references;
  const injected=await context.inject({cwd,task,access:'read',onReferences:refs=>{ references=refs; }});
  assert.deepEqual(task,original);
  assert.equal(injected.context.length,2);
  assert.match(injected.context[1],/"id":"visible"/);
  assert.doesNotMatch(injected.context[1],/outside-|Partially authorized|Not approved/);
  assert.deepEqual(references,[{index:1,kind:'memory',sha256:projectFiles.digest(injected.context[1])}]);
});

test('cancelling an asynchronous scope decision detaches both retrieval paths and discards late failures',async t=>{
  const {cwd,entry}=memoryFixture(t);
  entry('visible','Checkpoint','An eligible fixture.');
  entry('other','Checkpoint','An extra eligible fixture.');
  const input={cwd,action:'search',query:'checkpoint'};
  for (const search of [projectMemory,searchVectorMemory]) {
    const controller=new AbortController(),{signal}=controller;
    const ready=Promise.withResolvers(), pending=Promise.withResolvers();
    let calls=0, timer;
    const job=search(input,{signal,allowed:(_entry,currentSignal)=>{
      calls++;
      assert.equal(currentSignal,signal);
      ready.resolve();
      return pending.promise;
    }});
    const reason=new Error('fixture cancelled');
    const cancellation=assert.rejects(job,error=>error===reason);
    try {
      const timeout=new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(new Error('Scope cancellation timed out')),3000);
      });
      await Promise.race([ready.promise,timeout]);
      controller.abort(reason);
      await Promise.race([cancellation,timeout]);
    } finally {
      clearTimeout(timer);
      pending.reject(new Error('late scope failure'));
    }
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(calls,1);
    assert.equal(getEventListeners(signal,'abort').length,0);
  }
});

test('automatic search masks complete sensitive values before splitting the objective', async t=>{
  const {cwd,entry}=memoryFixture(t);
  entry('not-relevant','uniquefixtureword','The phrase should never become a search term.');
  for(const retrieval of ['keyword','hybrid']) {
    const context=createProjectMemoryContext({roots:[cwd],retrieval});
    t.after(()=>context.close());
    for(const objective of ['password=uniquefixtureword','inspect password=uniquefixtureword']) {
      const result=await context.inject({cwd,task:makeTask(objective),access:'read',onReferences:()=>assert.fail('unexpected derived reference')});
      assert.deepEqual(result.context,['current user constraints']);
      assert.equal(result.objective,objective);
    }
  }
});

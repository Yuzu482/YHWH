import test from 'node:test';
import assert from 'node:assert/strict';
import {createTaskMonitor} from '../extensions/task-monitor.js';

const input = {requestId:'verification-during-save',parentRunId:'drain-run',provider:'fixture',
  model:'fixture',access:'read',task:{role:'Chesed',objective:'Verify the latest revision'}};
const turn = ()=>new Promise(resolve=>setImmediate(resolve));
function overlap(t) {
  const writes = [];
  const monitor = createTaskMonitor({
    gatewayInstanceId:'drain',maintenanceIntervalMs:0,
    persistResult(id,value){
      const pending = Promise.withResolvers();
      writes.push({id,value,...pending});
      return pending.promise;
    },
  });
  t.after(()=>{
    monitor.close();
    for (const write of writes) write.resolve(false);
  });
  monitor.retainResult(input,{ok:false,status:'awaiting-host-verification',patch:'candidate'});
  assert.equal(monitor.resolveHostVerification(input.requestId,
    {ok:true,status:'completed',state:'completed',patch:'verified'}),true);
  assert.equal(writes.length,1);
  assert.equal(writes[0].value.state,'awaiting-host-verification');
  return {writes,monitor};
}

test('shutdown waits for the verified revision when the candidate write finishes after drain begins',async t=>{
  const {writes,monitor} = overlap(t);
  let settled = false;
  const draining = monitor.drain().then(result=>{settled=true;return result;});
  await turn();
  writes[0].resolve(true);
  await turn();
  assert.equal(writes.length,2);
  assert.equal(writes[1].value.result.patch,'verified');
  assert.equal(settled,false);
  assert.equal(monitor.resultCache.protectedResults,1);
  assert.equal(monitor.resultCache.pendingWrites,1);
  writes[1].resolve(true);
  assert.deepEqual(await draining,{pendingWrites:0,protectedResults:0,lossRisk:false,timedOut:false});
});

test('a failed replacement stays protected even if the candidate also failed',async t=>{
  const {writes,monitor} = overlap(t);
  const draining = monitor.drain();
  await turn();
  writes[0].reject(Error('candidate I/O failed'));
  await turn();
  assert.equal(writes.length,2);
  writes[1].resolve(false);
  assert.deepEqual(await draining,{pendingWrites:0,protectedResults:1,lossRisk:true,timedOut:false});
  assert.equal(monitor.getResult(input.requestId).result.patch,'verified');
});

test('final close prevents a late write from starting another persistence operation',async t=>{
  const {writes,monitor} = overlap(t);
  const result = await monitor.drain({timeoutMs:0});
  assert.equal(result.lossRisk,true);
  assert.equal(result.timedOut,true);
  monitor.close();
  writes[0].resolve(true);
  await turn();
  assert.equal(writes.length,1);
  assert.equal(monitor.resultCache.protectedResults,1);
});

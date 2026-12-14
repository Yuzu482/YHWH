// Prove the exercised prompt paths can run with no compiler available. All
// instrumentation is private to this throwaway child, before runtime imports.
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../',import.meta.url));
if (process.argv[2]==='--isolated') {
  assert.equal(process.permission.has('child'),false);
  assert.equal(process.permission.has('fs.read',resolve(root,'../../proofs/Handoff.lean')),false);
  const attempts = [];
  const forbid = name=>()=>{
    attempts.push(name);
    throw Error('Unexpected process launch during prompt preparation');
  };
  for (const name of ['exec','execSync','execFile','execFileSync','fork','spawn','spawnSync']) {
    childProcess[name] = forbid(name);
  }
  childProcess.ChildProcess.prototype.spawn = forbid('ChildProcess.spawn');
  syncBuiltinESMExports();
  const {spawn} = await import('node:child_process');
  assert.throws(()=>spawn('instrumentation-control'),/Unexpected process launch/);
  assert.deepEqual(attempts.splice(0),['spawn']);

  const {performanceFixtures} = await import('./handoff-context-fixtures.mjs');
  const {piRuntime,finalizePiInput} = await import('../scripts/worker-runtime/pi/index.mjs');
  const {claudeCliRuntime} = await import('../scripts/worker-runtime/claude-code-cli/index.mjs');
  const {createHandoffStream} = await import('../scripts/host-handoff-session.mjs');
  const budget = {unit:'utf8-bytes',window:260000,system:500,tools:500,pending:0,authorization:0,output:4000};
  const inputs = performanceFixtures();
  let compiled = 0, packed = 0;
  for (const mode of ['off','shadow','compact']) {
    process.env.YHWH_HANDOFF_CONTEXT=mode;
    for (const handoffBudget of [undefined,budget]) {
      for (const [sample,{task,upstreamResults}] of inputs) {
        const prepared = piRuntime.prepare({access:'read',timeoutSeconds:600},task,{
          resultFormat:'json',upstreamResults,structuredResultTool:true,
          childEnvironment:()=>({}),dispatchStarted:performance.now(),handoffBudget,
        });
        const {input,handoffContext} = finalizePiInput(prepared,task,{available:false});
        const isPacked = input.includes('\nUPSTREAM_VIEW_JSON=');
        assert.equal(isPacked,mode==='compact' && !['historical-result','near-limit-unique'].includes(sample));
        assert.ok(input.includes('\nTASK_PACKET_JSON='));
        if (handoffBudget) assert.equal(handoffContext.budget.chosen,Buffer.byteLength(input));
        compiled++;
        if (isPacked) packed++;
      }
      const provided = {status:'provided',content:['Complete fixture']};
      const review = {role:'Geburah',objective:'Review the supplied evidence',acceptance:['Preserve all materials'],
        reviewPacket:{version:1,stage:'post-change',requirements:provided,changes:provided,
          context:provided,verification:provided}};
      const {packet} = claudeCliRuntime.prepare({},review,{resultFormat:'json',handoffBudget});
      assert.ok(packet.includes('Complete fixture'));
      compiled++;
    }
  }
  const digest = 'a'.repeat(64);
  const stream = createHandoffStream({parentRunId:'run',runAnchorSha256:digest,workspaceSha256:digest,
    phaseIndex:1,sender:'Malkuth',recipient:'Chochmah',model:'fixture',sourceSha256:digest});
  stream.append({sequence:1,requestId:'one',text:'unresolved',openItems:['check']});
  const {ticket} = stream.next();
  stream.recordReceipt({...ticket,status:'acknowledged',receiptSha256:digest});
  stream.install(stream.freeze(),{summaryId:'first',summarySha256:digest});
  assert.equal(stream.context().messages[0].text,'unresolved');
  assert.deepEqual(attempts,[]);
  process.stdout.write(JSON.stringify({compiled,packed,attempts}));
} else {
  const {test} = await import('node:test');
  test('real Pi and Claude prompt compilation and checkpoints require no Lean, proof files or child processes',t=>{
    const empty = mkdtempSync(join(tmpdir(),'yhwh-empty-path-'));
    t.after(()=>rmSync(empty,{recursive:true,force:true}));
    const env = {PATH:empty,HOME:empty,TMPDIR:empty,TEMP:empty,TMP:empty,USERPROFILE:empty};
    if (process.platform==='win32') env.SystemRoot=process.env.SystemRoot;
    const [major,minor] = process.versions.node.split('.').map(Number);
    const flag = major===22 && minor<13 ? '--experimental-permission' : '--permission';
    const {status,stdout,stderr,error} = childProcess.spawnSync(process.execPath,[
      flag,'--allow-fs-read='+root,fileURLToPath(import.meta.url),'--isolated',
    ],{cwd:root,env,encoding:'utf8',timeout:30000,windowsHide:true});
    assert.ifError(error);
    assert.equal(status,0,stderr);
    assert.deepEqual(JSON.parse(stdout),{compiled:42,packed:8,attempts:[]});
  });
}

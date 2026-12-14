import {createHash} from 'node:crypto';
import {canonicalRole, projectRoleResult, resultDigest} from './role-contract.js';
import {describeMilestone,validateMilestonePlan} from './milestone-ledger.js';

export const STAGES = {compiled:'Yesod', clarified:'Binah', classified:'Hod', scouted:'Malkuth', planned:'Chochmah', 'pre-review':'Geburah', implementing:'Chesed', verifying:'Netzach', 'post-review':'Geburah'};
const required = {compiled:[], clarified:['compiled'], classified:[], scouted:[], planned:['scouted'], 'pre-review':['planned'], implementing:['pre-review'], verifying:['implementing'], 'post-review':['verifying']};
const allowed = {compiled:[], clarified:['compiled'], classified:['compiled','clarified'], scouted:['compiled','clarified','classified'], planned:['compiled','clarified','classified','scouted'], 'pre-review':['planned','scouted','post-review'], implementing:['planned','pre-review'], verifying:['implementing','planned'], 'post-review':['verifying','implementing','pre-review']};
const fail = message => {throw Object.assign(new Error(message),{code:'HANDOFF_INVALID'});};
const id = value => typeof value==='string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
const sha = value => typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
const exact = (value,keys) => value && typeof value==='object' && !Array.isArray(value) && Object.keys(value).length===keys.length && keys.every(k=>Object.hasOwn(value,k));
export const workspaceDigest = cwd => createHash('sha256').update(cwd).digest('hex');
export function stageFor(task) {
  const role=canonicalRole(task.role);
  return role==='Geburah' ? (task.reviewPacket?.stage==='pre-change'?'pre-review':'post-review') : Object.keys(STAGES).find(stage=>STAGES[stage]===role);
}

export function validateHandoff(value, task) {
  if (value===undefined) return undefined;
  if (!value || typeof value!=='object' || Array.isArray(value) || ![1,2].includes(value.version) || !Object.hasOwn(STAGES,value.stage) || value.stage!==stageFor(task) || !Array.isArray(value.inputs) || value.inputs.length>16) fail('Invalid handoff version, stage, role or inputs');
  if (value.version===1) {
    if (!exact(value,['version','stage','inputs'])) fail('Invalid v1 handoff fields');
  } else {
    if (!exact(value,['version','stage','inputs','runGoal','runAcceptance','phaseIndex']) || typeof value.runGoal!=='string' || !value.runGoal.trim() || value.runGoal.length>20000 || !Array.isArray(value.runAcceptance) || value.runAcceptance.length===0 || value.runAcceptance.length>64 || !value.runAcceptance.every(item=>typeof item==='string' && !!item.trim() && item.length<=4000) || !Number.isSafeInteger(value.phaseIndex) || value.phaseIndex<=0) fail('Invalid v2 handoff fields');
  }
  const seen=new Set();
  for (const input of value.inputs) {
    const v2ScoutContinuation=value.version===2 && value.stage==='scouted' && value.phaseIndex>1;
    const allowedInput=v2ScoutContinuation ? input.stage==='post-review' : allowed[value.stage].includes(input.stage);
    if (!exact(input,['requestId','role','stage','resultSha256']) || !id(input.requestId) || !sha(input.resultSha256) || !Object.hasOwn(STAGES,input.stage) || STAGES[input.stage]!==input.role || !allowedInput || seen.has(input.requestId)) fail('Invalid, duplicate or disallowed handoff input');
    seen.add(input.requestId);
  }
  if (value.version===1) {
    if (required[value.stage].some(stage=>!value.inputs.some(input=>input.stage===stage))) fail(`Stage ${value.stage} requires predecessor ${required[value.stage].join(', ')}`);
    return {version:1,stage:value.stage,inputs:value.inputs.map(input=>({...input}))};
  }
  if (value.stage==='scouted') {
    if (value.phaseIndex===1 ? value.inputs.length!==0 : value.inputs.length!==1 || value.inputs[0].stage!=='post-review') fail('Scouted v2 continuation requires phase 1 root or one post-review predecessor');
  } else if (value.stage==='pre-review' && value.phaseIndex===1 && value.inputs.length===0) {
    if (!task.context?.some(item=>typeof item==='string' && /^KNOWN_SCOPE=\s*\S/u.test(item)) || !task.reviewPacket?.changes?.content?.some(item=>typeof item==='string' && item.trim())) fail('Phase-one pre-review root requires KNOWN_SCOPE= and a supplied plan in reviewPacket changes');
  } else if (value.stage==='pre-review' && value.phaseIndex>1 && value.inputs.some(input=>input.stage==='post-review')) {
    if (value.inputs.length!==1 || value.inputs[0].stage!=='post-review') fail('Pre-review continuation requires exactly one approved prior post-review');
  } else if (value.stage==='post-review' && value.inputs.some(input=>input.stage==='implementing') && value.inputs.some(input=>input.stage==='pre-review')) {
    // Host-verified T2 implementations may proceed directly to independent post-review.
  } else if (required[value.stage].some(stage=>!value.inputs.some(input=>input.stage===stage))) {
    fail(`Stage ${value.stage} requires predecessor ${required[value.stage].join(', ')}`);
  }
  if (value.inputs.length===0 && value.phaseIndex!==1) fail('V2 root handoffs must be phase 1');
  return {version:2,stage:value.stage,inputs:value.inputs.map(input=>({...input})),runGoal:value.runGoal,runAcceptance:[...value.runAcceptance],phaseIndex:value.phaseIndex};
}

export function runAnchor(handoff) {
  if (!handoff || typeof handoff.runGoal !== 'string' || !handoff.runGoal.trim() || !Array.isArray(handoff.runAcceptance) || handoff.runAcceptance.length === 0 || !handoff.runAcceptance.every(item => typeof item === 'string' && !!item.trim())) fail('Invalid run anchor inputs');
  return createHash('sha256').update(JSON.stringify({runGoal:handoff.runGoal,runAcceptance:handoff.runAcceptance})).digest('hex');
}

export function prepareHandoff(task, input, cwd, ledger) {
  const handoff=validateHandoff(task.handoff,task);
  const deps=input.dependsOnRequestIds??[];
  if (!handoff) {
    if (deps.length) fail('Dependencies require an explicit typed handoff');
    return ()=>true;
  }
  if (!id(input.requestId) || !id(input.parentRunId) || !ledger?.enabled) fail('Handoff requires stable requestId, parentRunId and persistent ledger');
  if (new Set(deps).size!==deps.length || deps.length!==handoff.inputs.length || handoff.inputs.some(ref=>!deps.includes(ref.requestId)||ref.requestId===input.requestId)) fail('Handoff inputs must exactly match dependency request IDs');
  return ()=>{
    for (const ref of handoff.inputs) {
      const prior=ledger.getOutcome(ref.requestId);
      if (prior.state==='pending' || prior.state==='awaiting-host-verification') return false;
      const c=prior.contract;
      const priorIsContinuation=ref.stage==='post-review'&&handoff.inputs.length===1;
      const expectedPhase=handoff.version===2 ? handoff.phaseIndex-(['scouted','pre-review'].includes(handoff.stage) && handoff.phaseIndex>1 && priorIsContinuation ? 1 : 0) : undefined;
      if (prior.state!=='completed' || !c || c.version!==2 || c.mode!=='linked' || c.parentRunId!==input.parentRunId || c.workspaceSha256!==workspaceDigest(cwd) || c.role!==ref.role || c.stage!==ref.stage || c.resultSha256!==ref.resultSha256 || (ref.role==='Geburah' && c.reviewDecision!=='approve') || (handoff.version===2 && (c.handoffVersion!==2 || c.runAnchorSha256!==runAnchor(handoff) || c.phaseIndex!==expectedPhase))) fail(`Predecessor contract does not match: ${ref.requestId}`);
    }
    return true;
  };
}

export function completedContract(task,input,cwd,value) {
  const handoff=validateHandoff(task.handoff,task);
  let taskAnchorSha256;
  if (!handoff && typeof task.objective==='string' && task.objective.trim() && Array.isArray(task.acceptance) && task.acceptance.length && task.acceptance.every(item=>typeof item==='string'&&item.trim())) {
    try { taskAnchorSha256=runAnchor({runGoal:task.objective,runAcceptance:task.acceptance}); } catch { /* legacy standalone task metadata may be incomplete */ }
  }
  const knownScope=canonicalRole(task.role)==='Geburah'&&stageFor(task)==='pre-review'?(task.context??[]).find(item=>typeof item==='string'&&/^KNOWN_SCOPE=\s*\S/u.test(item)):undefined;
  const primaryPlan=task.reviewPacket?.changes?.content;
  const knownScopeSha256=knownScope&&Array.isArray(primaryPlan)?createHash('sha256').update(JSON.stringify({knownScope,plan:primaryPlan})).digest('hex'):undefined;
  const milestoneDefinitions=canonicalRole(task.role)==='Geburah'&&stageFor(task)==='pre-review'&&task.milestonePlan
    ? validateMilestonePlan(task.milestonePlan).map(item=>{const d=describeMilestone({...item,workspace:cwd,parentRunId:input.parentRunId});return {id:item.milestone.id,definitionSha256:d.definitionSha256};}) : undefined;
  return {version:2,role:canonicalRole(task.role),stage:stageFor(task),mode:handoff?'linked':'standalone',parentRunId:input.parentRunId??null,
    workspaceSha256:workspaceDigest(cwd),resultSha256:resultDigest(value),...(milestoneDefinitions?{milestoneDefinitions}:{}),...(knownScopeSha256?{knownScopeSha256}:{}),...(handoff?.version===2?{handoffVersion:2,runAnchorSha256:runAnchor(handoff),phaseIndex:handoff.phaseIndex}:taskAnchorSha256?{taskAnchorSha256}:{}),...(canonicalRole(task.role)==='Geburah'?{reviewDecision:value.reviewDecision}:{})};
}

// Only an exact projection from this ledger read can reuse its verification.
// The weak key does not keep evidence alive. Rehash all serialized fields on
// every use. Copies and restored JSON require a fresh result check.
const projectionSeals = new WeakMap();
const projectionHash = json => createHash('sha256').update(json).digest('hex');

export function handoffProjectionState(records) {
  const json = JSON.stringify(records);
  const bytes = Buffer.byteLength(json);
  const seal = projectionSeals.get(records);
  return {bytes, matches:seal === undefined ? null : projectionHash(json) === seal};
}

export function collectHandoffResults(task, ledger) {
  const results=(task.handoff?.inputs??[]).map(ref=>{
    const {contract,handoffResult:value} = ledger.getOutcome(ref.requestId) ?? {};
    if (!value || contract?.resultSha256!==ref.resultSha256) fail(`Predecessor result unavailable or changed: ${ref.requestId}`);
    const {result,resultSha256} = projectRoleResult(value);
    if (resultSha256!==ref.resultSha256) fail(`Predecessor result unavailable or changed: ${ref.requestId}`);
    return {requestId:ref.requestId,contract,result};
  });
  const json = JSON.stringify(results);
  if (Buffer.byteLength(json)>128*1024) fail('Combined upstream results exceed 128 KiB; split the task, do not truncate evidence');
  if (results.length===1 && task.handoff.version===2) projectionSeals.set(results,projectionHash(json));
  return results;
}

export const HANDOFF_POLICY={version:2,supportedVersions:[1,2],requiredPredecessors:required,allowedPredecessors:allowed,rootStages:['compiled','classified','scouted'],standaloneAllowed:true,v2Continuation:{stage:'scouted',phaseIndexRule:'phase 1 is a root; phase N requires exactly one approved post-review predecessor at phase N-1'},preReviewRoots:['primary-plan-at-same-phase','approved-post-review-continuation']};

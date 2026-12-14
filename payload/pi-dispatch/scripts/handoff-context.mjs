import {createHash} from 'node:crypto';
import {isDeepStrictEqual as same} from 'node:util';
import {validateRoleResult, projectRoleResult} from '../extensions/role-contract.js';
import {collectHandoffResults, handoffProjectionState, prepareHandoff, runAnchor, validateHandoff, workspaceDigest} from '../extensions/stage-handoff.js';

const profiles = {
  Chochmah: {source:'Malkuth', purpose:'observations', fields:['observations','sources']},
  Netzach: {source:'Chesed', purpose:'checks', fields:['changes']},
};
const invalid = message => { throw Object.assign(new Error(message), {code:'HANDOFF_CONTEXT_INVALID'}); };
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Only operate on the gateway's sanitized, bounded ledger projection. This is
// a rendering decision and can never authorize a dependency or resolve a check.
function eligible(task, records) {
  const profile = Object.hasOwn(profiles, task.role) && profiles[task.role];
  if (!profile || task.handoff?.version !== 2 || records?.length !== 1) return null;
  const handoff = validateHandoff(task.handoff, task);
  const [ref] = handoff.inputs;
  if (handoff.inputs.length !== 1 || ref.role !== profile.source) return null;
  const [{requestId, contract, result}] = records;
  if (requestId !== ref.requestId || contract?.version !== 2 || contract.mode !== 'linked' ||
      contract.role !== ref.role || contract.stage !== ref.stage || contract.handoffVersion !== 2 ||
      contract.runAnchorSha256 !== runAnchor(handoff) || contract.phaseIndex !== handoff.phaseIndex ||
      contract.resultSha256 !== ref.resultSha256) {
    invalid('Upstream projection does not match the handoff');
  }
  const {bytes,matches} = handoffProjectionState(records);
  if (bytes > 128 * 1024) invalid('Oversized upstream projection');
  if (matches === false) invalid('Upstream projection does not match the handoff');
  if (matches !== true) {
    const projected = projectRoleResult(result);
    if (projected.resultSha256 !== ref.resultSha256 || !same(projected.result,result)) {
      invalid('Upstream projection does not match the handoff');
    }
  }
  const validation = validateRoleResult(result, ref.role);
  if (result.status !== 'completed' || !validation.ok || validation.warnings?.length) return null;
  return profile;
}

// A host-only inspection, never a replacement result for the next worker.
function focus(result, purpose) {
  const dependencies = {
    'deliverable.checks':['changedFiles','evidence'],
    'deliverable.observations':['deliverable.sources','deliverable.limitations','evidence'],
    uncertainty:['nextAction'],
  };
  const keep = new Set(['status','errors','assumptions','uncertainty','changedFiles','deliverable.' + purpose]);
  for (const field of keep) for (const dependency of dependencies[field] ?? []) keep.add(dependency);
  const fields = {deliverable:{}}, omitted = [];
  for (const [name, value] of Object.entries(result)) {
    if (name === 'deliverable') {
      for (const [key, item] of Object.entries(value)) {
        if (keep.has('deliverable.' + key)) fields.deliverable[key] = item;
        else omitted.push('deliverable.' + key);
      }
    } else if (keep.has(name)) fields[name] = value;
    else omitted.push(name);
  }
  return {fields, omitted};
}

function readInspection({task, input, cwd, ledger}) {
  if (!prepareHandoff(task, input, cwd, ledger)()) return {view:{state:'waiting'}};
  const records = collectHandoffResults(task, ledger);
  const profile = eligible(task, records);
  if (!profile) return {view:{state:'full'}};
  const {runGoal, runAcceptance, stage, phaseIndex} = task.handoff;
  const [{requestId, contract, result}] = records;
  const {fields, omitted} = focus(result, profile.purpose);
  const view = structuredClone({
    version:1, state:'inspection', purpose:profile.purpose,
    binding:{requestId:input.requestId, parentRunId:input.parentRunId, upstreamId:requestId,
      workspaceSha256:workspaceDigest(cwd), taskSha256:digest(task), contract},
    goal:{runGoal, runAcceptance, stage, phaseIndex, role:task.role,
      objective:task.objective, acceptance:task.acceptance ?? [],
      readScope:task.readScope ?? [], writeScope:task.writeScope ?? [], fixtureScope:task.fixtureScope ?? [],
      forbidden:task.forbidden ?? [], dependencies:task.dependencies ?? [],
      ...(task.verify ? {verify:task.verify} : {}),
      ...(task.previousFailure ? {previousFailure:task.previousFailure} : {})},
    // A producer's report, including a reported pass, never closes host acceptance.
    acceptanceVerified:false, openChecks:(fields.deliverable.checks ?? []).filter(c => c.outcome !== 'passed'),
    fields, omitted,
  });
  return {view,records};
}

export function inspectHandoff(options) {
  return readInspection(options).view;
}

export function restoreHandoff(inspection, options) {
  const {view:current, records} = readInspection(options);
  if (current.state !== 'inspection' || !same(current, inspection)) invalid('Stale or modified handoff inspection');
  return records;
}

// Match only schema-defined text slots. The same visitor drives collection,
// rewriting and expansion so check names and outcomes never become references.
function visitSlots(record, profile, visit) {
  const {result} = record;
  const list = items => {
    for (let i=0; i<items.length; i++) visit(items,i);
  };
  list(result.evidence);
  for (const field of profile.fields) list(result.deliverable[field]);
  if (profile.purpose === 'checks') {
    for (const check of result.deliverable.checks) visit(check,'evidence');
  }
}

function pack(records, profile) {
  // Count exact duplicates before running the padding filter. The sets live
  // for this rendering only. They never retain evidence across requests.
  const seen = new Set(), repeated = new Set();
  visitSlots(records[0],profile,(owner,key)=>{
    const text = owner[key];
    if (seen.has(text)) repeated.add(text);
    else seen.add(text);
  });
  if (!repeated.size) return null;
  const indices = new Map(), strings = [];
  for (const text of repeated) {
    const length = Buffer.byteLength(text);
    if (length < 64) continue;
    const content = text.trim().replace(/\s+/gu,' ').replace(/(.)\1{4,}/gu,'$1');
    if (Buffer.byteLength(content) >= Math.max(64,length * 0.6)) indices.set(text,null);
  }
  if (!indices.size) return null;
  const record = structuredClone(records[0]);
  visitSlots(record,profile,(owner,key)=>{
    const text = owner[key];
    if (!indices.has(text)) return;
    if (indices.get(text)===null) {
      indices.set(text,strings.length);
      strings.push(text);
    }
    owner[key] = {ref:indices.get(text)};
  });
  const packed = {version:1, strings, record};
  // Equality against the already validated record binds every field. Expand
  // the real JSON representation once. External callers still revalidate the
  // full contract, role, task and result digest through unpackHandoff.
  const restored = expand(profile,JSON.parse(JSON.stringify(packed)));
  if (!same(restored,records[0])) invalid('Handoff round trip failed');
  return packed;
}

export function prepareHandoffView(task, records) {
  const profile = eligible(task, records);
  if (!profile) return {packed:null};
  const {fields} = focus(records[0].result,profile.purpose);
  const checks = fields.deliverable.checks ?? [];
  // Only counts cross the telemetry boundary, including in shadow mode.
  const inspection = {
    purpose:profile.purpose, acceptanceItems:task.handoff.runAcceptance.length,
    uncertainties:fields.uncertainty.length, evidenceItems:fields.evidence.length,
    unverified:checks.filter(c=>c.outcome==='unverified').length,
    failed:checks.filter(c=>c.outcome==='failed').length,
    observations:fields.deliverable.observations?.length ?? 0,
    limitations:fields.deliverable.limitations?.length ?? 0,
  };
  return {packed:pack(records,profile),inspection};
}

export function packHandoff(task, records) {
  return prepareHandoffView(task,records).packed;
}

function expand(profile, packed) {
  if (!profile || packed?.version !== 1 || !Array.isArray(packed.strings) ||
      !packed.strings.every(t => typeof t === 'string') || !packed.record) invalid('Invalid dictionary');
  let remaining = 128 * 1024;
  visitSlots(packed.record,profile,(owner,key)=>{
    const item = owner[key];
    if (typeof item === 'string') return;
    if (!item || Object.keys(item).length !== 1 || !Number.isSafeInteger(item.ref) ||
        item.ref < 0 || item.ref >= packed.strings.length) invalid('Invalid dictionary reference');
    const text = packed.strings[item.ref];
    remaining -= Buffer.byteLength(text);
    if (remaining < 0) invalid('Expanded projection exceeds the handoff limit');
    owner[key] = text;
  });
  return packed.record;
}

export function unpackHandoff(task, packed) {
  const profile = Object.hasOwn(profiles, task.role) && profiles[task.role];
  const record = expand(profile,structuredClone(packed));
  if (!eligible(task,[record])) invalid('Unsupported handoff');
  return [record];
}

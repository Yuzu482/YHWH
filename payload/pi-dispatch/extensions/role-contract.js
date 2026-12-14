import {createHash} from 'node:crypto';
import {sanitizeResult} from './result-export.js';

export const CONTRACT_VERSION = 2;
const aliases = {worker:'Chesed', researcher:'Malkuth', reviewer:'Geburah'};
export const canonicalRole = role => Object.hasOwn(aliases, role) ? aliases[role] : role;
const text = {type:'string', maxLength:262144};
const nonempty = {...text, minLength:1};
const strings = {type:'array', items:nonempty, maxItems:256};
const enumeration = values => ({type:'string', enum:values});
const object = (properties, required=Object.keys(properties)) => ({type:'object', properties, required, additionalProperties:false});
const array = items => ({type:'array', items, maxItems:256});
const hostEvidence = object({requestId:{type:'string', pattern:/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/}, artifactSha256:{type:'string', pattern:/^[a-f0-9]{64}$/}, recordSha256:{type:'string', pattern:/^[a-f0-9]{64}$/}, checkName:{type:'string', minLength:1, maxLength:128}});
const executionLimitation = {};
const chesedCheck = object({name:{...nonempty,maxLength:128}, outcome:enumeration(['passed','failed','unverified']), evidence:text, hostEvidence, executionLimitation}, ['name','outcome','evidence']);
const check = object({name:nonempty, outcome:enumeration(['passed','failed','unverified']), evidence:text, hostEvidence}, ['name','outcome','evidence']);
const ROLES = ['Yesod','Binah','Hod','Malkuth','Chochmah','Chesed','Netzach','Geburah'];
const deliverables = {
  Yesod:object({goal:nonempty, scope:strings, constraints:strings, exclusions:strings, acceptance:strings}),
  Binah:object({clarificationNeeded:{type:'boolean'}, questions:strings, resolution:text}),
  Hod:object({complexity:enumeration(['low','medium','high']), risk:enumeration(['low','medium','high']), rationale:nonempty, dependencies:strings}),
  Malkuth:object({observations:strings, sources:strings, limitations:strings}),
  Chochmah:object({steps:array(object({id:nonempty, role:enumeration(ROLES), objective:nonempty, readScope:strings, writeScope:strings, dependsOn:strings, acceptance:strings})), verification:strings}),
  Chesed:object({summary:nonempty, changes:strings, checks:{...array(chesedCheck),maxItems:32}}),
  Netzach:object({verdict:enumeration(['passed','failed','unverified']), checks:array(check)}),
  Geburah:object({findings:array(object({severity:enumeration(['info','low','medium','high','critical']), description:nonempty, evidence:text, blocking:{type:'boolean'}}, ['severity','description','evidence'])), recommendations:strings}),
};

export function roleResultSchema(role) {
  role = canonicalRole(role);
  if (!Object.hasOwn(deliverables,role)) throw new Error(`No result contract for role ${role}`);
  return object({status:enumeration(['completed','failed','blocked','unverified']), result:text,
    evidence:strings, changedFiles:strings, assumptions:strings, uncertainty:strings, errors:strings,
    nextAction:text, deliverable:deliverables[role],
    ...(role==='Geburah'?{reviewDecision:enumeration(['approve','request-changes','insufficient-materials']), missingMaterials:strings}:{}),
  });
}

export function requireRoleFields(task) {
  const expected = roleResultSchema(task.role).required;
  if (task.returnFields.length!==expected.length || expected.some(field=>!task.returnFields.includes(field))) {
    throw Object.assign(new Error(`Contract v2 requires exact role fields: ${expected.join(', ')}`),{code:'ROLE_FIELDS_REQUIRED'});
  }
}

function validate(value, schema, path='$') {
  if (!schema || Object.keys(schema).length===0) return;
  if (schema.type==='object') {
    if (!value || typeof value!=='object' || Array.isArray(value)) throw new Error(`${path} must be an object`);
    const keys=Object.keys(value);
    if (schema.required.some(k=>!Object.hasOwn(value,k)) || keys.some(k=>!Object.hasOwn(schema.properties,k))) throw new Error(`${path} has missing or extra fields`);
    for (const key of keys) validate(value[key],schema.properties[key],`${path}.${key}`);
  } else if (schema.type==='array') {
    if (!Array.isArray(value)) throw new Error(`${path} must be a bounded array`);
    if (value.length>schema.maxItems) throw new Error(`${path} item count ${value.length} exceeds maxItems ${schema.maxItems}`);
    value.forEach((item,i)=>validate(item,schema.items,`${path}[${i}]`));
  } else if (schema.type==='string') {
    if (typeof value!=='string') throw new Error(`${path} has an invalid string value`);
    if (schema.maxLength && value.length>schema.maxLength) throw new Error(`${path} length ${value.length} exceeds maxLength ${schema.maxLength} (UTF-16 units)`);
    if ((schema.minLength && !value.trim()) || (schema.enum && !schema.enum.includes(value)) || (schema.pattern && !schema.pattern.test(value))) throw new Error(`${path} has an invalid string value`);
  } else if (typeof value!==schema.type) throw new Error(`${path} must be ${schema.type}`);
}

export function validateRoleResult(value, role, {hostEvidenceResolver}={}) {
  return validateRoleResultAtStage(value, role, {hostEvidenceResolver, submissionOnly:false});
}

// Worker-side shape/semantic checks cannot resolve the gateway's private ledger.
// Submission validation never establishes trusted host evidence or final acceptance.
export function validateRoleSubmission(value, role) {
  return validateRoleResultAtStage(value, role, {submissionOnly:true});
}

function validateRoleResultAtStage(value, role, {hostEvidenceResolver, submissionOnly}) {
  role = canonicalRole(role);
  try {
    validate(value,roleResultSchema(role));
    if (role==='Chesed') {
      const names=new Set();
      value.deliverable.checks.forEach((check,index)=>{
        const field=`$.deliverable.checks[${index}].name`;
        if (check.name.includes('\0')) throw new Error(`${field} must not contain NUL`);
        if (names.has(check.name)) throw new Error(`${field} duplicates an earlier check name; names must be unique`);
        names.add(check.name);
      });
    }
    if (role!=='Netzach' && value?.deliverable?.checks?.some(c=>Object.hasOwn(c,'hostEvidence'))) throw Object.assign(new Error('hostEvidence is Netzach-only'),{code:'HOST_EVIDENCE_ROLE_INVALID'});
    if (role!=='Chesed' && value?.deliverable?.checks?.some(c=>Object.hasOwn(c,'executionLimitation'))) throw new Error('executionLimitation is Chesed-only');
    const metadataWarnings=[];
    if (role==='Chesed') for (const c of value?.deliverable?.checks??[]) if (Object.hasOwn(c,'executionLimitation')) {
      const limitation=c.executionLimitation;
      let bytes, depth=0;
      try { bytes=Buffer.byteLength(JSON.stringify(limitation),'utf8'); const visit=(node,d)=>{depth=Math.max(depth,d);if(node&&typeof node==='object')for(const child of Object.values(node))visit(child,d+1);};visit(limitation,0); }
      catch { throw new Error('executionLimitation metadata is not serializable'); }
      if(bytes>4096||depth>8) throw new Error('executionLimitation metadata exceeds bounds');
      if (!(limitation && typeof limitation==='object' && !Array.isArray(limitation) && Object.keys(limitation).length===2 && limitation.executor==='host' && limitation.reason==='worker-execution-unavailable')) metadataWarnings.push('execution-limitation-invalid');
    }
    const resolved=new Set(), pending=new Set();
    if (role==='Netzach') for (const c of value.deliverable.checks) if (Object.hasOwn(c,'hostEvidence')) {
      if (submissionOnly) { pending.add(c); continue; }
      if (typeof hostEvidenceResolver!=='function') throw Object.assign(new Error('hostEvidence requires trusted resolution'),{code:'HOST_EVIDENCE_UNRESOLVED'});
      let answer;
      try { answer=hostEvidenceResolver(c.hostEvidence); } catch { throw Object.assign(new Error('hostEvidence resolver failed'),{code:'HOST_EVIDENCE_UNRESOLVED'}); }
      if (answer && typeof answer.then==='function') throw Object.assign(new Error('hostEvidence resolver must be synchronous'),{code:'HOST_EVIDENCE_UNRESOLVED'});
      const validAnswer=answer && typeof answer==='object' && !Array.isArray(answer) && ((answer.ok===true && Object.keys(answer).length===1) || (answer.ok===false && Object.keys(answer).length===2 && typeof answer.code==='string'));
      if (!validAnswer) throw Object.assign(new Error('hostEvidence resolver returned malformed response'),{code:'HOST_EVIDENCE_UNRESOLVED'});
      if (answer.ok!==true) throw Object.assign(new Error('hostEvidence was not resolved'),{code:answer.ok===false && typeof answer.code==='string'?answer.code:'HOST_EVIDENCE_UNRESOLVED'});
      resolved.add(c);
    }
    if (value.status==='completed') {
      if (!value.result.trim() || !value.evidence.length || value.errors.length) throw new Error('completed requires result, evidence and no errors');
      if (role==='Binah' && value.deliverable.clarificationNeeded) throw new Error('unresolved clarification cannot complete');
      if (role==='Netzach' && (value.deliverable.verdict!=='passed' || !value.deliverable.checks.length || value.deliverable.checks.some(c=>c.outcome!=='passed'||(!c.evidence.trim() && !resolved.has(c) && !pending.has(c))))) throw new Error('verification completion requires passing checks with evidence');
      if (role==='Chochmah' && (!value.deliverable.steps.length || new Set(value.deliverable.steps.map(s=>s.id)).size!==value.deliverable.steps.length)) throw new Error('completed plan requires uniquely identified steps');
    }
    return {ok:true,version:CONTRACT_VERSION,role,...(submissionOnly?{hostEvidencePending:pending.size}:{}),...(metadataWarnings?.length?{warnings:metadataWarnings}:{})};
  } catch(error) { return {ok:false,version:CONTRACT_VERSION,role,code:'role_schema_invalid',message:error.message}; }
}

// Hash exactly the sanitized projection handed to the caller. In particular,
// do not traverse the original a second time after validating its digest.
export function projectRoleResult(value) {
  const result = sanitizeResult(value);
  const stable = v => Array.isArray(v) ? v.map(stable) : v && typeof v==='object' ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])) : v;
  const resultSha256 = createHash('sha256').update(JSON.stringify(stable(result))).digest('hex');
  return {result,resultSha256};
}

export function resultDigest(value) {
  return projectRoleResult(value).resultSha256;
}

export const ROLE_SCHEMAS = Object.fromEntries(ROLES.map(role=>[role,roleResultSchema(role)]));

import {createHash} from 'node:crypto';
import {isPromise} from 'node:util/types';
import {canonicalRole} from '../extensions/role-contract.js';

const roles = new Set(['Yesod','Binah','Hod','Malkuth','Chochmah','Chesed','Netzach','Geburah']);
const units = new Set(['utf8-bytes','tokens']);
const costs = ['output','system','tools','pending','authorization','overhead'];
const fields = ['unit','window',...costs,'roles','optional','optionalContext','countTokens','wrapPrompt'];
const order = ['tool','history','memory','git','summary'];
const invalid = Symbol('invalid');
const unmeasured = Symbol('unmeasured');

function check(ok) {
  if (!ok) throw invalid;
}

function record(value, keys) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(key => keys.includes(key)));
}

function amount(n, minimum = 0) {
  check(Number.isSafeInteger(n) && n >= minimum);
  return n;
}

function limits(spec, role) {
  record(spec, fields);
  check(units.has(spec.unit));
  const byRole = spec.roles === undefined ? {} : spec.roles;
  record(byRole, [...roles]);
  for (const rule of Object.values(byRole)) {
    record(rule, ['window','output','optional']);
    for (const [key,value] of Object.entries(rule)) amount(value, key === 'window' ? 1 : 0);
  }
  const policy = Object.hasOwn(byRole, role) ? byRole[role] : {};
  // A recipient may request a smaller window but cannot enlarge the model's.
  const window = Math.min(amount(spec.window, 1), policy.window ?? spec.window);
  const charges = {overhead:0};
  for (const field of costs) {
    if (field !== 'overhead' || spec[field] !== undefined) charges[field] = amount(spec[field]);
  }
  charges.output = policy.output ?? charges.output;
  const reserved = amount(costs.reduce((sum, field) => sum + charges[field], 0));
  const optional = spec.optional === undefined ? window : amount(spec.optional);
  return {window, ...charges, reserved, available:Math.max(0,window-reserved),
    optionalLimit:Math.min(optional, policy.optional ?? window)};
}

// A static environment value cannot supply a tokenizer, a formatter or
// the identities of optional rows. Only the host API can supply functions.
export function readHandoffBudget(text) {
  try {
    check(typeof text === 'string' && Buffer.byteLength(text) <= 8192);
    const spec=JSON.parse(text);
    check(spec?.unit==='utf8-bytes');
    record(spec,['unit','window',...costs,'roles','optional']);
    for (const role of roles) limits(spec,role);
    return spec;
  } catch {
    throw Object.assign(new Error('Invalid YHWH_HANDOFF_BUDGET. Use a UTF-8 byte policy with all required reserves.'), {
      code:'HANDOFF_BUDGET_INVALID',modelExecutionStarted:false,
    });
  }
}

// A marker in task text can never make the text expendable. Only the host may
// name recoverable entries, against the exact input array before any filtering.
function evictionOrder(context, entries = []) {
  check(Array.isArray(entries) && entries.length <= context.length);
  const seen = new Set();
  for (const item of entries) {
    record(item, ['kind','index','sha256']);
    const {kind,index,sha256} = item;
    check(order.includes(kind) && amount(index) < context.length && typeof context[index] === 'string' && !seen.has(index));
    if (sha256 !== undefined) check(sha256 === createHash('sha256').update(context[index],'utf8').digest('hex'));
    seen.add(index);
  }
  // Drop old history first. For ranked retrieval keep the best (earliest) hits.
  return [...entries].sort((a,b) => order.indexOf(a.kind) - order.indexOf(b.kind) ||
    (['memory','git'].includes(a.kind) ? b.index - a.index : a.index - b.index));
}

function measure(spec, prompt) {
  // Tokenization can cross JSON and whitespace boundaries. Always measure the
  // complete rendered prompt, never add token counts for separate fragments.
  try {
    const input = spec.wrapPrompt === undefined ? prompt : spec.wrapPrompt(prompt);
    if (isPromise(input)) { input.catch(()=>{}); throw unmeasured; }
    if (typeof input !== 'string' || !input.includes(prompt)) throw unmeasured;
    if (spec.unit === 'utf8-bytes') return Buffer.byteLength(input, 'utf8');
    const value = spec.countTokens(input);
    if (isPromise(value)) { value.catch(()=>{}); throw unmeasured; }
    if (!Number.isSafeInteger(value) || value <= 0) throw unmeasured;
    return value;
  } catch {
    // A tokenizer's exception can echo the input. Never forward it to logs.
    throw unmeasured;
  }
}

function blocked(code, message, budget) {
  throw Object.assign(new Error(message), {code, budget, modelExecutionStarted:false});
}

// Only reachable with an explicit host budget. Never trim core fields, task
// instructions, review material, or any part of the upstream ledger projection.
export function fitHandoffBudget({task, access, resultFormat, mode, spec, original, compact, render}) {
  const canonical = canonicalRole(task.role.trim());
  const role = roles.has(canonical) ? canonical : 'other';
  const context = task.context ?? [];
  const shadow = mode === 'shadow';
  const budget = {
    role, unit:units.has(spec?.unit) ? spec.unit : null,
    status:'unmeasured', original:null, required:null, projected:null, chosen:null,
    overBy:null, projectedOverBy:null, retained:context.length, omitted:0, projectedOmitted:0,
    protected:{
      objective:true, runGoal:task.handoff?.version === 2, acceptance:task.acceptance?.length ?? 0,
      runAcceptance:task.handoff?.runAcceptance?.length ?? 0, forbidden:task.forbidden?.length ?? 0,
      readScope:task.readScope?.length ?? 0, writeScope:task.writeScope?.length ?? 0,
      fixtureScope:task.fixtureScope?.length ?? 0, previousFailure:Boolean(task.previousFailure),
      checks:task.verify?.commands?.length ?? 0, reviewPacket:Boolean(task.reviewPacket),
    },
  };
  const unchanged = {prompt:original, selected:false, budget};
  try {
    Object.assign(budget, limits(spec, role));
    const entries = evictionOrder(context, spec.optionalContext);
    const optional = mode !== 'off' && resultFormat === 'json' && ['read','workspace-write'].includes(access)
      && roles.has(role) && role !== 'Geburah' && !task.reviewPacket ? entries : [];
    budget.optional = optional.length;
    budget.mandatory = context.length - optional.length;
    budget.original = measure(spec, original);
    function evaluate(drop) {
      const removed = new Set(optional.slice(0,drop).map(item=>item.index));
      const kept = drop ? context.filter((_,i)=>!removed.has(i)) : context;
      const plain = drop ? render(kept, false) : original;
      const full = {prompt:plain, cost:drop ? measure(spec,plain) : budget.original, selected:false, drop};
      if (!compact) return full;
      const view = drop ? render(kept, true) : compact;
      const cost = measure(spec, view);
      return cost < full.cost ? {prompt:view, cost, selected:true, drop} : full;
    }
    const full = evaluate(0);
    const required = optional.length ? evaluate(optional.length) : full;
    budget.required = required.cost;
    const {available, optionalLimit} = budget;
    const fits = x => x.cost <= available && x.cost - required.cost <= optionalLimit;
    let current = required;
    // Up to 64 optional items. Bound expensive tokenizations by bisecting the
    // ordered eviction prefixes. Token counts need not be monotone, so a fit
    // is used only after measuring that exact rendering, never interpolated.
    if (optional.length && optionalLimit > 0) {
      if (fits(full)) current = full;
      else if (fits(required)) {
        let low = 0;
        while (current.drop > low + 1) {
          const trial = evaluate(Math.floor((low + current.drop) / 2));
          if (fits(trial)) current = trial;
          else low = trial.drop;
        }
      }
    }
    const projectedOverBy = Math.max(0, amount(current.cost + budget.reserved) - budget.window);
    const omitted = shadow ? 0 : current.drop;
    const chosen = shadow ? budget.original : current.cost;
    Object.assign(budget, {
      status:projectedOverBy ? 'split-required' : 'fit', projected:current.cost, chosen,
      projectedOverBy, overBy:Math.max(0, amount(chosen + budget.reserved) - budget.window),
      projectedOmitted:current.drop, retained:context.length-omitted, omitted,
      projectedView:current.selected,
    });
    if (shadow) return unchanged;
    if (projectedOverBy) blocked('HANDOFF_BUDGET_EXCEEDED', 'Required handoff exceeds the host budget. Split the task and preserve all required evidence.', budget);
    return {prompt:current.prompt, selected:current.selected, budget};
  } catch (error) {
    if (error !== invalid && error !== unmeasured) throw error;
    if (error === invalid) budget.status = 'invalid';
    if (shadow) return unchanged;
    if (error === invalid) blocked('HANDOFF_BUDGET_INVALID', 'Invalid host budget or stale optional context. Rebuild the host projection.', budget);
    blocked('HANDOFF_BUDGET_UNMEASURED', 'Handoff measurement unavailable. Supply a synchronous host counter and complete prompt framing.', budget);
  }
}

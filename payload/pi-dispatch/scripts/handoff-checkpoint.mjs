// Host-owned, single-consumer stream. Storage, transport, authorization and
// acceptance belong to the host. Acknowledgement means consumption only.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as same} from 'node:util';

const sha = text => createHash('sha256').update(text, 'utf8').digest('hex');
const hash = value => sha(JSON.stringify(value));
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const id = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
const positive = value => Number.isSafeInteger(value) && value > 0;
const validText = value => typeof value === 'string' && value.length > 0 && value.isWellFormed() && !value.includes('\0');
const fail = message => { throw Object.assign(new Error(message), {code:'HANDOFF_CHECKPOINT_INVALID'}); };
function exact(value, keys) {
  return value && Object.getPrototypeOf(value) === Object.prototype &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function streamIdentity(binding) {
  const {parentRunId, runAnchorSha256, workspaceSha256, phaseIndex, sender, recipient, model, sourceSha256} = binding ?? {};
  const identity = {parentRunId, runAnchorSha256, workspaceSha256, phaseIndex, sender, recipient, model, sourceSha256};
  if (!exact(binding, Object.keys(identity)) || ![parentRunId,sender,recipient].every(id) ||
      ![runAnchorSha256,workspaceSha256,sourceSha256].every(digest) || !positive(phaseIndex) ||
      !validText(model) || !model.trim()) fail('Invalid handoff stream binding');
  return hash({version:1, identity});
}

// The host supplies a current, authorized source journal. The input digest is
// the UTF-8 message digest. The event chain also binds order and pinned items.
function readEvent(event) {
  const {sequence,requestId,text} = event ?? {};
  const pinned = Object.hasOwn(event ?? {}, 'openItems');
  const openItems = pinned ? event.openItems : [];
  if (!exact(event, ['sequence','requestId','text',...(pinned ? ['openItems'] : [])]) ||
      !positive(sequence) || !id(requestId) || !validText(text) || !Array.isArray(openItems) ||
      ![...openItems].every(id) || new Set(openItems).size !== openItems.length) fail('Invalid handoff message');
  return {sequence,requestId,inputSha256:sha(text),openItems:[...openItems]};
}

function seal(record, key) {
  return {...record,[key]:hash(record)};
}

/**
 * sourceSha256 must cover the current task, authorization, scope and source
 * versions. The host may pass a synchronous binding reader to recheck live
 * materials before each operation. On resume, expectedHeadSha256 MUST come from the host's trusted
 * latest revision, never from the untrusted snapshot being opened. The host
 * commits snapshots by compare-and-swap before sending a reserved message.
 * A single ordered in-flight attempt makes every acknowledgement contiguous.
 */
export function createHandoffStream(binding, resume) {
  const identity = () => streamIdentity(typeof binding === 'function' ? binding() : binding);
  const streamSha256 = identity();
  const messages = [], ids = new Set();
  let acknowledgedThrough = 0, receiptsSha256 = streamSha256;
  let active = null, checkpoint = null, frozen = null;
  const prefix = n => n === 0 ? streamSha256 : messages[n - 1].prefixSha256;
  const through = () => checkpoint?.through ?? 0;

  function append(event) {
    const ref = readEvent(event);
    if (ref.sequence <= messages.length) {
      if (!same(messages[ref.sequence - 1].ref, ref)) fail('Conflicting handoff message replay');
      return {sequence:ref.sequence,duplicate:true};
    }
    if (ref.sequence !== messages.length + 1 || ids.has(ref.requestId)) fail('Message gap or reused requestId');
    const prefixSha256 = hash([prefix(messages.length),ref]);
    messages.push({ref,prefixSha256,event:structuredClone(event)});
    ids.add(ref.requestId);
    return {sequence:ref.sequence,duplicate:false};
  }

  function ticketFor(sequence, attempt) {
    const {requestId,inputSha256} = messages[sequence - 1].ref;
    return {streamSha256,sequence,requestId,inputSha256,prefixSha256:prefix(sequence),attempt};
  }

  // Persist snapshot() after "send" and BEFORE the external operation. After
  // interruption a reserved attempt can only be reconciled, never auto-sent.
  function next() {
    if (acknowledgedThrough === messages.length) return {action:'idle'};
    const sequence = acknowledgedThrough + 1;
    if (active && active.status !== 'not-delivered') {
      return {action:'check-receipt',ticket:ticketFor(sequence,active.attempt)};
    }
    const attempt = (active?.attempt ?? 0) + 1;
    if (!positive(attempt)) fail('Message attempt limit reached');
    active = {attempt,status:'reserved',receiptSha256:null};
    return {action:'send',ticket:ticketFor(sequence,attempt),text:messages[sequence - 1].event.text};
  }

  // Trusted host observations only. "not-delivered" requires definitive
  // proof that no operation began. A timeout or missing receipt is unknown.
  function recordReceipt(receipt) {
    const {status,receiptSha256, ...ticket} = receipt ?? {};
    const {sequence,attempt} = ticket;
    if (!positive(sequence) || sequence > messages.length || !positive(attempt) ||
        !same(ticket,ticketFor(sequence,attempt)) ||
        !['unknown','not-delivered','delivered','acknowledged'].includes(status) ||
        (status !== 'unknown' && !digest(receiptSha256))) fail('Invalid or mismatched handoff receipt');
    if (sequence <= acknowledgedThrough) return {applied:false,reason:'already-acknowledged'};
    if (sequence !== acknowledgedThrough + 1 || !active || active.attempt !== attempt) fail('Unexpected handoff receipt order');
    if (status === 'unknown') return {applied:false,reason:'check-receipt'};
    if (active.status === status && active.receiptSha256 === receiptSha256) return {applied:false,reason:'duplicate'};
    if (active.status !== 'reserved' && status !== 'acknowledged' &&
        !(active.status === 'not-delivered' && status === 'delivered')) {
      fail('Conflicting handoff receipt');
    }
    receiptsSha256 = hash([receiptsSha256,ticketFor(sequence,attempt),status,receiptSha256]);
    if (status === 'acknowledged') {
      acknowledgedThrough = sequence;
      active = null;
    } else active = {attempt,status,receiptSha256};
    return {applied:true};
  }

  function coverage(from, end, previousSha256, proof) {
    // Only scan the new interval. On recovery the authenticated journal is
    // available once more and the complete pin set is rebuilt from scratch.
    const openItems = [...(checkpoint?.openItems ?? [])];
    for (let i = through(); i < end; i++) if (messages[i].ref.openItems.length) openItems.push(messages[i].ref);
    return {
      streamSha256,from,through:end,previousSha256,prefixSha256:prefix(end),receiptsSha256:proof,openItems,
    };
  }
  function freeze() {
    const from = through() + 1;
    if (from > acknowledgedThrough) return null;
    frozen = coverage(from,acknowledgedThrough,checkpoint?.checkpointSha256 ?? null,receiptsSha256);
    return structuredClone(frozen);
  }
  function install(candidate, summary) {
    if (!frozen || !same(candidate,frozen) || frozen.through > acknowledgedThrough ||
        frozen.prefixSha256 !== prefix(frozen.through) || frozen.previousSha256 !== (checkpoint?.checkpointSha256 ?? null)) {
      fail('Stale or changed handoff checkpoint candidate');
    }
    const {summaryId,summarySha256} = summary ?? {};
    if (!exact(summary,['summaryId','summarySha256']) || !id(summaryId) || !digest(summarySha256) ||
        checkpoint?.summaryId === summaryId) fail('Invalid or reused handoff summary reference');
    checkpoint = seal({...frozen,summaryId,summarySha256},'checkpointSha256');
    frozen = null;
    // Pinned messages and every uncheckpointed suffix remain verbatim.
    for (let i = checkpoint.from - 1; i < checkpoint.through; i++) {
      if (!messages[i].ref.openItems.length) messages[i].event = null;
    }
    return structuredClone(checkpoint);
  }

  function snapshot() {
    return structuredClone(seal({
      version:1,streamSha256,generatedThrough:messages.length,generatedSha256:prefix(messages.length),
      deliveredThrough:acknowledgedThrough + Number(active?.status === 'delivered'),
      acknowledgedThrough,receiptsSha256,active,checkpoint,
    },'headSha256'));
  }

  function restore({events,snapshot:stored,expectedHeadSha256}) {
    if (!digest(expectedHeadSha256) || expectedHeadSha256 !== stored?.headSha256 ||
        stored.streamSha256 !== streamSha256 || !Array.isArray(events) ||
        !Number.isSafeInteger(stored.generatedThrough) || stored.generatedThrough < 0 ||
        events.length < stored.generatedThrough || !Number.isSafeInteger(stored.acknowledgedThrough) ||
        stored.acknowledgedThrough < 0 || stored.acknowledgedThrough > stored.generatedThrough ||
        !digest(stored.receiptsSha256)) fail('Stale or mismatched handoff snapshot');
    const replay = index => {
      if (events[index]?.sequence !== index + 1) fail('Incomplete or reordered handoff journal');
      append(events[index]);
    };
    for (let i = 0; i < stored.generatedThrough; i++) replay(i);
    acknowledgedThrough = stored.acknowledgedThrough;
    receiptsSha256 = stored.receiptsSha256;
    if (stored.active !== null) {
      const {attempt,status,receiptSha256} = stored.active ?? {};
      if (acknowledgedThrough === messages.length || !positive(attempt) ||
          !['reserved','delivered','not-delivered'].includes(status) ||
          (status === 'reserved' ? receiptSha256 !== null : !digest(receiptSha256))) fail('Invalid pending attempt');
      active = {attempt,status,receiptSha256};
    }
    if (stored.checkpoint !== null) {
      const {from,through:end,previousSha256,receiptsSha256:proof,summaryId,summarySha256} = stored.checkpoint ?? {};
      if (!positive(from) || !positive(end) || from > end || end > acknowledgedThrough ||
          (from === 1 ? previousSha256 !== null : !digest(previousSha256)) ||
          !digest(proof) || !id(summaryId) || !digest(summarySha256)) fail('Invalid handoff checkpoint coverage');
      checkpoint = seal({...coverage(from,end,previousSha256,proof),summaryId,summarySha256},'checkpointSha256');
      for (let i = 0; i < end; i++) if (!messages[i].ref.openItems.length) messages[i].event = null;
    }
    if (!same(snapshot(),stored)) fail('Modified handoff snapshot or journal prefix');
    // Journal entries written while the snapshot was being saved are pending.
    for (let i = stored.generatedThrough; i < events.length; i++) replay(i);
  }
  if (resume !== undefined) {
    if (!exact(resume,['events','snapshot','expectedHeadSha256'])) fail('Incomplete handoff restore input');
    restore(resume);
  }

  // The host atomically replaces the latest head *and* its snapshot, keyed
  // by streamSha256. A null predecessor means create only if absent. A lost
  // response may hide a successful write, so never retry from this instance.
  let head = resume?.expectedHeadSha256 ?? null, saving = false, reload = false;
  const conflict = () => {
    throw Object.assign(new Error('Reload the latest handoff head and journal before continuing'),
      {code:'HANDOFF_CHECKPOINT_CONFLICT'});
  };
  async function persist(reserve, compareAndSwap, {signal} = {}) {
    if (typeof compareAndSwap !== 'function') fail('A host compare-and-swap callback is required');
    signal?.throwIfAborted();
    const decision = reserve ? next() : null;
    const state = snapshot();
    const result = decision ?? {action:'saved',headSha256:state.headSha256};
    if (state.headSha256 === head) return result;
    saving = true;
    try {
      const saved = await compareAndSwap({
        streamSha256,expectedHeadSha256:head,snapshot:structuredClone(state),
      });
      if (saved !== true) conflict();
      signal?.throwIfAborted();
      if (identity() !== streamSha256) fail('Handoff source or recipient changed during persistence');
      head = state.headSha256;
      return result;
    } catch (error) {
      reload = true;
      throw error;
    } finally {
      saving = false;
    }
  }

  const api = {
    append,next,recordReceipt,freeze,install,snapshot,
    save:(cas,options) => persist(false,cas,options),
    reserveNext:(cas,options) => persist(true,cas,options),
    pending:() => structuredClone(messages.slice(acknowledgedThrough).map(m => m.event)),
    context(summaryText) {
      if (summaryText !== undefined && (!checkpoint || !validText(summaryText) || sha(summaryText) !== checkpoint.summarySha256)) {
        fail('Stale or missing handoff summary');
      }
      const pins = (checkpoint?.openItems ?? []).map(ref => messages[ref.sequence - 1].event);
      return structuredClone({checkpoint,summaryText,requiresSummary:!!checkpoint && summaryText === undefined,
        messages:[...pins,...messages.slice(through()).map(m => m.event)]});
    },
    restoreMessage(event) {
      const ref = readEvent(event);
      if (!same(ref,messages[ref.sequence - 1]?.ref)) fail('Message unavailable or changed');
      return structuredClone(event);
    },
  };
  // Recheck at the public boundary, not once per event during journal replay.
  return Object.fromEntries(Object.entries(api).map(([name,operation]) => [name,(...args) => {
    // The host may still journal and append a late suffix while a write is
    // in flight. It cannot start another attempt or replace the frozen cut.
    if (reload || (saving && !['append','pending','context','restoreMessage'].includes(name))) conflict();
    if (identity() !== streamSha256) fail('Handoff source or recipient changed');
    return operation(...args);
  }]));
}

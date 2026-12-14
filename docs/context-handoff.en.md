# YHWH context compaction, handoffs and vector memory

[简体中文](context-handoff.md) · [Knowledge format](project-memory.md#english) · [Host verification](host-handoff.md)

## Goal and boundaries

A recipient should be able to identify the user’s goal, active constraints, available evidence and next unmet acceptance criterion. The first two phases run in JavaScript on the host. The original prompt and keyword lookup remain the defaults. There is no new required model, database, Lean runtime or Windows launcher change.

| Reference | Idea adopted | Boundary in YHWH |
| --- | --- | --- |
| [Lean 4 cleanup](https://github.com/leanprover/lean4/blob/v4.36.0/src/Lean/Meta/Tactic/Cleanup.lean#L62-L81) and [proof states](https://lean-lang.org/doc/reference/latest/Tactic-Proofs/) | Traverse dependencies from the goal and explicitly preserved facts. Keep subgoals visible | Only declared field dependencies support pruning. JavaScript checks cannot establish formal correctness or infer missing natural-language dependencies |
| [Claude Code context restoration](https://code.claude.com/docs/en/context-window#what-survives-compaction) | Rebuild durable rules and choose working material for the current role | The host owns current instructions, authorization and acceptance. Vector matches cannot replace rules |
| [Codex pending input](https://github.com/openai/codex/blob/rust-v0.177.4/codex-rs/core/src/compact_pending_input.rs) and [snapshot installation](https://github.com/openai/codex/blob/rust-v0.177.4/codex-rs/core/src/compact_remote_v2_installation.rs) | Keep later input separate from snapshots and check that a checkpoint can be reused | A summary, storage operation or model request alone cannot establish receipt by a consumer |
| [Billion Context](https://github.com/ranxianglei/billion-context/blob/master/README.zh-CN.md) and [ACP Kernel](https://github.com/ranxianglei/acp-kernel/blob/master/DESIGN.md) | Incrementally compress consumed ranges, retain references, limit changes to stable prefixes | Deduplicate within a handoff and checkpoint only the contiguous acknowledged prefix. Measure multi-generation model summaries and cache effects separately |

## State ownership

1. Kether owns the user request, authority and verbatim acceptance. Tifereth schedules work and tracks dependencies, phases and results. The v2 protocol binds the goal and acceptance to `runAnchorSha256`. Parent run, workspace, stage, request and result digest have separate checks. The workspace hash identifies a path. File versions need separate evidence.
2. The gateway runs `prepareHandoff` before it loads records with `collectHandoffResults`. A combined upstream projection over 128 KiB still requires a split. Compaction cannot relax admission limits.
3. Keep original results in the existing ledger. Derive worker packets, host checklists and project memory separately. If required source material is missing, suspend the dependent action until the host can recover it within scope.
4. Preserve distinctions between failed, unverified, unavailable execution and missing evidence. A completed implementation does not pass its tests. Dependencies awaiting host verification remain pending. Existing receipt, host verification, role and review checks continue to apply.

## Role strategy

| Role | Preserve | Upstream result handling |
| --- | --- | --- |
| Yesod | Goal, scope, constraints, exclusions, acceptance | Full packet |
| Binah | Clarifications, unresolved ambiguities, confirmed answers | Full packet |
| Hod | Risk, complexity, dependencies and rationale | Full packet |
| Malkuth → Chochmah | Observations, sources, limitations, uncertainty and evidence | Deduplicate identical long text only. Preserve independent array order |
| Chochmah → implementation or review | Step IDs, dependencies, read/write scope, acceptance and verification | Full packet |
| Chesed → Netzach | Changes, checks, outcomes, evidence, execution limitations and open items | Keep names and outcomes literal. Reuse identical evidence. A host checklist cannot certify a result |
| Geburah | Independent review packet, full diff, blockers, missing material and decision | Skip compaction and memory injection. Keep review budgets |

## Long-term vector memory

Reviewed Markdown in `.yhwh/memory/<id>.md` remains authoritative. The host can rebuild or discard the private index. Recheck project identity, status, revision and every source fingerprint. Rank only authorized, accepted and fresh records. For worker injection every source must be in scope. Retrieved text is untrusted.

- Sparse vectors use English and Chinese terms and subwords. They support partial spelling matches and have limited synonym recall.
- Optional multilingual E5 embeds queries and passages locally. Operators supply the model and package. The runtime uses local files only.
- Rank keyword and vector matches independently and fuse the ranks. Include each entry at most once. Preserve the 8,192-byte combined context budget including caller context. Git has priority up to 4,096 bytes. Project memory contributes at most five references. Queries never publish vectors.
- Never automatically accept summaries, chats, private reasoning, raw tool logs or unverified claims. Reject stale, withdrawn, corrupted or incompatible material. Vectors can reveal meaning. Protect them like source code and exclude them from Git and releases.

## Delivery and acceptance

| Phase | Work | Required evidence |
| --- | --- | --- |
| 1, integrated | One upstream record, explicit goal state, field dependencies, reversible deduplication, shadow metrics, vector storage and hybrid retrieval | Exact restoration, protected fields unchanged, short samples retained, existing contracts compatible. Exercise corruption, revocation, staleness, scope and cancellation |
| 2, host interfaces implemented | Track consumed sequence numbers, freeze prefixes and record checkpoints. Append newer input in order. Use per-recipient budgets | Keep late arrivals, reconcile existing attempts and ignore duplicate acknowledgements. Invalidate snapshots on goal, scope, model or file revision changes |
| 3 | Separate multiple generations of working material, stage summaries and durable knowledge. Try model summaries and background work only on consumed ranges | Restore originals from references, reject outdated material, compare latency, cost, cache hits, duplicate tool calls and task success |
| 4, independent checks configured | Check open work, all-source scope, dictionary restoration and delivery order. Test runtime isolation and performance separately | Exclude `sorryAx` from dependencies. Compare JS and Lean on shared cases. Validate runtime behavior and external evidence separately |

Partition streams by parent run, run anchor, workspace, phase, sender, recipient, model and source revisions. Record the last acknowledged sequence number, snapshot cutoff, source hashes and unconsumed suffix. Summarize a fixed snapshot and recheck its prefix at installation. Discard divergent candidates. Rolling back a derived view cannot undo external operations. Reconcile them through original receipts.

Compare unchanged, compaction only, retrieval only and combined configurations by role, length, language and repetition. Measure bytes separately from provider tokens. Track recall, false positives and queries with no answer. Stop the trial for any dropped requirement, unsupported upgrade, evidence mismatch or out-of-scope injection. Start with local replay, then shadow measurements, then explicit host opt-in.

## Usage

Install the existing Node dependencies and run the following from the source root in PowerShell 7. `$root` is the target project's absolute Git root. It can differ from the YHWH source directory. Refresh writes a private file there. Automated tests use temporary repositories.

```powershell
$root = (Get-Location).Path
$tool = './payload/pi-dispatch/scripts/vector-memory.mjs'
node $tool status $root
node $tool refresh $root
node $tool search $root 'context handoff' hybrid
```

`status` and `search` are read-only. Only the explicit host commands `refresh` and `rebuild` publish a vector file. Ignore `.yhwh/memory-index/` in the target project. Keep `.yhwh/memory/` available for review. Zero matches are expected without accepted, fresh records. First inspect knowledge and its sources with `project_memory` actions `review` and `snapshot`. Keep the existing review, edit and commit process.

| Host setting | Default | Trial |
| --- | --- | --- |
| `YHWH_HANDOFF_CONTEXT` | `off` preserves the original packet | `shadow` measures only. `compact` requires exact JSON restoration and at least 5% fewer UTF-8 bytes across the compiled role packet |
| `YHWH_HANDOFF_BUDGET` | Unset adds no window limit | Static UTF-8 byte policy as shown under per-recipient budgets |
| `YHWH_MEMORY_MODE` | `keyword` | `hybrid` fuses keyword and vector ranks. `vector` takes qualifying vector hits only |
| `YHWH_MEMORY_E5_MODEL` | Unset selects local sparse features | Absolute host path to the offline E5 model. Refresh when switching encoders |

Set environment variables before starting a new gateway process. Unknown modes use the default. A task selects an existing component with one `TASK_COMPONENTS_JSON={"version":1,"components":["projectMemory"]}` line in `task.context`. Omission disables injection. Probes, `none` access, reviews and tasks without valid scope skip it. For direct MCP `project_memory` search, obtain the `project-memory` workflow receipt and set `"retrieval":"hybrid"` or `"retrieval":"vector"`. Both require active knowledge. Requests cannot choose models, supply index paths or publish an index.

### Restoring a handoff

- The [host inspection API](../payload/pi-dispatch/scripts/handoff-context.mjs) exposes `inspectHandoff({task,input,cwd,ledger})`. Pending dependencies return `waiting` and unsupported paths return `full`. An `inspection` includes source contract, task digest, goal, scope, acceptance, open checks, retained fields and omissions. `acceptanceVerified` stays false. Acceptance needs separate receipts.
- The host follows dependencies from mandatory fields and the active goal. Checks require evidence and changes, observations require sources, limitations and evidence, and uncertainty requires the next action. `restoreHandoff(view, options)` rereads the ledger, recomputes the checklist and returns the complete sanitized projection only on an exact match. A different task, phase, parent run, workspace, source digest or checklist requires reinspection. Working file changes still require artifact, diff and host evidence checks.
- The [compiler](../payload/pi-dispatch/scripts/task-packet-guidance.mjs) uses complete results. For one eligible v2 predecessor it builds a dictionary from identical strings at least 64 bytes long in selected fields. In `UPSTREAM_VIEW_JSON` the text slot `{"ref":n}` in `record` means `strings[n]`. Skip padding, short text and low savings. Check JSON serialization, expansion, role, digest and full field equality before dispatch. Do not use inconsistent data. The original ledger, outcomes, authority and idempotency stay intact.
- Shadow and compact modes expose counts and byte measurements through Pi's `phaseTimings.handoffContext`. These include candidate and selected sizes, reason, round-trip status, unverified and failed checks. The measurements cover the compiled role packet and role guidance. They exclude runtime suffixes, tool schemas, provider prefixes and outputs. Metrics contain no source content.

Ledger collection sanitizes each result once and computes the contract digest from the same projection. For a single v2 input, a process-local weak key associates the whole projection with its SHA-256 without retaining another copy of the text. View preparation rehashes all serialized fields and rejects changes. Copies, deserialized results and cross-process restores require a fresh check of the sanitized content and contract digest. Each dispatch still checks current sources and authority against the ledger.

### Updating and invalidating memory

1. The [indexer](../payload/pi-dispatch/scripts/vector-memory-index.mjs) redacts entries, then splits into 320 Unicode code points with a 32-point overlap. Each passage includes up to 96 points of title and tags. Bind each segment to ID, record revision, offset and text. The record revision covers source fingerprints. Encode at most eight passages per batch. Sparse mode uses NFKC, Han unigrams and bigrams, words and character trigrams, retaining up to 192 normalized hashed features.
2. `.yhwh/memory-index/vectors.local.json` contains workspace and inventory digests, encoder identity and dimension, segment keys, Float32 vectors and a checksum. The 8 MiB file contains no raw passage, source file or query text. A checksum detects corruption without authenticating the author. Use one index per worktree and avoid copying it across paths.
3. `refresh` reuses unchanged segments with the same workspace and encoder. `rebuild` forces re-encoding. Recheck sources and disk revisions twice under the shared project lock, sync the temporary file and atomically replace the destination. Verify ownership before handling an abandoned lock. Withdrawal, deletion or changes invalidate retrieval. Refresh removes stale rows even when the last entry is withdrawn. Old vectors may remain on disk until then.
4. The [query engine](../payload/pi-dispatch/scripts/vector-memory.mjs) filters by eligibility and scope before ranking. Skip inference when no records qualify. After asynchronous encoding, recheck index, sources and scope. Take the highest cosine similarity per record. Trial thresholds are 0.14 for sparse and 0.81 for E5. Hybrid retrieval combines one-based ranks with `Σ 1/(60 + rank)` and breaks ties by ID. Empty results are valid. A missing, stale, corrupt or incompatible index disables vector hits. Hybrid mode still searches eligible records by keyword. Inspect `vectorState` for the reason. Invalid knowledge files stop that vector query and dispatch skips the optional reference.
5. The optional [E5 encoder](../payload/pi-dispatch/scripts/memory-embeddings.mjs) uses [multilingual-e5-small](https://huggingface.co/intfloat/multilingual-e5-small) with `query: ` and `passage: ` prefixes, mean pooling and normalization on CPU. Supply `config.json`, `tokenizer.json`, `tokenizer_config.json`, `special_tokens_map.json` and `onnx/model_quantized.onnx` from the [pinned ONNX revision](https://huggingface.co/Xenova/multilingual-e5-small/tree/761b726dd34fb83930e26aab4e9ac3899aa1fa78). The loader checks SHA-256 on all five files at first use. The host must resolve `@huggingface/transformers@4.3.2`. It uses only local files. Run a search to check inference. `status` checks index structure and sources only.

During dispatch, redact queries before truncation or tokenization. Keyword mode also filters by scope before ranking limits. Hybrid mode omits common English function words in multiword queries. Cancellation stops waiting and discards late results. Native inference may still consume resources until completion.

To roll back, unset the four variables and start a new gateway process. The host may discard the private vector file. Preserve Markdown, verification receipts and the source ledger. Queries never delete knowledge.

### Receipts and incremental checkpoints

The [host session](../payload/pi-dispatch/scripts/host-handoff-session.mjs) exposes `createStageHandoff(input, route, resume?)`. Supply the same `input` as `stageSummary` and a `route` with `recipient`, `phaseIndex` and `model`. The helper checks the supplied request, candidate, sources, authority and verification material again. The host must reread files and permissions. A path digest alone cannot detect file changes. Alternatively pass [createHandoffStream](../payload/pi-dispatch/scripts/handoff-checkpoint.mjs) a synchronous reader for the current `parentRunId, runAnchorSha256, workspaceSha256, phaseIndex, sender, recipient, model, sourceSha256`. The final digest must cover task, authorization, scope and source revisions. Each stream has one ordered consumer.

1. Write each original to an authorized append-only host journal before calling `append({sequence, requestId, text, openItems})`. Start at 1 and leave no gaps. Replaying an identical event has no effect. Reject gaps, changed text and reused request IDs. The optional `openItems` array holds unresolved item IDs. The host must mark failed or unverified checks and other events that must remain literal. Each marked event survives summarization in full.
2. Call `await stream.reserveNext(compareAndSwap, {signal})`. The storage callback receives `{streamSha256, expectedHeadSha256, snapshot}`. Atomically compare the old head for this stream, persist the snapshot and new head together and return `true` only on success. A `null` predecessor requires create-if-absent. Only `send` permits an attempt under existing authority. `idle` means there is no pending work and `check-receipt` requires reconciliation. Low-level `next()` only reserves an attempt. Callers using it directly must perform the atomic save before any external action.
3. Record verified host observations with `recordReceipt({...ticket, status, receiptSha256})` and persist them with `await stream.save(compareAndSwap)`. Only `acknowledged` advances consumption. Delivery alone is insufficient. Use `unknown` for timeouts or missing proof and omit the receipt hash if unavailable. Use `not-delivered` only with definitive evidence that no external operation started. Retries reuse the request and text, incrementing only the attempt. A hash cannot authenticate a receipt. Acknowledgement cannot certify acceptance.
4. `freeze()` covers only the newly acknowledged contiguous interval after the previous checkpoint or returns `null`. Combine the prior summary with this interval into a cumulative summary. Store the originals and new summary, then call `install(frozen, {summaryId, summarySha256})` and `save`. Installation rechecks the prefix and previous checkpoint. Later arrivals remain in the suffix even when already acknowledged. `context(summaryText)` checks the summary SHA-256 and returns pinned originals and the complete suffix. If `requiresSummary` is true, fetch the missing summary before relying on that context. `pending()` lists only unacknowledged events and `restoreMessage(event)` checks one original.
5. Restore with `{events, snapshot, expectedHeadSha256}`. Supply the complete authorized journal from event 1 through the latest arrivals, including writes made during the save. Obtain `expectedHeadSha256` from a separate trusted latest revision. On a conflict, lost write response, interrupted save or binding change, discard the instance and reconcile the latest records and receipts. Never derive the trusted head from the snapshot under test. The snapshot excludes message bodies. Treat open item IDs and summary references as sensitive.

The host explicitly invokes these interfaces. The gateway does not automatically summarize, store messages, dispatch them or accept outcomes. Remote side effects still require idempotent recipients and reliable receipts. The protocol alone cannot guarantee exactly-once execution.

On shutdown the [task monitor](../payload/pi-dispatch/extensions/task-monitor.js) stops accepting new tasks. If the host replaces a candidate with a verified result while the candidate is being written, the monitor waits for the newer write within the same timeout. Inspect `protectedResults` and `lossRisk` after a failure or timeout. The process may still hold the only copy. Saving the older revision alone does not make cleanup safe.

### Per-recipient budgets

The following numbers are illustrative. Set shadow mode before starting a trial gateway. Running production processes need no changes.

```powershell
$env:YHWH_HANDOFF_CONTEXT = 'shadow'
$env:YHWH_HANDOFF_BUDGET = '{"unit":"utf8-bytes","window":48000,"system":4096,"tools":4096,"pending":2048,"authorization":1024,"output":8192,"overhead":256,"optional":4096,"roles":{"Chochmah":{"window":36000,"optional":2048},"Netzach":{"output":10240},"Geburah":{"optional":0}}}'
```

- The [budget module](../payload/pi-dispatch/scripts/handoff-budget.mjs) takes the smaller global and role window, then subtracts reserves for system, tools, pending input, authorization, output and framing. `roles` can set `window`, `output` and `optional` independently. `optional` caps the cost of recoverable references above the required input. Specify each reserve explicitly. `overhead` defaults to 0. The environment accepts only a static UTF-8 byte policy of at most 8,192 bytes. An invalid policy stops trial gateway startup.
- Host code can pass `handoffBudget` with `unit: 'tokens'` and a trusted synchronous `countTokens(text)`. Pi measures the complete user input, including editor and resolved check instructions. Claude review packets are measured verbatim. Reserve tool schemas, system prefixes and output separately. Bytes cannot substitute for provider token counts. A dictionary must also save measured units.
- `shadow` keeps the original input and only reports overruns. `compact` tries reversible deduplication then drops whole recoverable references if needed. The order is old tool output, consumed history, lower-ranked memory, Git references, then recoverable summaries. The gateway marks only Git and memory rows generated during this request. Task text cannot declare rows optional. Preserve existing evidence, goals, permissions, prohibitions, failures, unverified checks and review material. `off` prevents compaction and eviction. An explicit budget still checks the original packet.
- `phaseTimings.handoffContext.budget` reports `original`, `required`, `projected`, `chosen`, `overBy` and `projectedOverBy` without content. Enforcing modes return `HANDOFF_BUDGET_UNMEASURED` or `HANDOFF_BUDGET_EXCEEDED` before model execution if measurement fails or required material exceeds the window. Fix the counter or split the work while preserving all evidence. Unset the budget to restore previous admission behavior.

## Independent development and CI checks

Routine dispatch, handoffs, installation and ordinary tests need neither Lean nor Lake. These checks run in the source checkout. Obtain the standalone [Lean 4.36.0 distribution](https://github.com/leanprover/lean4/releases/tag/v4.36.0), then run the following from the repository root. The driver compiles in a temporary directory, cleans up and never downloads dependencies. If the standalone toolchain is outside `PATH`, pass the absolute path to its `bin/lean` or `bin/lean.exe` as the final argument to `node proofs/check.mjs`.

```powershell
node proofs/check.mjs
node --test payload/pi-dispatch/tests/handoff-isolation.test.mjs
node payload/pi-dispatch/tests/handoff-performance.mjs --budget
```

### Formal model and implementation comparison

- `proofs/Handoff.lean` proves retention of required fields and dependencies, idempotent receipts, checkpoint boundaries, pinned originals and late suffixes, all-source authorization for normalized path segments, dictionary round trips and both window limits. Run `lean -DwarningAsError=true proofs/Handoff.lean` for this step alone. The model assumes correct dependencies, measurements, authorization and receipts from the host.
- `proofs/Replay.lean` inspects theorem dependencies in the compiled module. It rejects project axioms and transitive dependencies on `sorryAx`. `proofs/check.mjs` verifies the compiler version, checks 16 named theorems and compares 834 cases. For journals of length 0 through 6, it checks visible originals and pending suffixes before and after restart across 769 combinations of pins and frozen positions, plus 42 acknowledgement sequences. `proofs/vectors.json` supplies both implementations with 8 byte budgets, 10 path scopes and 5 dictionary layouts.
- The assertions cover the structural model and these finite comparisons. Path normalization, actual access, source freshness, summary truth and external execution still require independent verification. Runtime grammar tests also use `tests/fixture-scope-vectors.json`. Receipts and trusted heads come from test fixtures.
- The [isolation test](../payload/pi-dispatch/tests/handoff-isolation.test.mjs) starts a temporary Node process with an empty `PATH`, denies proof directory reads and child processes and records launch attempts before importing the runtime. It compiles 36 real Pi inputs and 6 Claude review packets and exercises an incremental checkpoint. Zero launch attempts are required. The test sends no model requests.

### Performance regression

The [prompt benchmark](../payload/pi-dispatch/tests/handoff-performance.mjs) times only `prepareRoleWorkerTaskPrompt`. It rotates `off`, `shadow` and `compact` on identical inputs. `--budget` runs with and without a static byte policy and reports the difference in P50. Cases cover one archived result, two repeated implementation and observation fixtures, a 121,643-byte size comparison and two 130,560-byte fixtures with repeated and unique evidence. Sizes refer to sanitized ledger projections. Separate tests accept exactly 128 KiB of original evidence and reject one byte more.

Each combination gets 30 warmups and three blocks of 120 observations. JSON includes environment, count, P50, P95, per-block P95 and selected bytes. Timings include garbage collection and scheduling noise, excluding setup, test assertions, source fingerprints, retrieval, models and Lean. CI warns only when at least two block P95s exceed 5 ms. On stable hardware, add `--enforce` for a nonzero timing exit. Semantic mismatches always fail. The initial 5 ms target applies to single-machine prompt compilation only. Keep Node version, hardware and load comparable.

The [memory benchmark](../payload/pi-dispatch/tests/handoff-memory-performance.mjs) uses a temporary Git repository. It reports two-file fingerprinting, first and warm embedding, vector lookup including source checks and index reuse separately. First use includes local model loading when enabled. OS file caches are not flushed. Unchanged entries must reuse all 12 passages. Editing one should re-encode only that passage. Lookup already includes the relevant checks and encoding, so do not add these times together. Provider latency stays null because there are no external model calls.

```powershell
node payload/pi-dispatch/tests/handoff-memory-performance.mjs
# Optional new process after configuring the offline E5 assets and dependency
node payload/pi-dispatch/tests/handoff-memory-performance.mjs --e5
```

### Continuous integration

`.github/workflows/handoff.yml` uses the same [path filters](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#onpushpull_requestpull_request_targetpathspaths-ignore) for pushes to main and pull requests covering proofs, protocols, prompts, role budgets, permissions, retrieval and shared fixtures. Manual runs are supported. Both jobs use Node 22.23.1. The formal job downloads and checks the pinned Linux toolchain by SHA-256 before offline verification. The prompt job runs isolation and timing checks before installing project dependencies, writes a summary, retains JSON for seven days, then installs locked dependencies and runs integration tests. The existing Windows workflow runs separately. Local reproduction cannot establish a hosted CI result.

## Reproducible checks and further rollout

```powershell
Set-Location ./payload/pi-dispatch
node --test --test-concurrency=1 tests/handoff-context.test.mjs tests/handoff-budget.test.mjs tests/handoff-checkpoint.test.mjs tests/context-host-budget.test.mjs tests/context-host-memory.test.mjs tests/context-integration.test.mjs tests/vector-memory.test.mjs tests/vector-memory-gateway.test.mjs tests/vector-memory-consistency.test.mjs
node tests/handoff-context-benchmark.mjs
# Optional host dependency js-tiktoken@1.0.21
node tests/handoff-context-benchmark.mjs --tokens
node --test tests/handoff-budget-tokens.mjs
# Optional temporary SQLite database
node --test tests/handoff-checkpoint-sqlite.mjs
# Optional local E5 assets and Transformers.js
node --test tests/vector-memory-e5.mjs
```

The optional SQLite exercise runs in a temporary directory and needs a Node version with `node:sqlite`. Four processes compete for the initial reservation, a proven non-delivery retry and a late event. Each round checks that only one claimant receives the message body for sending. The gateway does not require SQLite.

These [eight offline replays](../payload/pi-dispatch/tests/handoff-context-benchmark.mjs) compare the same packet assembly with each setting. The first uses an archived Chesed result inside a reconstructed task and v2 contract. All others are synthetic. `o200k_base` provides a common estimate. Actual provider usage and production savings remain unmeasured.

| Sample | UTF-8 bytes before → selected | Estimated tokens before → selected |
| --- | ---: | ---: |
| Archived implementation | 7,048 → 7,048 | 1,605 → 1,605 |
| Short | 5,370 → 5,370 | 1,292 → 1,292 |
| Marginal | 5,876 → 5,876 | 1,410 → 1,410 |
| Padding | 7,620 → 7,620 | 1,372 → 1,372 |
| Divider | 7,220 → 7,220 | 1,374 → 1,374 |
| Repeated implementation | 14,892 → 8,158 | 4,870 → 2,290 |
| Repeated observations | 12,705 → 8,284 | 4,031 → 2,328 |
| Repeated English | 6,360 → 6,025 | 1,480 → 1,444 |

The [offline E5 integration test](../payload/pi-dispatch/tests/vector-memory-e5.mjs) retrieved the expected English passage first for five relevant Chinese queries over five synthetic entries. Two unrelated queries returned no results. It also checked loading in a new process and worker component assembly. These threshold development cases require independent validation. A sparse stress run reused all 256 short records with no rewrite on second refresh and preserved the last good file on 8 MiB overflow.

After fixing the threshold we tried 10 other English records and 14 Chinese queries, also synthetic. Nine of ten relevant queries placed their target first, all ten included it in the top five and all four unrelated queries returned nothing. The ten relevant queries returned 18 candidates including eight non-targets. A patch baseline query ranked evidence freshness above frozen artifacts. Recipients still need to inspect the specific evidence and artifact revision. This small sample does not predict production quality.

### Rollout recommendations

Start with at least 30 authorized non-synthetic replays per supported path. Hold out queries for cross-language matches, near misses, absent answers and withdrawal. Require 100% preservation of critical fields, zero out-of-scope injection and zero unsupported upgrades. Compare accepted completion rate, actual input and cached tokens, Recall@5, false positives on unanswerable queries, repeated tool calls, P50 and P95 latency. Reconsider defaults only if savings exceed retrieval and summarization costs without a quality loss.

# Scope Planner

[简体中文](scope-planner.md) · [Back to YHWH](../README.en.md)

Four tasks are ready. API owns the whole `src/api/**` tree. Types needs to edit `src/api/types.ts`. Which task should wait?

## Try a handoff

1. Download [scope-planner.html](scope-planner.html) and open the local file in a modern browser. The GitHub file view shows source code. Use the download button at the top right. No Pi installation, model, or network connection is required. Append `#zh` or `#en` to the local URL to select a language.
2. The example puts API, Web, and Docs in the first batch. Types waits for API to stop writing. If API only edits routes, click **Try limiting API to routes.ts**. All four tasks now fit in one batch because their writes no longer overlap. Only narrow a scope if it still covers the work.
3. Click **Load example**, then move Types up twice. Types now goes first and API moves to batch two. Use the eye to mark a task read-only. The page holds its old paths in memory so you can restore them with another click. A read-only task may still need to wait for input.
4. Enter one relative path per line. **Handoff notes** previews Markdown you can copy or download as `yhwh-handoff.md`. **Save plan** downloads an importable `yhwh-plan.json`. **View result JSON** lets you copy or download the report as `yhwh-result.json`. You cannot import that report as a plan.

The page processes data locally. Save before reloading, as this restores the example. Review task names and paths before sharing. A saved read-only task has `[]` as its scope. Its previous paths stay out of the file.

## Plan format

Save the following as `yhwh-plan.json` to reproduce the initial example.

```json
{
  "caseSensitive": false,
  "tasks": [
    { "name": "API",   "writeScope": ["src/api/**"] },
    { "name": "Web",   "writeScope": ["src/web/**"] },
    { "name": "Types", "writeScope": ["src/api/types.ts"] },
    { "name": "Docs",  "writeScope": ["docs/**"] }
  ]
}
```

- Use UTF-8 JSON up to 256 KiB. The only top-level fields are the required `tasks` list and the optional boolean `caseSensitive`. List 1–32 tasks in priority order.
- Each task requires exactly `name` and `writeScope`. Names must be 1–64 units long with no surrounding whitespace. The planner always checks name uniqueness after Unicode NFC normalization and lowercasing, regardless of the path setting.
- `writeScope` is an array of up to 32 paths. Use `[]` explicitly for no writes. Missing scopes, blank lines, and duplicate paths within a task are errors. A bare `src` matches only that exact path. Use `src/**` for the directory and its descendants. It will not match `src-old/a.ts`.
- A path can have up to 500 units and 64 segments. Lengths use UTF-16 code units. Use workspace-relative paths separated by `/`. Only a terminal `/**` is supported. Drive letters, backslashes, absolute paths, empty segments, `.`, `..`, version control directories, and control characters are invalid. The planner also rejects certain device names, punctuation, and segments ending in a dot or space for portability.
- Paths are normalized to NFC and lowercased by default. Enable `caseSensitive` only when the workspace distinguishes case. Equal paths, directories and their descendants, and intersecting directory trees overlap. The planner does not resolve symbolic links or probe the filesystem.

## Command line and CI

Run at the repository root with Node.js 22 or later. No npm packages are required. The last line demonstrates standard input in a POSIX shell.

```sh
node payload/pi-dispatch/scripts/plan-scopes.mjs --demo
node payload/pi-dispatch/scripts/plan-scopes.mjs yhwh-plan.json
node payload/pi-dispatch/scripts/plan-scopes.mjs --check yhwh-plan.json
node payload/pi-dispatch/scripts/plan-scopes.mjs --check - < yhwh-plan.json
```

Standard output is JSON with `version: 1`, `advisory: true`, `caseSensitive`, ordered `batches`, and `conflicts`. Each conflicting pair reports its first matching paths only (`first`, `second`, `firstPath`, `secondPath`). A task joins the earliest batch after all its earlier conflicting writers. If A overlaps B and B overlaps C, the input order A, B, C requires three batches even when A and C are disjoint.

| Condition | Default | With `--check` |
| --- | ---: | ---: |
| Valid, no overlaps | 0 | 0 |
| Valid, overlaps found | 0 | 2 |
| File, format, or argument error | 1 | 1 |

Diagnostics go to standard error. When provided, `row` identifies the task and `line` identifies a path within that task. Both start at 1.

If all writes must start together, add this step to a CI job with the repository checked out, Node.js installed, and a plan file available. The example above exits with `2`. For planned handoffs, omit `--check` and review the suggested batches.

```yaml
- name: Check proposed parallel writes
  run: node payload/pi-dispatch/scripts/plan-scopes.mjs --check yhwh-plan.json
```

## Using the suggestion

The planner only compares declared write paths in one workspace. It never scans the repository, grants permission, takes locks, or dispatches work. It cannot infer read dependencies, generated files, or shared external outputs. The primary agent must confirm actual scopes, check that previous writers and their processes have stopped, and verify host authorization and [worker enforcement](worker-enforcement.en.md). A plan JSON file cannot be submitted directly as a Pi task.

After editing the [planner logic](../payload/pi-dispatch/scripts/scope-planner.mjs) or [mark](../.readme-assets/mark.svg), maintainers can refresh the standalone page with `node install/Sync-ScopePlanner.mjs`. Then run `node install/Sync-ScopePlanner.mjs --check` and `node --test payload/pi-dispatch/tests/scope-planner.test.mjs`.

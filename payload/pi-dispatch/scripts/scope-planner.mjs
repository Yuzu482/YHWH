// SPDX-License-Identifier: Apache-2.0
// Pure planning for a single workspace. Embedded verbatim in the standalone HTML.
// Keep host imports, filesystem checks and dispatch outside this module.
export const MAX_TASKS = 32;
export const MAX_PATHS = 32;
export const MAX_BYTES = 256 * 1024;

export function examplePlan() {
  return { caseSensitive: false, tasks: [
    { name: 'API', writeScope: ['src/api/**'] },
    { name: 'Web', writeScope: ['src/web/**'] },
    { name: 'Types', writeScope: ['src/api/types.ts'] },
    { name: 'Docs', writeScope: ['docs/**'] },
  ] };
}

function invalid(code, row, line) {
  throw Object.assign(new Error(code), { code, row, line });
}

function record(value, fields) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).every(k => fields.includes(k));
}

const hidden = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

function pathEntry(raw, sensitive, row, line) {
  if (typeof raw !== 'string' || raw.length > 500 || raw !== raw.trim() || hidden.test(raw))
    invalid('invalid_path', row, line);
  const tree = raw.endsWith('/**');
  const name = (tree ? raw.slice(0, -3) : raw).normalize('NFC');
  const parts = name.split('/');
  if (parts.length > 64 || /[\\:*?\[\]{}"<>|]/.test(name) ||
      parts.some(s => !s || /[. ]$/.test(s) || /^(?:\.git|\.svn|\.hg)$/i.test(s) ||
        /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s)))
    invalid('invalid_path', row, line);
  return { raw, tree, key: sensitive ? name : name.toLowerCase() };
}

function overlaps(a, b) {
  return a.key === b.key || (a.tree && b.key.startsWith(a.key + '/'))
    || (b.tree && a.key.startsWith(b.key + '/'));
}

export function planScopes(input) {
  if (!record(input, ['caseSensitive', 'tasks']) ||
      (Object.hasOwn(input, 'caseSensitive') && typeof input.caseSensitive !== 'boolean'))
    invalid('invalid_plan');
  const { tasks, caseSensitive = false } = input;
  if (!Array.isArray(tasks) || !tasks.length || tasks.length > MAX_TASKS) invalid('task_count');
  const names = new Set();
  const scopes = Array.from(tasks, (task, i) => {
    const row = i + 1;
    if (!record(task, ['name', 'writeScope'])) invalid('invalid_task', row);
    const { name, writeScope } = task;
    if (typeof name !== 'string' || !name || name.length > 64 || hidden.test(name) || name.trim() !== name)
      invalid('invalid_name', row);
    const key = name.normalize('NFC').toLowerCase();
    if (names.has(key)) invalid('duplicate_name', row);
    names.add(key);
    // Only an explicit empty list means no writes. Missing scopes are errors.
    if (!Array.isArray(writeScope) || writeScope.length > MAX_PATHS) invalid('invalid_scope', row);
    const seen = new Set();
    return Array.from(writeScope, (path, j) => {
      const item = pathEntry(path, caseSensitive, row, j + 1);
      const id = (item.tree ? 'tree:' : 'file:') + item.key;
      if (seen.has(id)) invalid('duplicate_path', row, j + 1);
      seen.add(id);
      return item;
    });
  });
  if (new TextEncoder().encode(JSON.stringify(input)).length > MAX_BYTES) invalid('plan_too_large');

  const conflicts = [], batches = [], assigned = [];
  // Earlier conflicting tasks must finish first, including transitive chains.
  for (let i = 0; i < tasks.length; i++) {
    let batch = 0;
    for (let j = 0; j < i; j++) {
      // One deterministic witness per task pair keeps the report bounded.
      for (const left of scopes[j]) {
        const right = scopes[i].find(path => overlaps(left, path));
        if (!right) continue;
        conflicts.push({ first: tasks[j].name, second: tasks[i].name,
          firstPath: left.raw, secondPath: right.raw });
        batch = Math.max(batch, assigned[j] + 1);
        break;
      }
    }
    assigned.push(batch);
    (batches[batch] ??= []).push(tasks[i].name);
  }
  return { version: 1, advisory: true, caseSensitive, batches, conflicts };
}

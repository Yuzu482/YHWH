// Embed the dependency-free planner and brand mark for offline use from file://.
import { readFileSync, writeFileSync } from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const file = '../docs/scope-planner.html';
const original = read(file);
let html = original;
for (const [start, end, source] of [
  ['// BEGIN scope-planner.mjs', '// END scope-planner.mjs', '../payload/pi-dispatch/scripts/scope-planner.mjs'],
  ['<!-- BEGIN mark -->', '<!-- END mark -->', '../.readme-assets/mark.svg'],
]) {
  const first = html.indexOf(start), last = html.indexOf(end);
  if (first < 0 || first >= last || html.lastIndexOf(start) !== first || html.lastIndexOf(end) !== last)
    throw Error('Missing or repeated marker: ' + start);
  html = html.slice(0,first + start.length) + '\n' + read(source).trimEnd() + '\n' + html.slice(last);
}
if (process.argv.length === 3 && process.argv[2] === '--check') {
  if (original !== html) throw Error('Run node install/Sync-ScopePlanner.mjs to refresh the standalone page.');
} else if (process.argv.length !== 2) throw Error('Usage: node install/Sync-ScopePlanner.mjs [--check]');
else if (original !== html) writeFileSync(new URL(file, import.meta.url), html);

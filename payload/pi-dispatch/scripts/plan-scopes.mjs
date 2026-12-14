// SPDX-License-Identifier: Apache-2.0
import { createReadStream } from 'node:fs';
import { MAX_BYTES, examplePlan, planScopes } from './scope-planner.mjs';

const usage = 'Usage: node plan-scopes.mjs [--check] <plan.json | - | --demo>';
async function readPlan(file) {
  const chunks = [];
  let size = 0;
  for await (const chunk of file === '-' ? process.stdin : createReadStream(file)) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error('plan_too_large');
    chunks.push(chunk);
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
}

const args = process.argv.slice(2);
const check = args[0] === '--check';
if (check) args.shift();
const [file] = args;
if (args.length === 1 && file === '--help') {
  console.log(usage + '\n--check exits 2 for overlaps. Invalid input exits 1. No tasks are executed.');
} else if (args.length !== 1 || !file || (file.startsWith('-') && !['-', '--demo'].includes(file))) {
  console.error(usage);
  process.exitCode = 1;
} else {
  try {
    const result = planScopes(file === '--demo' ? examplePlan() : await readPlan(file));
    console.log(JSON.stringify(result, null, 2));
    if (check && result.conflicts.length) process.exitCode = 2;
  } catch (error) {
    // Avoid echoing file contents, JSON fragments or machine-specific paths.
    const code = error.message === 'plan_too_large' ? error.message :
      error instanceof SyntaxError ? 'invalid_json' :
      error.code && error.message === error.code ? error.code : 'cannot_read_plan';
    console.error(JSON.stringify({ error: code, row: error.row, line: error.line }));
    process.exitCode = 1;
  }
}

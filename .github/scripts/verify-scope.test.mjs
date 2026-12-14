// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import { checkReadme, docsOnly } from './verify-scope.mjs';

const pr = { GITHUB_EVENT_NAME: 'pull_request', PR_BASE: 'base', PR_HEAD: 'tip' };
const changed = (...files) => (...args) => {
  if (args[0] === 'show') return 'base tip\n';
  assert.deepEqual(args, ['diff', '--name-only', '--no-renames', '-z', 'base', 'HEAD', '--']);
  return files.join('\0') + '\0';
};

test('only known documentation paths qualify for the short PR check', () => {
  const docs = ['README.md', 'README.en.md', '.readme-assets/hero.svg',
    '.readme-assets/preview.png', 'docs/中文 notes.md', 'docs/sub/notes.md'];
  assert.equal(docsOnly(pr, changed(...docs)), true);
  for (const source of ['install/test.ps1', 'payload/app.js', 'docs/scope-planner.html',
    'docs/history-evidence.json', '.github/workflows/verify.yml', 'templates/AGENTS.md',
    '.readme-assets/app.js', 'README.md\ncode.js', 'unknown']) {
    assert.equal(docsOnly(pr, changed(...docs, source)), false, source);
  }
  assert.equal(docsOnly(pr, changed(...Array(301).fill('docs/a.md'), 'app.js')), false);
});

test('no shortcuts for pushes, manual builds or an uncertain diff', () => {
  const docs = changed('README.md');
  for (const GITHUB_EVENT_NAME of ['push', 'workflow_dispatch']) {
    assert.equal(docsOnly({ ...pr, GITHUB_EVENT_NAME }, docs), false);
  }
  assert.equal(docsOnly({ ...pr, PR_HEAD: 'other' }, docs), false);
  assert.equal(docsOnly({ ...pr, PR_BASE: '' }, docs), false);
  assert.equal(docsOnly(pr, changed()), false);
  assert.equal(docsOnly(pr, () => { throw Error('missing merge parent'); }), false);
});

test('language buttons, local links and mobile image targets must exist', () => {
  const files = new Set(['README.md', 'README.en.md', '.readme-assets/zh.svg', '.readme-assets/en.svg']);
  const text = '# Title\n\n[![中文](.readme-assets/zh.svg)](README.md) [![English](.readme-assets/en.svg)](README.en.md)';
  const check = t => checkReadme('README.md', t, files);
  check(text);
  assert.throws(() => check(text.replace('README.en.md', 'README.md')), /needs a link/);
  assert.throws(() => check(text + '\n[guide](docs/missing.md#chapter)'), /missing file/);
  assert.throws(() => check(text + '\n<source srcset="https://raw.githubusercontent.com/Yuzu482/YHWH/main/missing.png">'), /missing file/);
});

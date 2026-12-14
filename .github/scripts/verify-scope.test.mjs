// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { checkReadme, verificationMode } from './verify-scope.mjs';

const pr = { GITHUB_EVENT_NAME: 'pull_request', PR_BASE: 'base', PR_HEAD: 'tip' };
const changed = (...files) => (...args) => {
  if (args[0] === 'show') return 'base tip\n';
  assert.deepEqual(args, ['diff', '--name-only', '--no-renames', '-z', 'base', 'HEAD', '--']);
  return files.join('\0') + '\0';
};

test('documentation scope excludes mixed and unknown changes', () => {
  const docs = ['README.md', 'README.en.md', '.readme-assets/hero.svg',
    '.readme-assets/preview.png', 'docs/中文 notes.md', 'docs/sub/notes.md'];
  assert.equal(verificationMode(pr, changed(...docs)), 'docs');
  for (const source of ['install/test.ps1', 'payload/app.js', 'docs/scope-planner.html',
    'docs/history-evidence.json', '.github/workflows/verify.yml', 'templates/AGENTS.md',
    '.readme-assets/app.js', 'README.md\ncode.js', 'unknown']) {
    assert.equal(verificationMode(pr, changed(...docs, source)), 'full', source);
  }
  assert.equal(verificationMode(pr, changed(...Array(301).fill('docs/a.md'), 'app.js')), 'full');
});

test('no shortcuts for pushes, manual builds or an uncertain diff', () => {
  const docs = changed('README.md');
  for (const GITHUB_EVENT_NAME of ['push', 'workflow_dispatch']) {
    assert.equal(verificationMode({ ...pr, GITHUB_EVENT_NAME }, docs), 'full');
  }
  assert.equal(verificationMode({ ...pr, PR_HEAD: 'other' }, docs), 'full');
  assert.equal(verificationMode({ ...pr, PR_BASE: '' }, docs), 'full');
  assert.equal(verificationMode(pr, changed()), 'full');
  assert.equal(verificationMode(pr, () => { throw Error('missing merge parent'); }), 'full');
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

test('CI maintenance has a dedicated check and cannot include product code', () => {
  const ci = ['.github/workflows/verify.yml', '.github/scripts/verify-scope.mjs',
    '.github/scripts/verify-scope.test.mjs', 'docs/workflow-operations.md'];
  assert.equal(verificationMode(pr, changed(...ci)), 'ci');
  assert.equal(verificationMode(pr, changed(ci[0])), 'ci');
  assert.equal(verificationMode(pr, changed(ci[3])), 'docs');
  for (const other of ['.github/workflows/other.yml', 'install/Install-PiKether.ps1',
    'payload/pi-dispatch/scripts/gateway.mjs', 'portable.manifest.json', 'README.md']) {
    assert.equal(verificationMode(pr, changed(...ci, other)), 'full', other);
  }
  assert.equal(verificationMode({ ...pr, GITHUB_EVENT_NAME: 'workflow_dispatch' }, changed(...ci)), 'full');
});

test('main filters rebuild release inputs without suppressing required PR checks', () => {
  const yaml = readFileSync(new URL('../workflows/verify.yml', import.meta.url), 'utf8');
  const triggers = yaml.split('permissions:')[0];
  const [push, pull] = triggers.split('  pull_request:');
  assert.match(push, /push:\s+branches: \[main\]/);
  assert.match(pull, /branches: \[main\]/);
  assert.match(pull, /ready_for_review/);
  assert.match(pull, /workflow_dispatch:/);
  assert.doesNotMatch(pull, /paths(?:-ignore)?:/);
  assert.match(yaml, /jobs:\s+windows:/);
  const patterns = Array.from(push.matchAll(/^ +- '([^']+)'/gm), match => match[1]);
  function rebuild(path) {
    let include = false;
    for (const pattern of patterns) {
      if (posix.matchesGlob(path, pattern.replace(/^!/, ''))) include = !pattern.startsWith('!');
    }
    return include;
  }
  for (const path of ['portable.manifest.json', 'Build-Release.ps1', 'Install.cmd',
    'install/provision-wsl.sh', 'payload/pi-dispatch/package-lock.json', 'licenses/test.txt']) {
    assert.equal(rebuild(path), true, path);
  }
  for (const path of ['README.md', '.github/workflows/verify.yml', 'docs/workflow-operations.md',
    'install/Sync-ScopePlanner.mjs', 'payload/pi-dispatch/scripts/dispatch.mjs']) {
    assert.equal(rebuild(path), false, path);
  }
});

// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const documentation = /^(?:README(?:\.en)?\.md|\.readme-assets\/[^/]+\.(?:png|svg)|docs\/.+\.md)$/;

// Restrict the CI path to this workflow, its selector, tests and operating guide.
const ciFiles = new Set([
  '.github/workflows/verify.yml',
  '.github/scripts/verify-scope.mjs',
  '.github/scripts/verify-scope.test.mjs',
  'docs/workflow-operations.md',
]);

export function verificationMode({ GITHUB_EVENT_NAME, PR_BASE, PR_HEAD }, run = git) {
  if (GITHUB_EVENT_NAME !== 'pull_request' || !PR_BASE || !PR_HEAD) return 'full';
  try {
    // Compare the exact merge tree being tested, including every file. Keep
    // both sides of renames so moving code into docs still runs the suite.
    const parents = run('show', '-s', '--format=%P', 'HEAD').trim();
    if (parents !== PR_BASE + ' ' + PR_HEAD) return 'full';
    const paths = run('diff', '--name-only', '--no-renames', '-z', PR_BASE, 'HEAD', '--')
      .split('\0').filter(Boolean);
    if (!paths.length) return 'full';
    if (paths.every(path => documentation.test(path))) return 'docs';
    if (paths.every(path => ciFiles.has(path))) return 'ci';
    return 'full';
  } catch {
    return 'full';
  }
}

export function checkReadme(name, text, files) {
  const [title, navigation] = text.trim().split(/\r?\n\s*\r?\n/);
  assert.match(title, /^# /, name);
  for (const [language, target] of [['zh', 'README.md'], ['en', 'README.en.md']]) {
    assert.ok(navigation?.includes('(.readme-assets/' + language + '.svg)](' + target + ')'),
      name + ' needs a link to ' + target);
  }
  // Check tracked paths with their exact case, including mobile <picture>
  // sources. Do not fetch arbitrary URLs from pull requests.
  for (const [, markdown, html] of text.matchAll(/\]\(([^)]+)\)|\b(?:srcset|src|href)="([^"]+)"/g)) {
    const path = (markdown || html).split(/[?#]/)[0]
      .replace(/^https:\/\/raw\.githubusercontent\.com\/Yuzu482\/YHWH\/main\//, '')
      .replace(/^\.\//, '');
    if (!path || /^(https?:|mailto:)/.test(path)) continue;
    assert.ok(files.has(path), name + ' references a missing file: ' + path);
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const tracked = new Set(git('ls-files', '-z').split('\0'));
  for (const name of ['README.md', 'README.en.md']) {
    checkReadme(name, readFileSync(name, 'utf8'), tracked);
  }
  const mode = verificationMode(process.env);
  console.log('Windows verification mode: ' + mode);
  if (process.env.GITHUB_OUTPUT) {
    const fast = mode === 'docs' || mode === 'ci';
    appendFileSync(process.env.GITHUB_OUTPUT, 'mode=' + mode + '\nfast=' + fast + '\n');
  }
}

// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const documentation = /^(?:README(?:\.en)?\.md|\.readme-assets\/[^/]+\.(?:png|svg)|docs\/.+\.md)$/;

export function docsOnly({ GITHUB_EVENT_NAME, PR_BASE, PR_HEAD }, run = git) {
  if (GITHUB_EVENT_NAME !== 'pull_request' || !PR_BASE || !PR_HEAD) return false;
  try {
    // Compare the exact merge tree being tested, including every file. Keep
    // both sides of renames so moving code into docs still runs the suite.
    const parents = run('show', '-s', '--format=%P', 'HEAD').trim();
    if (parents !== PR_BASE + ' ' + PR_HEAD) return false;
    const paths = run('diff', '--name-only', '--no-renames', '-z', PR_BASE, 'HEAD', '--')
      .split('\0').filter(Boolean);
    return paths.length > 0 && paths.every(path => documentation.test(path));
  } catch {
    return false;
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
  const light = docsOnly(process.env);
  console.log(light ? 'Docs-only PR. Checking planner examples.' : 'Full verification selected.');
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'docs_only=' + light + '\n');
}

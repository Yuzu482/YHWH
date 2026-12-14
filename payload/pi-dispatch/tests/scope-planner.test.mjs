import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MAX_BYTES, examplePlan, planScopes } from '../scripts/scope-planner.mjs';
import { compileWriteScope } from '../extensions/write-scope-guard.js';
import { scopesOverlap } from '../extensions/write-scope-locks.js';

const task = (name, ...writeScope) => ({ name, writeScope });
const cli = fileURLToPath(new URL('../scripts/plan-scopes.mjs', import.meta.url));
const run = (args, input = '') => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', input, timeout: 10000 });

test('demo separates the overlapping writers and narrowing the scope reunites them', () => {
  const sample = examplePlan(), before = structuredClone(sample);
  const result = planScopes(sample);
  assert.deepEqual(sample, before);
  assert.deepEqual(result.batches, [['API', 'Web', 'Docs'], ['Types']]);
  assert.deepEqual(result.conflicts, [{first:'API',second:'Types',firstPath:'src/api/**',secondPath:'src/api/types.ts'}]);
  assert.equal(result.advisory, true);
  sample.tasks[0].writeScope = ['src/api/routes.ts'];
  assert.deepEqual(planScopes(sample).batches, [['API', 'Web', 'Types', 'Docs']]);
});

test('transitive conflicts keep input precedence while independent and read-only tasks start early', () => {
  const tasks = [task('A','a','b'), task('B','a','b','d/**'), task('C','d/e'), task('D'), task('E','dir/**')];
  const result = planScopes({ tasks });
  assert.deepEqual(result.batches, [['A','D','E'],['B'],['C']]);
  assert.equal(result.conflicts.length, 2);
  assert.equal(result.conflicts[0].firstPath, 'a');
  assert.deepEqual(planScopes({tasks:[...tasks].reverse()}).batches, [['E','D','C'],['B'],['A']]);
});

test('the planner agrees with Pi overlap rules for files, trees and component boundaries', () => {
  const paths = ['src','src/**','src/main.ts','src/ui/**','src/ui/index.ts','src-ui/**','read me.md','文档/目录/**','文档/目录/一'];
  const asLock = value => {
    const [item] = compileWriteScope([value]);
    return { ...item, path: join('root', item.path) };
  };
  for (const a of paths) for (const b of paths) {
    const r = planScopes({tasks:[task('A',a),task('B',b)],caseSensitive:true});
    assert.equal(r.batches.length === 2, scopesOverlap(asLock(a),asLock(b)), a + ' / ' + b);
  }
});

test('case handling is explicit and Unicode is compared in NFC', () => {
  const tasks = [task('A','File.ts'),task('B','file.ts'),task('C','café'), task('D','cafe\u0301')];
  assert.equal(planScopes({tasks}).conflicts.length,2);
  assert.equal(planScopes({tasks,caseSensitive:true}).conflicts.length,1);
  assert.throws(()=>planScopes({tasks:[task('A','A','a')]}),{code:'duplicate_path',row:1,line:2});
});

test('invalid input never silently becomes an empty or read-only plan', () => {
  for (const input of [null, [], {}, {tasks:[]}, {tasks:[task('a')],caseSensitive:'false'},
    {tasks:[task('a')],extra:1}, {tasks:[{name:'a'}]}, {tasks:[{name:'a',writeScope:null}]},
    {tasks:[{...task('a'),dependencies:['b']}]}, {tasks:[task('')]}, {tasks:[task('a'),task('A')]},
    {tasks:Array.from({length:33},(_,i)=>task(String(i)))}, {tasks:[task('a',...Array(33).fill('x'))]}])
    assert.throws(()=>planScopes(input));
  for (const p of ['', ' ', null, '/a','D:/dir','../a','a/./b','x//y','x\\y','x/','**','a/*.ts','a/**/b','.git/config',
    'x\nfoo', 'a\u202eb','a\u0000b','x'.repeat(501),'a/aux.txt','dir./a'])
    assert.throws(()=>planScopes({tasks:[task('ok'),task('bad','a',p)]}),{code:'invalid_path',row:2,line:2});
});

test('all conflicts can be reconstructed from the reported batches without repeated tasks', () => {
  const tasks = Array.from({length:32},(_,i)=>task('W'+i,'shared/**','other/'+i));
  const result = planScopes({tasks});
  assert.equal(result.batches.length,32);
  assert.equal(result.conflicts.length,496);
  assert.deepEqual(result.batches.flat(),tasks.map(t=>t.name));
});

test('UTF-8 bytes, path depth, and task size have explicit boundaries', () => {
  const path = Array(64).fill('x').join('/');
  const paths = Array.from({ length: 32 }, (_, i) => path + i);
  const valid = { tasks: [task('x'.repeat(64), ...paths)] };
  assert.equal(planScopes(valid).batches[0].length, 1);
  assert.throws(() => planScopes({ tasks: [task('x', path + '/y')] }), { code: 'invalid_path' });
  assert.throws(() => planScopes({ tasks: [task('x'.repeat(65))] }), { code: 'invalid_name' });
  const long = Array.from({ length: 32 }, (_, i) => '册'.repeat(490) + i);
  const large = { tasks: Array.from({ length: 6 }, (_, i) => task(String(i), ...long)) };
  assert.ok(JSON.stringify(large).length < MAX_BYTES);
  assert.throws(() => planScopes(large), { code: 'plan_too_large' });
});

test('an explicit read-only plan is valid and an exact path does not claim a subtree', () => {
  const input = { tasks: [task('Read'), task('Exact', 'src'), task('Child', 'src/a'), task('Tree', 'src/**')] };
  const { batches, conflicts } = planScopes(input);
  assert.deepEqual(batches, [['Read', 'Exact', 'Child'], ['Tree']]);
  assert.deepEqual(conflicts.map(c => c.first), ['Exact', 'Child']);
  const stdout = run(['--check', '-'], JSON.stringify({ tasks: [task('Read')] }));
  assert.equal(stdout.status, 0);
  assert.deepEqual(JSON.parse(stdout.stdout).batches, [['Read']]);
});

test('CLI handles demo, files and stdin, with distinct check and input exit codes', t => {
  const dir = mkdtempSync(join(tmpdir(),'scope plan '));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file = join(dir,'计划.json');
  const data = JSON.stringify(examplePlan());
  writeFileSync(file,data);
  for (const args of [['--demo'],[file],['-']]) {
    const out = run(args,data);
    assert.equal(out.status,0,out.stderr);
    assert.deepEqual(JSON.parse(out.stdout),planScopes(examplePlan()));
  }
  assert.equal(run(['--check',file]).status,2);
  assert.equal(run(['--check','-'],JSON.stringify({tasks:[task('a')]})).status,0);
  for (const input of ['bad-json-content', 'x'.repeat(MAX_BYTES+1), Buffer.from([0xff]), '{}']) {
    const out=run(['-'],input);
    assert.equal(out.status,1);assert.equal(out.stdout,'');assert.doesNotMatch(out.stderr,/bad-json-content/);
  }
  assert.equal(run(['--demo','extra']).status,1);
  assert.equal(readFileSync(file,'utf8'),data);
});

test('the downloadable page embeds the tested module and local seal', () => {
  const page=readFileSync(new URL('../../../docs/scope-planner.html',import.meta.url),'utf8');
  const code=readFileSync(new URL('../scripts/scope-planner.mjs',import.meta.url),'utf8');
  assert.equal(page.split('// BEGIN scope-planner.mjs\n')[1]?.split('// END scope-planner.mjs')[0],code);
  const mark=readFileSync(new URL('../../../.readme-assets/mark.svg',import.meta.url),'utf8');
  assert.equal(page.split('<!-- BEGIN mark -->\n')[1]?.split('<!-- END mark -->')[0],mark);
  assert.doesNotMatch(page,/<script[^>]+src=|<link[^>]+href=["']https?:/i);
});

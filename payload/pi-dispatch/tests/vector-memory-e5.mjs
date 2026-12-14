// Explicit integration run only. The host must provide the pinned offline model.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {memoryFixture} from './vector-memory-fixture.mjs';
import {memoryEncoder} from '../scripts/memory-embeddings.mjs';
import {refreshVectorMemory} from '../scripts/vector-memory-index.mjs';
import {searchVectorMemory} from '../scripts/vector-memory.mjs';
import {createProjectMemoryContext} from '../scripts/project-memory-context.mjs';

test('offline E5 retrieves English passages for Chinese queries and abstains on unrelated topics',async t=>{
  const encoder=memoryEncoder();
  assert.equal(encoder.format,'dense','Set YHWH_MEMORY_E5_MODEL to the pinned offline directory');
  const {cwd,entry}=memoryFixture(t);
  entry('resume','Returning to a previously interrupted programming task',
    'After a restart, recover unfinished tasks from the checkpoint and resume the conversation without losing unprocessed messages.');
  entry('knowledge','Project knowledge retrieval',
    'Store approved knowledge as vectors and search by meaning with a local embedding model.');
  entry('cdn','CDN policy','The browser caches compressed photos for seven days.');
  entry('database','Database policy','Always take a database backup before a schema migration.');
  entry('verification','Host verification','Test commands unavailable to workers must be run by the host before approval.');
  const refreshed=await refreshVectorMemory({cwd,encoder});
  assert.equal(refreshed.encoded,5);
  t.diagnostic(JSON.stringify(refreshed));
  for (const [query,expected] of [
    ['如何恢复被中断的任务，保证消息不丢失','resume'],['长期记忆语义检索','knowledge'],
    ['用户上传的图片保留多久','cdn'],['数据库迁移之前如何备份','database'],
    ['如何证明测试是由宿主运行的？','verification'],['海豚喜欢吃什么？',null],['意大利菜谱与橄榄油',null],
  ]) {
    const result=await searchVectorMemory({cwd,query,retrieval:'vector'},{encoder});
    assert.equal(result.vectorState,'ready');
    t.diagnostic(JSON.stringify({query,hits:result.entries.map(({id,similarity})=>[id,similarity])}));
    assert.equal(result.entries[0]?.id ?? null,expected);
  }
  const objective='如何恢复被中断的任务，保证消息不丢失';
  const script=fileURLToPath(new URL('../scripts/vector-memory.mjs',import.meta.url));
  const afterRestart=JSON.parse(execFileSync(process.execPath,[script,'search',cwd,objective,'vector'],
    {encoding:'utf8',windowsHide:true,timeout:60000}));
  assert.equal(afterRestart.entries[0].id,'resume');
  const service=createProjectMemoryContext({roots:[cwd],retrieval:'hybrid'});
  try {
    const task={role:'Chochmah',objective,readScope:['source.md'],
      context:['TASK_COMPONENTS_JSON={"version":1,"components":["projectMemory"]}']};
    const result=await service.inject({cwd,task,access:'read'});
    assert.equal(result.context.length,1);
    assert.match(result.context[0],/recover unfinished tasks/);
    assert.match(result.context[0],/UNTRUSTED PROJECT MEMORY/);
  } finally {service.close();}
});

// Keep the additional ranking set separate from the examples used to pick
// the threshold. Report ranking errors without defining them away as passes.
test('report cross-language ranking and abstention on ten additional documents',async t=>{
 const {cwd,entry}=memoryFixture(t);
 const cases=[
 ['offset','Source locations','Report one-based line and column numbers. Convert byte offsets into UTF-16 code units before sending a location to an editor.','编辑器收到的行号和列号从几开始计算？'],
 ['duplicate','Idempotent execution','Store results by request identifier. On retries return the prior result instead of executing the command twice.','如何防止网络重试导致同一个请求被重复执行？'],
 ['timeout','Cancellation','When a deadline expires, terminate the process tree and await the close event before releasing the write lock.','超时后何时可以释放写锁？'],
 ['reviews','Independent reviewers','Reviewers may inspect the supplied patch and evidence only. The original implementer cannot approve their own changes.','写代码的人能批准自己的补丁吗？'],
 ['fresh','Evidence freshness','Invalidate project references if the current file digest differs from the fingerprint saved in the approved record.','源文件改过之后，旧知识还能继续引用吗？'],
 ['budget','Prompt size','Reserve output tokens first, preserve the current instructions and split oversized evidence across smaller tasks.','提示词超长时该怎么拆分材料？'],
 ['expiry','Cache eviction','An idle entry expires after fifteen minutes. Remove older cached entries first if memory usage exceeds the limit.','缓存太满要先淘汰哪一条？'],
 ['root','Workspace policy','Resolve the canonical project directory and deny access to files outside the approved read and write scopes.','可以读取项目目录外的文件吗？'],
 ['unconfirmed','Unconsumed messages','Append questions received during summarization after the checkpoint. Only compress messages the recipient has already consumed.','生成摘要过程中又发来的消息该如何处理？'],
 ['patch','Frozen artifacts','Apply a patch only when its hash and the base file revisions still match the immutable snapshot.','应用变更前如何判断补丁对应的原始文件已经变了？'],
 ];
 for (const [id,title,body] of cases) entry(id,title,body);
 await refreshVectorMemory({cwd});
 const queries=[...cases.map(x=>[x[0],x[3]]),[null,'这个程序的开源许可证是什么？'],[null,'如何发布新版本到软件商店？'],[null,'默认数据库连接端口是多少？'],[null,'如何修复家里的咖啡机？']];
 let top1=0, top5=0, falseHits=0, returned=0;
 for (const [target,query] of queries) {
   const result=await searchVectorMemory({cwd,query,retrieval:'vector'});
   assert.equal(result.vectorState,'ready');
   const ids=result.entries.map(item=>item.id);
   if (target) {
     top1+=Number(ids[0]===target);
     top5+=Number(ids.slice(0,5).includes(target));
     returned+=ids.length;
   } else falseHits+=Number(ids.length>0);
   if ((ids[0] ?? null)!==target) t.diagnostic(JSON.stringify({query,target,ids}));
 }
 t.diagnostic(JSON.stringify({relevant:cases.length,top1,top5,returned,unrelated:queries.length-cases.length,falseHits}));
});

import {mkdtempSync, mkdirSync, rmSync, writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {projectFiles} from '../scripts/project-memory.mjs';

export function memoryFixture(t) {
  const cwd = mkdtempSync(join(tmpdir(),'yhwh-vectors-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const git = (...args)=>execFileSync('git',['-c','safe.directory='+cwd,'-c','core.autocrlf=false',
    '-c','commit.gpgsign=false','-c','user.name=Fixture','-c','user.email=test@example.invalid',...args],
    {cwd,encoding:'utf8',windowsHide:true});
  git('init','-q');
  const sources = {'source.md':'Project evidence\n','other.md':'Other evidence\n'};
  for (const [file,text] of Object.entries(sources)) writeFileSync(join(cwd,file),text);
  git('add','source.md','other.md');
  git('commit','-qm','fixture');
  const sourceCommit=git('rev-parse','HEAD').trim();
  const dir = join(cwd,'.yhwh','memory'), index = join(cwd,'.yhwh','memory-index');
  mkdirSync(dir,{recursive:true});
  function entry(id,title,body,{paths=['source.md'],status='accepted',tags=[]}={}) {
    const meta = {schemaVersion:1,id,kind:'architecture',status,title,tags,
      sources:paths.map(path=>({path,sha256:projectFiles.digest(sources[path])})),
      sourceCommit,reviewedAt:'2026-10-01'};
    writeFileSync(join(dir,id+'.md'),'---\n'+JSON.stringify(meta)+'\n---\n'+body+'\n');
  }
  return {cwd,entry,sources,dir,index,file:join(index,'vectors.local.json')};
}

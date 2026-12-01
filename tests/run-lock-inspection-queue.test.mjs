import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';

test('a queued release drains local readers and excludes later inspection without holding user operations', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'hh-lock-inspection-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const worker = join(directory, 'worker.mjs');
  await writeFile(worker, `
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import {join,basename,dirname} from 'node:path';
import {setImmediate as nextTurn} from 'node:timers/promises';
const {withRunLock}=await import(${JSON.stringify(new URL('../packages/harness-core/store.js', import.meta.url).href)});
const directory=process.argv[2],lock=join(directory,'run.lock'),other=join(directory,'independent');
await fs.mkdir(other);
const originalRead=fs.readFile,originalWrite=fs.writeFile,originalRename=fs.rename;
let held,finish,readSeen,resumeRead,operationDone,retireSeen,resumeRetire;
const ownerHeld=new Promise(resolve=>held=resolve),finishOwner=new Promise(resolve=>finish=resolve);
const reading=new Promise(resolve=>readSeen=resolve),continueRead=new Promise(resolve=>resumeRead=resolve);
const operationReturned=new Promise(resolve=>operationDone=resolve);
const retiring=new Promise(resolve=>retireSeen=resolve),continueRetire=new Promise(resolve=>resumeRetire=resolve);
let readCount=0,activeReads=0,peakReads=0,releaseClaimStarted=false,firstRename=true,active=0,peak=0;
const events=[];
fs.readFile=async(path,...args)=>{
 if(dirname(String(path))!==lock||!/^\\d+-[0-9a-f-]{36}$/.test(basename(String(path))))return originalRead(path,...args);
 const handle=await fs.open(path,'r');
 readCount++;peakReads=Math.max(peakReads,++activeReads);
 try{
  if(readCount===1){readSeen();await continueRead;}
  return await handle.readFile(...args);
 }finally{await handle.close();activeReads--;}
};
fs.writeFile=async(path,...args)=>{
 if(dirname(String(path))===lock&&basename(String(path)).startsWith('claim-')){
  releaseClaimStarted=true;
  assert.equal(activeReads,0,'a retirement claim must wait for existing local inspection handles');
 }
 return originalWrite(path,...args);
};
fs.rename=async(from,to,...args)=>{
 if(String(from)===lock&&String(to).startsWith(lock+'.retired-')){
  assert.equal(activeReads,0,'directory retirement must not overlap local inspection handles');
  if(firstRename){firstRename=false;retireSeen();await continueRetire;}
 }
 return originalRename(from,to,...args);
};
syncBuiltinESMExports();
const enter=name=>{peak=Math.max(peak,++active);events.push(name+'-enter');};
const exit=name=>{events.push(name+'-exit');active--;};
const owner=withRunLock(directory,async()=>{
 enter('owner');held();await finishOwner;exit('owner');operationDone();
},{leaseMs:30});
owner.catch(()=>{});
const contenders=[];
try{
 await ownerHeld;
 const contend=name=>{
  const pending=withRunLock(directory,async()=>{enter(name);await nextTurn();exit(name);},{maxAttempts:1000,intervalMs:1,leaseMs:30});
  pending.catch(()=>{});contenders.push(pending);return pending;
 };
 contend('first');await reading;
 // A different path can complete its own acquisition and release while this
 // path's reader is paused. The owner operation itself is also still active.
 assert.equal(await withRunLock(other,()=> 'independent',{leaseMs:30}),'independent');
 finish();await operationReturned;await nextTurn();
 assert.equal(releaseClaimStarted,false,'release queues behind the paused inspection');
 assert.equal(activeReads,1);assert.equal(peakReads,1);
 resumeRead();
 await Promise.race([retiring,owner.then(()=>assert.fail('release bypassed the retirement barrier'))]);
 const readsAtRetirement=readCount;
 contend('second');contend('third');await nextTurn();
 assert.equal(readCount,readsAtRetirement,'later inspections cannot reopen descendants during queued retirement');
 assert.equal(activeReads,0);
 resumeRetire();await Promise.all([owner,...contenders]);
 assert.equal(active,0);assert.equal(peak,1);assert.equal(peakReads,1);
 assert.equal(events.length,8);assert.deepEqual(events.slice(0,2),['owner-enter','owner-exit']);
 await assert.rejects(fs.readdir(lock),{code:'ENOENT'});
 console.log(JSON.stringify({peak,peakReads,completed:events.filter(event=>event.endsWith('-exit')).length}));
}finally{
 finish();resumeRead();resumeRetire();
 await Promise.allSettled([owner,...contenders]);
 fs.readFile=originalRead;fs.writeFile=originalWrite;fs.rename=originalRename;syncBuiltinESMExports();
}
`);
  const result = await promisify(execFile)(process.execPath, [worker, directory], {
    timeout: 15000, windowsHide: true
  });
  assert.deepEqual(JSON.parse(result.stdout), {peak: 1, peakReads: 1, completed: 4});
});

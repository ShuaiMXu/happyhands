import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';

const storeUrl = new URL('../packages/harness-core/store.js', import.meta.url).href;

async function scheduledWorker(t, name, source) {
  const directory = await mkdtemp(join(tmpdir(), `hh-${name}-`));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const worker = join(directory, 'worker.mjs');
  await writeFile(worker, source);
  const result = await promisify(execFile)(process.execPath, [worker, directory], {
    timeout: 15000, windowsHide: true
  });
  return JSON.parse(result.stdout);
}

test('an expired live owner paused after its fence check cannot be replaced before manifest rename', async t => {
  const observed = await scheduledWorker(t, 'paused-fence', `
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import {join} from 'node:path';
const directory=process.argv[2],manifest=join(directory,'run.json'),lock=join(directory,'run.lock');
await fs.writeFile(manifest,JSON.stringify({lockFence:0,value:'initial'}));
const originalRename=fs.rename;
let pause,resume;
const paused=new Promise(resolve=>pause=resolve),continued=new Promise(resolve=>resume=resolve);
let commits=0;
fs.rename=async(from,to,...args)=>{
 if(String(to)===manifest&&++commits===2){pause();await continued;}
 return originalRename(from,to,...args);
};
syncBuiltinESMExports();
const {withRunLock,writeJson}=await import(${JSON.stringify(storeUrl)});
const holder=withRunLock(directory,async()=>{
 await writeJson(manifest,{value:'first owner initial commit'});
 await writeJson(manifest,{value:'first owner resumed'});
},{leaseMs:30});
holder.catch(()=>{});
try{
 await paused;
 const [marker]=await fs.readdir(lock);
 const path=join(lock,marker),meta=JSON.parse(await fs.readFile(path,'utf8'));
 // Advance the persisted lease to an expired state without a timing race.
 await fs.writeFile(path,JSON.stringify({...meta,leaseExpiresAt:1}));
 await assert.rejects(withRunLock(directory,()=>assert.fail('replaced a live writer after its fence check'),{
  maxAttempts:2,intervalMs:1
 }),/Another harness writer/);
 assert.equal(JSON.parse(await fs.readFile(manifest,'utf8')).value,'first owner initial commit');
}finally{resume();await holder;fs.rename=originalRename;syncBuiltinESMExports();}
assert.equal(JSON.parse(await fs.readFile(manifest,'utf8')).value,'first owner resumed');
await withRunLock(directory,()=>writeJson(manifest,{value:'successor'}));
const final=JSON.parse(await fs.readFile(manifest,'utf8'));
assert.deepEqual(final,{value:'successor',lockFence:2});
console.log(JSON.stringify(final));
`);
  assert.deepEqual(observed, {value: 'successor', lockFence: 2});
});

test('release drains a pending renewal and closes its handle before the next owner is published', async t => {
  const observed = await scheduledWorker(t, 'pending-renewal', `
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import {join,basename,dirname} from 'node:path';
import {setImmediate as nextTurn} from 'node:timers/promises';
const directory=process.argv[2],lock=join(directory,'run.lock');
const originalWrite=fs.writeFile,originalOpen=fs.open,originalInterval=globalThis.setInterval,originalClear=globalThis.clearInterval;
let tick,cleared=false,pause,resume,operationDone;
const paused=new Promise(resolve=>pause=resolve),continued=new Promise(resolve=>resume=resolve);
const operationReturned=new Promise(resolve=>operationDone=resolve);
let intercepted=false,retirementStarted=false,renewalHandleOpen=false,renewalHandleClosed=false;
const markerPath=path=>dirname(String(path))===lock&&/^\\d+-[0-9a-f-]{36}$/.test(basename(String(path)));
const holdRenewal=async()=>{if(!intercepted){intercepted=true;pause();await continued;}};
// Both versions execute real filesystem I/O. The legacy path pauses just
// before its creating write; the existing-only path pauses with a live handle.
fs.writeFile=async(path,data,options)=>{
 if(markerPath(path)&&options==='utf8')await holdRenewal();
 if(dirname(String(path))===lock&&basename(String(path)).startsWith('claim-')){
  retirementStarted=true;
  assert.equal(renewalHandleOpen,false,'Windows cleanup must not race an open renewal handle');
 }
 return originalWrite(path,data,options);
};
fs.open=async(path,flags,...args)=>{
 const handle=await originalOpen(path,flags,...args);
 if(markerPath(path)&&flags==='r+'){
  renewalHandleOpen=true;
  const close=handle.close.bind(handle);
  handle.close=async()=>{try{return await close();}finally{renewalHandleOpen=false;renewalHandleClosed=true;}};
  await holdRenewal();
 }
 return handle;
};
// Drive the actual timer callback explicitly; no wall-clock lease wait is
// needed to schedule renewal before the operation's return.
globalThis.setInterval=callback=>{tick=callback;return {unref(){}};};
globalThis.clearInterval=()=>{cleared=true;};
syncBuiltinESMExports();
const {withRunLock}=await import(${JSON.stringify(storeUrl)});
const holder=withRunLock(directory,async()=>{tick();await paused;operationDone();},{leaseMs:100});
holder.catch(()=>{});
try{
 await operationReturned;
 await nextTurn();
 assert.equal(cleared,true,'release has stopped new heartbeat scheduling');
 assert.equal(retirementStarted,false,'release must await the renewal already in flight');
 assert.equal((await fs.readdir(lock)).filter(name=>/^\\d+-[0-9a-f-]{36}$/.test(name)).length,1);
}finally{resume();await holder;}
assert.equal(renewalHandleClosed,true);
await assert.rejects(fs.readdir(lock),{code:'ENOENT'});
let ownerCount;
await withRunLock(directory,async()=>{
 ownerCount=(await fs.readdir(lock)).filter(name=>/^\\d+-[0-9a-f-]{36}$/.test(name)).length;
 assert.equal(ownerCount,1);
},{leaseMs:30});
await assert.rejects(fs.readdir(lock),{code:'ENOENT'});
fs.writeFile=originalWrite;fs.open=originalOpen;
globalThis.setInterval=originalInterval;globalThis.clearInterval=originalClear;
syncBuiltinESMExports();
console.log(JSON.stringify({ownerCount,renewalHandleClosed}));
`);
  assert.deepEqual(observed, {ownerCount: 1, renewalHandleClosed: true});
});

test('a claim-create EINVAL retries after its observed owner generation has retired', async t => {
  const keeperSource = `
import {withRunLock} from ${JSON.stringify(storeUrl)};
let release,acknowledgeExit;
const finish=new Promise(resolve=>release=resolve),exitAcknowledged=new Promise(resolve=>acknowledgeExit=resolve);
process.on('message',message=>{
 if(message.type==='release')release();
 if(message.type==='exit-ack')acknowledgeExit();
});
const timeout=setTimeout(()=>{console.error('Keeper IPC barrier timed out.');process.exit(1);},10000);
try{
 await withRunLock(process.argv[2],async()=>{
  process.send({type:'held',pid:process.pid});await finish;
  // Make exit observation precede any successor entry in the other process.
  process.send({type:'exit'});await exitAcknowledged;
 },{maxAttempts:1000,intervalMs:1});
}finally{clearTimeout(timeout);process.disconnect();}
`;
  const observed = await scheduledWorker(t, 'retired-claim', `
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import fs from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
const directory=process.argv[2],lock=join(directory,'run.lock');
const old='999999999-11111111-1111-1111-1111-111111111111';
const claim=join(lock,'claim-'+createHash('sha256').update(old).digest('hex'));
await fs.mkdir(lock);await fs.writeFile(join(lock,old),'');
const keeperFile=join(directory,'keeper.mjs');await fs.writeFile(keeperFile,${JSON.stringify(keeperSource)});
const originalWrite=fs.writeFile,originalRead=fs.readdir;
let pause,resume,revalidated;
const paused=new Promise(resolve=>pause=resolve),continued=new Promise(resolve=>resume=resolve);
const observedGeneration=new Promise(resolve=>revalidated=resolve);
let intercepted=false,errorInjected=false,keeperHeld=false,active=0,peak=0;
const events=[];
fs.writeFile=async(path,...args)=>{
 if(!intercepted&&String(path)===claim){
  intercepted=true;pause();await continued;errorInjected=true;
  throw Object.assign(new Error('Scheduled exclusive create during directory retirement'),{code:'EINVAL',syscall:'open',path});
 }
 return originalWrite(path,...args);
};
fs.readdir=async(path,...args)=>{
 const entries=await originalRead(path,...args);
 if(errorInjected&&keeperHeld&&String(path)===lock)revalidated(entries);
 return entries;
};
syncBuiltinESMExports();
const {withRunLock}=await import(${JSON.stringify(storeUrl)});
const delayed=withRunLock(directory,async()=>{
 peak=Math.max(peak,++active);events.push('delayed-enter');active--;events.push('delayed-exit');
},{maxAttempts:1000,intervalMs:1});
const terminal=delayed.then(()=>({status:'fulfilled'}),error=>({status:'rejected',code:error.code}));
await paused;
// The delayed claimant holds its process-local inspection queue at this point.
// An independent process must retire the generation and publish the keeper.
const keeper=fork(keeperFile,[directory],{stdio:['ignore','pipe','pipe','ipc'],execArgv:[]});
let entered,rejected,keeperAnnounced=false,keeperOutput='';
const held=new Promise((resolve,reject)=>{entered=resolve;rejected=reject;});
keeper.stdout.on('data',chunk=>keeperOutput+=chunk);keeper.stderr.on('data',chunk=>keeperOutput+=chunk);
keeper.on('message',message=>{
 if(message.type==='held'){
  assert.notEqual(message.pid,process.pid,'the keeper must contend from a separate process');
  keeperAnnounced=true;keeperHeld=true;peak=Math.max(peak,++active);events.push('keeper-enter');entered();
 }
 if(message.type==='exit'){
  events.push('keeper-exit');active--;keeperHeld=false;keeper.send({type:'exit-ack'});
 }
});
const keeperDone=new Promise((resolve,reject)=>{
 keeper.once('error',error=>{rejected(error);reject(error);});
 keeper.once('exit',(code,signal)=>{
  if(code===0&&keeperAnnounced)resolve();
  else{const error=new Error('Keeper failed ('+code+', '+signal+'): '+keeperOutput);rejected(error);reject(error);}
 });
});
keeperDone.catch(()=>{});
try{
 await held;resume();
 const outcome=await Promise.race([observedGeneration.then(entries=>({status:'revalidated',entries})),terminal]);
 assert.equal(outcome.status,'revalidated','a retired generation must be retried instead of failing the writer');
 assert.ok(!outcome.entries.includes(old));
 assert.equal(outcome.entries.filter(name=>/^\\d+-[0-9a-f-]{36}$/.test(name)).length,1);
 assert.equal(active,1);assert.equal(peak,1);
}finally{resume();if(keeper.connected)keeper.send({type:'release'});await Promise.all([keeperDone,delayed]);}
assert.equal(peak,1);
assert.deepEqual(events,['keeper-enter','keeper-exit','delayed-enter','delayed-exit']);
await assert.rejects(fs.readdir(lock),{code:'ENOENT'});
fs.writeFile=originalWrite;fs.readdir=originalRead;syncBuiltinESMExports();
console.log(JSON.stringify({peak,events}));
`);
  assert.deepEqual(observed, {
    peak: 1, events: ['keeper-enter', 'keeper-exit', 'delayed-enter', 'delayed-exit']
  });
});

test('a claim-create EINVAL against the unchanged owner remains an error', async t => {
  const observed = await scheduledWorker(t, 'unchanged-claim', `
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
const directory=process.argv[2],lock=join(directory,'run.lock');
const old='999999999-11111111-1111-1111-1111-111111111111';
const claim=join(lock,'claim-'+createHash('sha256').update(old).digest('hex'));
await fs.mkdir(lock);await fs.writeFile(join(lock,old),'preserve');
const originalWrite=fs.writeFile;
fs.writeFile=async(path,...args)=>{
 if(String(path)===claim)throw Object.assign(new Error('Unexpected exclusive-create argument error'),{code:'EINVAL'});
 return originalWrite(path,...args);
};
syncBuiltinESMExports();
const {withRunLock}=await import(${JSON.stringify(storeUrl)});
try{
 await assert.rejects(withRunLock(directory,()=>assert.fail('entered an unchanged owner'),{maxAttempts:2,intervalMs:1}),{code:'EINVAL'});
 assert.equal(await fs.readFile(join(lock,old),'utf8'),'preserve');
}finally{fs.writeFile=originalWrite;syncBuiltinESMExports();}
assert.equal(await withRunLock(directory,()=> 'recovered'),'recovered');
console.log(JSON.stringify({originalErrorPreserved:true}));
`);
  assert.deepEqual(observed, {originalErrorPreserved: true});
});

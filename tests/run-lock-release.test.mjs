import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';

async function releaseWorker(t, mode) {
  const directory = await mkdtemp(join(tmpdir(), 'hh-lock-release-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const worker = join(directory, 'worker.mjs');
  await writeFile(worker, `
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import {join,basename,dirname} from 'node:path';
const {withRunLock}=await import(${JSON.stringify(new URL('../packages/harness-core/store.js', import.meta.url).href)});
const directory=process.argv[2],lock=join(directory,'run.lock'),mode=${JSON.stringify(mode)};
const originalRename=fs.rename,originalWrite=fs.writeFile,originalTimeout=globalThis.setTimeout;
const operationError=new Error('Original operation failure');
const releaseError=Object.assign(new Error('Scheduled own-release denial'),{code:'EPERM'});
const successor=process.pid+'-22222222-2222-2222-2222-222222222222';
let owner,ownerContents,operationFinished=false,attempts=0,claimDenials=0,returned=false;
const claimTokens=new Set(),destinations=new Set(),delays=[];
fs.writeFile=async(path,...args)=>{
 if(mode==='claim-busy'&&operationFinished&&dirname(String(path))===lock&&basename(String(path)).startsWith('claim-')){
  claimDenials++;throw releaseError;
 }
 return originalWrite(path,...args);
};
fs.rename=async(from,to,...args)=>{
 if(String(from)===lock&&String(to).startsWith(lock+'.retired-')){
  attempts++;
  assert.equal(operationFinished,true);
  assert.notEqual(mode,'successor','release must never move a successor directory');
  const entries=await fs.readdir(lock);
  assert.deepEqual(entries.filter(name=>/^\\d+-[0-9a-f-]{36}$/.test(name)),[owner]);
  const claims=entries.filter(name=>name.startsWith('claim-'));
  assert.equal(claims.length,1);
  assert.equal(await fs.readFile(join(lock,owner),'utf8'),ownerContents);
  claimTokens.add(await fs.readFile(join(lock,claims[0]),'utf8'));
  destinations.add(String(to));
  if(mode!=='transient'||attempts<=11)throw releaseError;
 }
 return originalRename(from,to,...args);
};
// Run all scheduled backoff immediately while retaining actual filesystem
// creates, reads, successful renames, and removal of the retired directory.
globalThis.setTimeout=(callback,milliseconds,...args)=>{
 delays.push(milliseconds);queueMicrotask(()=>callback(...args));return 0;
};
syncBuiltinESMExports();
try{
 const pending=withRunLock(directory,async()=>{
  [owner]=(await fs.readdir(lock)).filter(name=>/^\\d+-[0-9a-f-]{36}$/.test(name));
  ownerContents=await fs.readFile(join(lock,owner),'utf8');
  if(mode==='successor'){
   await fs.rm(lock,{recursive:true});await fs.mkdir(lock);
   await fs.writeFile(join(lock,successor),'successor owner');
  }
  operationFinished=true;
  if(mode==='both')throw operationError;
  return 'completed';
 },{leaseMs:30});
 if(mode==='transient'||mode==='successor'){
  assert.equal(await pending,'completed');returned=true;
  if(mode==='transient'){
   assert.equal(attempts,12);assert.equal(claimTokens.size,1);assert.equal(destinations.size,1);
   await assert.rejects(fs.readdir(lock),{code:'ENOENT'});
  }else{
   assert.equal(attempts,0);
   assert.equal(await fs.readFile(join(lock,successor),'utf8'),'successor owner');
   await assert.rejects(fs.lstat(join(lock,owner)),{code:'ENOENT'});
  }
 }else{
  if(mode==='both'){
   await assert.rejects(pending,error=>{
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.errors,[operationError,releaseError]);
    assert.equal(error.cause,operationError);return true;
   });
  }else if(mode==='claim-busy'){
   await assert.rejects(pending,/Run lock release failed; its owner marker is still present/);
   assert.equal(claimDenials,1);
  }else await assert.rejects(pending,error=>error===releaseError);
  assert.equal(await fs.readFile(join(lock,owner),'utf8'),ownerContents);
  await assert.rejects(withRunLock(directory,()=>assert.fail('entered a retained live owner'),{maxAttempts:0}),/Another harness writer/);
  if(mode!=='claim-busy'){
   assert.ok(attempts>11&&attempts<=31);assert.equal(claimTokens.size,1);assert.equal(destinations.size,1);
   assert.ok(delays.reduce((sum,value)=>sum+value,0)<=4650);
  }
 }
 console.log(JSON.stringify({attempts,returned,claimDenials,delayTotal:delays.reduce((sum,value)=>sum+value,0)}));
}finally{
 fs.rename=originalRename;fs.writeFile=originalWrite;
 globalThis.setTimeout=originalTimeout;syncBuiltinESMExports();
}
`);
  const result = await promisify(execFile)(process.execPath, [worker, directory], {
    timeout: 15000, windowsHide: true
  });
  return JSON.parse(result.stdout);
}

test('own release survives eleven transient Windows denials with one claim', async t => {
  assert.deepEqual(await releaseWorker(t, 'transient'), {
    attempts: 12, returned: true, claimDenials: 0, delayTotal: 660
  });
});

test('own release reports exhausted rename denial instead of silently retaining a live marker', async t => {
  const observed = await releaseWorker(t, 'persistent');
  assert.equal(observed.returned, false);
  assert.ok(observed.attempts <= 31);
});

test('own release reports an unsuccessful claim when its marker remains', async t => {
  const observed = await releaseWorker(t, 'claim-busy');
  assert.deepEqual(observed, {attempts: 0, returned: false, claimDenials: 1, delayTotal: 0});
});

test('operation and release failures retain both original errors', async t => {
  assert.equal((await releaseWorker(t, 'both')).returned, false);
});

test('release leaves a successor intact when its own marker is already gone', async t => {
  assert.deepEqual(await releaseWorker(t, 'successor'), {
    attempts: 0, returned: true, claimDenials: 0, delayTotal: 0
  });
});

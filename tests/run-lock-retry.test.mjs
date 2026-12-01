import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';

async function retirementWorker(t, mode) {
  const directory = await mkdtemp(join(tmpdir(), 'hh-lock-retire-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const worker = join(directory, 'worker.mjs');
  await writeFile(worker, `
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
const {withRunLock}=await import(${JSON.stringify(new URL('../packages/harness-core/store.js', import.meta.url).href)});
const directory=process.argv[2],lock=join(directory,'run.lock'),mode=${JSON.stringify(mode)};
const owner='999999999-11111111-1111-1111-1111-111111111111';
const claim='claim-'+createHash('sha256').update(owner).digest('hex');
await fs.mkdir(lock);await fs.writeFile(join(lock,owner),'original owner');
const originalRename=fs.rename,originalTimeout=globalThis.setTimeout;
const failure=Object.assign(new Error('Scheduled retirement failure'),{code:mode==='nonbusy'?'EIO':'EPERM'});
let attempts=0,entered=0,retiringOriginal=true;
const claimTokens=new Set(),destinations=new Set(),delays=[];
fs.rename=async(from,to,...args)=>{
 if(retiringOriginal&&String(from)===lock&&String(to).startsWith(lock+'.retired-')){
  attempts++;
  assert.equal(entered,0,'an acquisition cannot enter before the old directory retires');
  assert.deepEqual((await fs.readdir(lock)).sort(),[owner,claim].sort());
  assert.equal(await fs.readFile(join(lock,owner),'utf8'),'original owner');
  claimTokens.add(await fs.readFile(join(lock,claim),'utf8'));
  destinations.add(String(to));
  if(mode!=='transient'||attempts<=11)throw failure;
  retiringOriginal=false;
 }
 return originalRename(from,to,...args);
};
// Exercise the retry policy without waiting for the accumulated backoff.
// Each successful rename still performs the real filesystem operation.
globalThis.setTimeout=(callback,milliseconds,...args)=>{
 delays.push(milliseconds);queueMicrotask(()=>callback(...args));return 0;
};
syncBuiltinESMExports();
try{
 const acquire=()=>withRunLock(directory,async()=>{
  entered++;
  const markers=(await fs.readdir(lock)).filter(name=>/^\\d+-[0-9a-f-]{36}$/.test(name));
  assert.equal(markers.length,1);assert.ok(!markers.includes(owner));
 });
 if(mode==='transient'){
  await acquire();
  assert.equal(entered,1);assert.equal(attempts,12);
  await assert.rejects(fs.readdir(lock),{code:'ENOENT'});
 }else{
  await assert.rejects(acquire(),error=>error===failure);
  assert.equal(entered,0);
  assert.equal(await fs.readFile(join(lock,owner),'utf8'),'original owner');
  assert.deepEqual((await fs.readdir(lock)).sort(),[owner,claim].sort());
  if(mode==='persistent'){
   assert.ok(attempts>11&&attempts<=31,'persistent contention must stop within 30 retries');
   assert.ok(delays.reduce((sum,value)=>sum+value,0)<=4650,'scheduled backoff must stay bounded');
  }else{
   assert.equal(attempts,1);assert.deepEqual(delays,[]);
  }
 }
 assert.equal(claimTokens.size,1,'all retries retain the same immutable claim');
 assert.equal(destinations.size,1,'all retries target the same retired generation');
 console.log(JSON.stringify({attempts,entered,claimCount:claimTokens.size,delayTotal:delays.reduce((sum,value)=>sum+value,0)}));
}finally{
 fs.rename=originalRename;globalThis.setTimeout=originalTimeout;syncBuiltinESMExports();
}
`);
  const result = await promisify(execFile)(process.execPath, [worker, directory], {
    timeout: 15000, windowsHide: true
  });
  return JSON.parse(result.stdout);
}

test('retirement tolerates eleven transient Windows denials without replacing its claim', async t => {
  const observed = await retirementWorker(t, 'transient');
  assert.deepEqual(observed, {attempts: 12, entered: 1, claimCount: 1, delayTotal: 660});
});

test('persistent retirement denial remains bounded and retains the original owner marker', async t => {
  const observed = await retirementWorker(t, 'persistent');
  assert.equal(observed.entered, 0);
  assert.equal(observed.claimCount, 1);
  assert.ok(observed.attempts <= 31);
  assert.ok(observed.delayTotal <= 4650);
});

test('an unexpected retirement error propagates without retrying', async t => {
  const observed = await retirementWorker(t, 'nonbusy');
  assert.deepEqual(observed, {attempts: 1, entered: 0, claimCount: 1, delayTotal: 0});
});

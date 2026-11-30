import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import sample from '../examples/happyclaw-site/experience.json' with {type:'json'};
import {createRun,loadRun} from '../packages/harness-core/store.js';
import {CURRENT_EXPERIENCE_POLICY,EXPERIENCE_POLICY} from '../packages/harness-core/experience-contract.js';
import {createWorkbench} from '../packages/workbench/service.js';

const exec=promisify(execFile),cli=fileURLToPath(new URL('../scripts/harness.mjs',import.meta.url));
async function fixture(t) {
 const root=await mkdtemp(join(tmpdir(),'review-entry-policy-')),repo=join(root,'product');
 t.after(()=>rm(root,{recursive:true,force:true}));await mkdir(repo);
 await writeFile(join(repo,'feature.mjs'),'export const label = "Save";');
 const git=(...args)=>exec('git',args,{cwd:repo});await git('init','-q');await git('add','.');await git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','Fixture');
 await writeFile(join(root,'experience.json'),JSON.stringify(sample));
 const invoke=(...args)=>exec(process.execPath,[cli,...args],{cwd:root});
 return {root,repo,invoke,spec:join(root,'experience.json')};
}

test('CLI onboard assigns the current policy before a review capture, including inferred review mode',async t=>{
 const f=await fixture(t),server=createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><main><h1>Existing product</h1></main>');});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>server.close());
 const config=join(f.root,'project.json'),out=join(f.root,'runs');
 await writeFile(config,JSON.stringify({version:'0.1',spec:f.spec,repo:f.repo,url:`http://127.0.0.1:${server.address().port}/`,browser:'entry-policy-fixture-no-browser',evidencePolicy:{kind:'visual'}}));
 await assert.rejects(f.invoke('onboard','--config',config,'--out',out),/Baseline capture failed/);
 const [id]=await readdir(out),run=await loadRun(join(out,id));
 assert.equal(run.manifest.mode,'review');assert.equal(run.manifest.experiencePolicy,CURRENT_EXPERIENCE_POLICY);
 assert.equal(run.manifest.onboarding.status,'failed');assert.deepEqual(run.manifest.evidencePolicy,{kind:'visual'});
 assert.equal(run.manifest.entry.reason,'Every entry route renders.');
});

test('new public visual init is current while bootstrap and technical start keep their separate semantics',async t=>{
 const f=await fixture(t),out=join(f.root,'runs');
 const review=await loadRun((await f.invoke('init','--spec',f.spec,'--url','http://127.0.0.1:4321/','--out',out)).stdout.trim());
 assert.equal(review.manifest.experiencePolicy,CURRENT_EXPERIENCE_POLICY);
 const bootstrap=await loadRun((await f.invoke('init','--spec',f.spec,'--mode','bootstrap','--out',out)).stdout.trim());
 assert.equal(bootstrap.manifest.mode,'bootstrap');assert.equal(bootstrap.manifest.experiencePolicy,undefined);
 const config=join(f.root,'source.json');await writeFile(config,JSON.stringify({version:'0.1',spec:f.spec,repo:f.repo,mode:'review',evidencePolicy:{kind:'node-syntax',file:'feature.mjs'}}));
 const source=await loadRun((await f.invoke('start','--config',config,'--out',out)).stdout.trim());
 assert.equal(source.manifest.experiencePolicy,undefined);assert.equal(source.manifest.evidencePolicy.kind,'node-syntax');assert.equal(source.manifest.url,null);
 const service=createWorkbench(f.root);t.after(()=>service.close());
 await assert.rejects(service.onboard({configPath:config}),/Technical evidence uses start, then verify/);
 assert.deepEqual(await service.jobs.list(),[]);
});

test('loading stored legacy and v1 runs never upgrades their policy or ledger',async t=>{
 const f=await fixture(t),out=join(f.root,'legacy');await mkdir(out);
 for(const [id,experiencePolicy] of [['legacy-run',null],['version-one',EXPERIENCE_POLICY]]){
  const run=await createRun({spec:structuredClone(sample),url:'http://127.0.0.1:4321/',outputRoot:out,id,experiencePolicy});
  const before=await readFile(join(run.directory,'run.json'));
  assert.equal((await loadRun(run.directory)).manifest.experiencePolicy,experiencePolicy||undefined);
  assert.deepEqual(await readFile(join(run.directory,'run.json')),before);
 }
});

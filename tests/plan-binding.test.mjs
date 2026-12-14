import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {runLocal} from '../packages/harness-core/jobs.js';
import {createRun, loadRun, saveCapture, saveDiagnosis, confirmFinding, savePlan, saveFoundationApproval} from '../packages/harness-core/store.js';
import spec from '../examples/happyclaw-site/experience.json' with {type:'json'};

async function fixture(t) {
  const root=await mkdtemp(join(tmpdir(),'plan-binding-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  return root;
}

test('process cancellation stops execution rather than reporting success',async t=>{const root=await fixture(t),controller=new AbortController();const pending=runLocal(process.execPath,['-e','setInterval(()=>{},1000)'],{cwd:root,signal:controller.signal});setTimeout(()=>controller.abort(),80);await assert.rejects(pending,/Cancelled/);});

test('confirming a diagnosed issue retains its evidence and creates a plannable scope',async t=>{
  const root=await fixture(t),run=await createRun({spec:structuredClone(spec),url:'http://localhost:4321',outputRoot:root,id:'test-run'});
  await saveCapture(run.directory,'before',{viewports:{desktop:{screenshot:'before/desktop.png'}}});
  await saveDiagnosis(run.directory,{schemaVersion:'0.1',evaluatorVersion:'test@1',experienceScore:{status:'insufficient-evidence'},findings:[{id:'DIAG',title:'Missing action name',evidenceRefs:['E'],impact:3,confidence:4,effort:1}],evidence:[{id:'E',source:'before/desktop.png',type:'browser-capture'}]});
  await assert.rejects(confirmFinding(run.directory,'DIAG','supported',''),/note/);
  assert.equal((await loadRun(run.directory)).spec.findings.some(item=>item.id==='DIAG'),false);
  await confirmFinding(run.directory,'DIAG','supported','Use a clear action label');
  await savePlan(run.directory,'DIAG');
  const updated=await loadRun(run.directory);
  assert.equal(updated.spec.findings.find(item=>item.id==='DIAG').proposal,'Use a clear action label');
  assert.equal(updated.manifest.plan.kind,'fix');
  const reuse=JSON.parse(await readFile(join(run.directory,'component-reuse-plan.json'),'utf8'));
  assert.equal(reuse.findingId,'DIAG');
  assert.equal(updated.manifest.plan.componentReuse.path,'component-reuse-plan.json');
  assert.deepEqual(reuse.observedNeedsReview,spec.designFoundation.components.filter(item=>item.status==='observed'));
  const brief=await readFile(join(run.directory,'execution-brief.md'),'utf8');
  assert.match(brief,/## Component reuse plan/);
  assert.ok(brief.includes(JSON.stringify(reuse,null,2)));
});

test('review foundations require a baseline, preserve a version and cannot be changed after planning',async t=>{
  const root=await fixture(t),run=await createRun({spec:structuredClone(spec),url:'http://localhost:4321',outputRoot:root,id:'test-run'});
  const foundation=structuredClone(spec.designFoundation);foundation.status='approved';
  for(const entry of [...foundation.tokens,...foundation.components,...foundation.patterns,...foundation.brand.assets])entry.status='approved';
  const approval={schemaVersion:'0.1',foundationVersion:'1.0.0',reviewer:{type:'human',name:'QA fixture'},reason:'Test only',foundation};
  await assert.rejects(saveFoundationApproval(run.directory,approval),/Capture/);
  await saveCapture(run.directory,'before',{viewports:{desktop:{screenshot:'before/desktop.png'}}});
  await saveFoundationApproval(run.directory,approval);
  await confirmFinding(run.directory,spec.findings[0].id,'supported','Fixture confirmation');
  await savePlan(run.directory,spec.findings[0].id);
  assert.match(await readFile(join(run.directory,'execution-brief.md'),'utf8'),/Approved Foundation version: 1.0.0/);
  await assert.rejects(saveFoundationApproval(run.directory,{...approval,foundationVersion:'2.0.0'}),/cannot change/);
});

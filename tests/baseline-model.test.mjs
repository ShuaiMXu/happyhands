import {methodStateEntries,assertMethodChecks} from '../packages/harness-core/remediation.js';
import {loadDesignGuidance} from '../packages/skill-core/design-guidance.js';
import test from 'node:test';import assert from 'node:assert/strict';
import {access,mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {createRun,loadRun,saveCapture,saveDiagnosis,confirmFinding,saveRepairScope} from '../packages/harness-core/store.js';
import {diagnoseRun,overridePriority} from '../packages/harness-core/diagnosis.js';import {diagnoseBaseline,assertBaselineResult} from '../packages/harness-core/baseline-diagnosis.js';
import {exportRun} from '../packages/harness-core/export.js';
import {headlessModel} from '../packages/harness-core/headless-models.js';
import {readReviewCosts,reviewCostReport} from '../packages/harness-core/review-costs.js';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1sAAAAASUVORK5CYII=','base64');
async function fixture(t){const root=await mkdtemp(join(tmpdir(),'baseline-model-'));t.after(()=>rm(root,{recursive:true,force:true}));const spec=JSON.parse(await readFile(new URL('../examples/happyclaw-site/experience.json',import.meta.url)));const run=await createRun({spec,url:'http://localhost',outputRoot:root,id:'model-test'});await mkdir(join(run.directory,'before'));await writeFile(join(run.directory,'before/desktop.png'),png);await saveCapture(run.directory,'before',{viewports:{desktop:{screenshot:'before/desktop.png',width:1,height:1}}});return {root,run:await loadRun(run.directory),cwd:join(root,'job')};}
const fixtureGuidance=await loadDesignGuidance('review');
const adapter=fixtureGuidance.packs.find(pack=>pack.metadata.id==='web-taste').adapter;
const fixtureLines=adapter.split('\n');
const fixtureLine=fixtureLines.findIndex(line=>line.length>30&&!line.startsWith('#'));
const fixtureSection=/^#\s+(.+)$/m.exec(adapter)[1];
const findingBasis={policyVersion:'clear-defects@1',kind:'defect',category:'layout-break',observed:'Synthetic fixture actual layout',expected:'Synthetic fixture expected layout',whyWrong:'Synthetic fixture mismatch only',reproduction:['Synthetic fixture steps only'],alternativesChecked:['Synthetic fixture is not product evidence'],skillRefs:[{path:`design-guidance/v1/${fixtureGuidance.metadata.bundleHash}/web-taste/ADAPTER.md`,section:fixtureSection,line:fixtureLine+1,quote:fixtureLines[fixtureLine],application:'Synthetic fixture rule application only',authority:'principle'}]};
const response={status:'complete',summary:'Fixture only',screenshotRefs:['before/desktop.png'],limitations:['Synthetic model output, not a visual assessment.'],findings:[{title:'Fixture finding',observation:'Fixture observation',proposal:'Fixture proposed change',impact:3,confidence:'high',findingBasis,effort:2,screenshotRefs:['before/desktop.png']}]};
const generate=async(_command,_args,{cwd,input})=>{
  const context=JSON.parse(await readFile(join(cwd,'context.json'),'utf8'));
  assert.doesNotMatch(input,/\bOJO\b/i);
  const references=JSON.parse(await readFile(join(cwd,context.methodIndex),'utf8'));
  assert.ok(references.every(file=>!file.path.startsWith('ojo-guidance/')));
  const required=context.readingPlan.groups.flatMap(group=>group.mustRead);
  assert.equal(required.length,1);
  assert.match(required[0].path,/review-product\/SKILL\.md$/);
  assert.ok(input.includes(required[0].path));
  assert.ok(context.projectSources);
  for(const key of ['skillReferences','selectedDesignSources','designSystem','projectMemory','rubric'])assert.equal(context[key],undefined);
  await assert.rejects(access(join(cwd,'ojo-guidance')),{code:'ENOENT'});
  assert.match(input,/Inspect EVERY attached original/);
  assert.doesNotMatch(input,/then inspect the candidate|then read the operator decision/);
  await writeFile(join(cwd,'result.json'),JSON.stringify(response));
};
test('baseline model suggestions enter existing confirmation and export without approval or score',async t=>{const {run,cwd,root}=await fixture(t);const diagnosis=await diagnoseBaseline(run.directory,diagnoseRun({run}),{cwd,generate});assert.equal(diagnosis.modelDiagnosis.status,'complete');assert.equal(diagnosis.experienceScore.score,null);const candidate=diagnosis.findings.find(item=>item.id.startsWith('MODEL-'));assert.equal(candidate.verificationStatus,'authored-candidate');await saveDiagnosis(run.directory,diagnosis);await exportRun({directory:run.directory,outputRoot:join(root,'public')});assert.ok(await readFile(join(root,'public',run.manifest.id,diagnosis.modelDiagnosis.path)));await confirmFinding(run.directory,candidate.id,'supported','Human fixture decision');const confirmed=await loadRun(run.directory);assert.equal(confirmed.spec.findings.find(item=>item.id===candidate.id).proposal,'Fixture proposed change');assert.equal(confirmed.manifest.plan,null);assert.equal(confirmed.manifest.judgment,null);});
test('baseline model requires complete citations and does not promote missing evidence',()=>{assert.throws(()=>assertBaselineResult({...response,screenshotRefs:[]},response.screenshotRefs),/every/);assert.throws(()=>assertBaselineResult({...response,status:'needs-evidence'},response.screenshotRefs),/Incomplete/);assert.throws(()=>assertBaselineResult({...response,findings:[{...response.findings[0],screenshotRefs:['after/fake.png']}]},response.screenshotRefs),/citation/);});
test('changed originals during model work cannot publish candidates',async t=>{const {run,cwd}=await fixture(t);await assert.rejects(diagnoseBaseline(run.directory,diagnoseRun({run}),{cwd,generate:async(...args)=>{await generate(...args);await writeFile(join(run.directory,'before/desktop.png'),'changed');}}),/original changed/);});
test('tampered model proposal or record blocks confirmation and export',async t=>{const {run,cwd,root}=await fixture(t);const diagnosis=await diagnoseBaseline(run.directory,diagnoseRun({run}),{cwd,generate});await saveDiagnosis(run.directory,diagnosis);const candidate=diagnosis.findings.find(item=>item.id.startsWith('MODEL-'));candidate.proposal='tampered';await writeFile(join(run.directory,'diagnosis.json'),JSON.stringify(diagnosis));await assert.rejects(confirmFinding(run.directory,candidate.id,'supported','test'),/proposal changed/);await assert.rejects(exportRun({directory:run.directory,outputRoot:join(root,'public')}),/proposal changed/);});
test('confirmed scope cannot be replaced by another model diagnosis',async t=>{const {run,cwd}=await fixture(t);await confirmFinding(run.directory,run.spec.findings[0].id,'supported','Fixture');await assert.rejects(diagnoseBaseline(run.directory,diagnoseRun({run}),{cwd,generate}),/fresh review/);});
test('identical model results can be retried without changing previous records',async t=>{const {run,cwd}=await fixture(t);const base=diagnoseRun({run});const first=await diagnoseBaseline(run.directory,base,{cwd,generate});const second=await diagnoseBaseline(run.directory,base,{cwd,generate});assert.equal(second.modelDiagnosis.status,'complete');assert.ok(await readFile(join(run.directory,first.modelDiagnosis.path)));assert.ok(await readFile(join(run.directory,second.modelDiagnosis.path)));});
test('export rejects a replaced capture manifest even if original files remain',async t=>{const {run,cwd,root}=await fixture(t);const diagnosis=await diagnoseBaseline(run.directory,diagnoseRun({run}),{cwd,generate});await saveDiagnosis(run.directory,diagnosis);const manifest=JSON.parse(await readFile(join(run.directory,'run.json')));manifest.captures.before={viewports:{}};await writeFile(join(run.directory,'run.json'),JSON.stringify(manifest));await assert.rejects(exportRun({directory:run.directory,outputRoot:join(root,'public')}),/capture manifest changed/);});
test('interaction parts and internal surface originals are all supplied to the model',async t=>{const {run,cwd}=await fixture(t);const part='before/part-'+ 'a'.repeat(24)+'-0.png',surface='before/surface-'+ 'b'.repeat(24)+'-0.png';for(const file of [part,surface])await writeFile(join(run.directory,file),png);const manifest=JSON.parse(await readFile(join(run.directory,'run.json')));manifest.captures.before={states:[{stateId:'page',configurationId:'desktop',screenshot:'before/desktop.png',interactionParts:[{screenshot:part}],pageSurfaces:{surfaces:[{tiles:[{screenshot:surface}]}]}}]};await writeFile(join(run.directory,'run.json'),JSON.stringify(manifest));const current=await loadRun(run.directory);const diagnosis=await diagnoseBaseline(run.directory,diagnoseRun({run:current}),{cwd,generate:async(_cmd,args,{cwd})=>{assert.equal(args.filter(arg=>arg==='-i').length,3);await writeFile(join(cwd,'result.json'),JSON.stringify({...response,screenshotRefs:['before/desktop.png',part,surface]}));}});assert.equal(diagnosis.modelDiagnosis.status,'complete');});
test('export rejects changed project context and labels changed Foundation as stale',async t=>{const {run,cwd,root}=await fixture(t);const diagnosis=await diagnoseBaseline(run.directory,diagnoseRun({run}),{cwd,generate});await saveDiagnosis(run.directory,diagnosis);const path=join(run.directory,'experience.json'),spec=JSON.parse(await readFile(path));spec.project.task+=' changed';await writeFile(path,JSON.stringify(spec));await assert.rejects(exportRun({directory:run.directory,outputRoot:join(root,'public')}),/source context changed/);spec.project.task=run.spec.project.task;spec.designFoundation.brand.voice.push('New explicitly reviewed voice');await writeFile(path,JSON.stringify(spec));await exportRun({directory:run.directory,outputRoot:join(root,'public')});const published=JSON.parse(await readFile(join(root,'public',run.manifest.id,'diagnosis.json')));assert.equal(published.modelDiagnosis.status,'needs-evidence');assert.equal(published.findings.find(item=>item.id.startsWith('MODEL-')).verificationStatus,'stale-candidate');const candidate=diagnosis.findings.find(item=>item.id.startsWith('MODEL-'));await assert.rejects(confirmFinding(run.directory,candidate.id,'supported','Cannot confirm old Foundation'),/context changed/);});
test('export rejects changed manifest source metadata',async t=>{const {run,cwd,root}=await fixture(t);const diagnosis=await diagnoseBaseline(run.directory,diagnoseRun({run}),{cwd,generate});await saveDiagnosis(run.directory,diagnosis);const path=join(run.directory,'run.json'),manifest=JSON.parse(await readFile(path));manifest.source='a different source';await writeFile(path,JSON.stringify(manifest));await assert.rejects(exportRun({directory:run.directory,outputRoot:join(root,'public')}),/source context changed/);});

test('model suggestions use normal ranking and explicit reprioritization preserves provenance',async t=>{const {run,cwd,root}=await fixture(t);const base=diagnoseRun({run});base.findings.forEach(item=>{item.verificationStatus='review-target';item.priority=999;});const items=[{...response.findings[0],title:'Lower priority',impact:1,confidence:'high',effort:5},{...response.findings[0],title:'Higher priority',impact:5,confidence:'high',effort:1}];const diagnosis=await diagnoseBaseline(run.directory,base,{cwd,generate:async(_cmd,_args,{cwd})=>writeFile(join(cwd,'result.json'),JSON.stringify({...response,findings:items}))});assert.equal(diagnosis.findings[0].title,'Higher priority');assert.equal(diagnosis.findings[1].title,'Lower priority');await saveDiagnosis(run.directory,diagnosis);await exportRun({directory:run.directory,outputRoot:join(root,'public')});const lower=diagnosis.findings[1];overridePriority(diagnosis,lower.id,50,'Explicit reviewer scope');assert.equal(diagnosis.findings[0].id,lower.id);await saveDiagnosis(run.directory,diagnosis);await exportRun({directory:run.directory,outputRoot:join(root,'public')});await confirmFinding(run.directory,lower.id,'supported','Human fixture decision');assert.equal((await loadRun(run.directory)).manifest.confirmation.findingId,lower.id);});
async function multiOriginalFixture(t,count){
 const fixtureResult=await fixture(t),{run}=fixtureResult,states=[];
 for(let i=0;i<count;i++){const screenshot=`before/state-${i}--desktop.png`;await writeFile(join(run.directory,screenshot),png);states.push({stateId:`state-${i}`,configurationId:'desktop',screenshot,width:1,height:1});}
 const manifest=JSON.parse(await readFile(join(run.directory,'run.json')));manifest.captures.before={states};await writeFile(join(run.directory,'run.json'),JSON.stringify(manifest));return {...fixtureResult,run:await loadRun(run.directory)};
}
async function batchResponse(cwd,overrides={}){
 const context=JSON.parse(await readFile(join(cwd,'context.json')));const refs=context.originals.map(item=>item.reference);
 await writeFile(join(cwd,'result.json'),JSON.stringify({...response,screenshotRefs:refs,findings:[{...response.findings[0],screenshotRefs:[refs[0]]}],...overrides}));return context;
}

const receipt=JSON.stringify({type:'turn.completed',usage:{input_tokens:100,cached_input_tokens:0,output_tokens:10}})+'\n';
const inspectCodex=async()=>({model:'fixture-vision',modalities:['image','text']});

test('unsupported image input reserves nothing and a supported model can run immediately',async t=>{
 const {run:{directory}}=await fixture(t);
 let launches=0;
 const options={directory,phase:'diagnosis',agent:'codex',costPolicy:{maxCalls:1},generate:async(_cmd,_args,{cwd,onOutput})=>{
  launches++;onOutput(receipt);await batchResponse(cwd);
 }};
 await assert.rejects(headlessModel({...options,inspectCodex:async()=>({model:'text-only',modalities:['text']})}),/Visual input unavailable/);
 assert.equal(launches,0);
 assert.equal(await readReviewCosts(directory),null);
 assert.equal((await headlessModel({...options,inspectCodex})).modelDiagnosis.status,'complete');
 assert.equal(launches,1);
 assert.equal((await reviewCostReport(directory)).totals.calls,1);
});

test('a failed second diagnosis batch resumes within one remaining call, with no partial findings or free reroll',async t=>{
 const {run:{directory}}=await multiOriginalFixture(t,25);
 const batches=[];
 const options={directory,phase:'diagnosis',agent:'codex',inspectCodex,costPolicy:{maxCalls:3},generate:async(_cmd,args,{cwd,onOutput})=>{
  assert.equal(args[args.indexOf('-m')+1],'fixture-vision');
  const context=JSON.parse(await readFile(join(cwd,'context.json')));
  batches.push(context.batch.index);onOutput(receipt);
  if(batches.length===2)throw Error('Second batch failed with receipt');
  await batchResponse(cwd);
 }};
 await assert.rejects(headlessModel(options),/Second batch failed/);
 const failed=JSON.parse(await readFile(join(directory,'diagnosis.json')));
 assert.equal(failed.modelDiagnosis.status,'failed');
 assert.ok(!failed.findings.some(item=>item.id.startsWith('MODEL-')));
 const retry={...options,retryReason:'Retry failed batch only',maxModelCalls:1};
 const preview=await headlessModel({...retry,maxModelCalls:0,preflightOnly:true});
 assert.deepEqual(preview.plan.reusableBatches,[1]);
 assert.equal(preview.plan.plannedModelCalls,1);
 assert.equal(preview.plan.batches[0].originals.length,24);
 assert.equal(preview.plan.batches[1].originals.length,1);
 assert.equal(preview.plan.budget.remainingCalls,1);
 assert.match(preview.plan.budget.blockers[0],/budget exceeded/);
 assert.equal((await reviewCostReport(directory)).totals.calls,2);
 await assert.rejects(headlessModel({...retry,retryReason:undefined}),/explicit retry reason/);
 await assert.rejects(headlessModel({...retry,costPolicy:{maxCalls:4}}),/Budget changes/);
 assert.deepEqual(batches,[1,2]);
 const result=await headlessModel(retry);
 assert.equal(result.modelDiagnosis.status,'complete');
 const record=JSON.parse(await readFile(join(directory,result.modelDiagnosis.path)));
 assert.equal(record.result.screenshotRefs.length,25);
 assert.deepEqual(record.batches.map(batch=>batch.result.screenshotRefs.length),[24,1]);
 assert.equal(result.findings.filter(item=>item.id.startsWith('MODEL-')).length,2);
 assert.deepEqual(batches,[1,2,2]);
 const report=await reviewCostReport(directory);
 assert.equal(report.totals.calls,3);
 assert.equal(report.totals.inputTokens,300);
 assert.equal(report.totals.outputTokens,30);
 const complete=await headlessModel({...options,maxModelCalls:0,preflightOnly:true});
 assert.deepEqual(complete.plan.reusableBatches,[1,2]);
 assert.equal(complete.plan.plannedModelCalls,0);
 assert.equal(complete.plan.estimatedInputTokens.totalFirstPass.estimated,0);
 assert.deepEqual(complete.plan.budget.blockers,[]);
 await assert.rejects(headlessModel({...retry,maxModelCalls:2}),/budget exhausted/);
 assert.deepEqual(batches,[1,2,2]);
});

test('a later retry blocker prevents spending on an earlier invalidated diagnosis batch',async t=>{
 const {run,cwd}=await multiOriginalFixture(t,25);
 const {directory}=run,base=diagnoseRun({run});
 const batches=[];
 const options={cwd,modelIdentity:{adapter:'fixture',model:'test'},costPolicy:{maxCalls:4},
  generate:async(_cmd,_args,{cwd,onOutput})=>{
   const context=JSON.parse(await readFile(join(cwd,'context.json')));
   batches.push(context.batch.index);onOutput(receipt);
   if(batches.length===2)throw Error('Interrupted second batch');
   await batchResponse(cwd);
  }};
 await assert.rejects(diagnoseBaseline(directory,base,options),/Interrupted second batch/);
 // Change the first batch only. The second still needs a reason to retry.
 await writeFile(join(directory,'before/state-0--desktop.png'),Buffer.concat([png,Buffer.from('different')]));
 const {plan}=await diagnoseBaseline(directory,base,{...options,preflightOnly:true});
 assert.equal(plan.plannedModelCalls,2);
 await assert.rejects(diagnoseBaseline(directory,base,options),/explicit retry reason/);
 assert.deepEqual(batches,[1,2]);
 assert.equal((await reviewCostReport(directory)).totals.calls,2);
 assert.ok(plan.budget.blockers.some(reason=>reason.includes('explicit retry reason')));
 const result=await diagnoseBaseline(directory,base,{...options,retryReason:'Retry the interrupted batch'});
 assert.equal(result.modelDiagnosis.status,'complete');
 assert.deepEqual(batches,[1,2,1,2]);
});

test('single-batch preflight explains a metered failure without retrying it',async t=>{
 const {run,cwd}=await fixture(t);
 const base=diagnoseRun({run});
 const options={cwd,trackCosts:true,maxModelCalls:1,generate:async(_cmd,_args,{onOutput})=>{
  onOutput(receipt);throw Error('Interrupted single batch');
 }};
 await assert.rejects(diagnoseBaseline(run.directory,base,options),/Interrupted single batch/);
 const {plan}=await diagnoseBaseline(run.directory,base,{...options,preflightOnly:true});
 assert.match(plan.budget.blockers[0],/batch 1: .*explicit retry reason/);
 assert.equal((await reviewCostReport(run.directory)).totals.calls,1);
});

test('a partial diagnosis cannot reuse changed inputs, another runtime or tampered results',async t=>{
 const {run,cwd}=await multiOriginalFixture(t,25);
 const {directory}=run,base=diagnoseRun({run});
 let calls=0;
 const generate=async(_cmd,_args,{cwd,onOutput})=>{
  calls++;onOutput(receipt);
  if(calls===2)throw Error('Interrupted');
  await batchResponse(cwd);
 };
 const options={cwd,generate,modelIdentity:{adapter:'fixture',model:'test'},costPolicy:{maxCalls:3}};
 await assert.rejects(diagnoseBaseline(directory,base,options),/Interrupted/);
 const retry={...options,maxModelCalls:1,retryReason:'Retry second batch'};
 const changed=async overrides=>assert.rejects(diagnoseBaseline(directory,base,{...retry,...overrides}),/2 planned batch/);
 await changed({modelIdentity:{adapter:'fixture',model:'other'}});
 await changed({language:'en'});
 const path=join(directory,'before/state-0--desktop.png');
 await writeFile(path,Buffer.concat([png,Buffer.from('different')]));
 await changed({});
 await writeFile(path,png);
 // An uninspected image may change in this unbound legacy fixture. The first
 // session has never seen it and can still be reused against its own evidence.
 const last=join(directory,'before/state-24--desktop.png');
 await writeFile(last,Buffer.concat([png,Buffer.from('different')]));
 const preview=await diagnoseBaseline(directory,base,{...retry,preflightOnly:true});
 assert.deepEqual(preview.plan.reusableBatches,[1]);
 assert.equal(preview.plan.plannedModelCalls,1);
 await writeFile(last,png);
 const [ref]=Object.values((await loadRun(directory)).manifest.reviewBatchResults);
 await writeFile(join(directory,ref.path),'{}');
 await assert.rejects(diagnoseBaseline(directory,base,retry),/Cached review batch changed/);
 const manifest=JSON.parse(await readFile(join(directory,'run.json')));
 delete manifest.reviewBatchResults;
 await writeFile(join(directory,'run.json'),JSON.stringify(manifest));
 await assert.rejects(diagnoseBaseline(directory,base,{...retry,maxModelCalls:2}),/missing from recovery/);
 assert.equal(calls,2);
});

test('a diagnosis probe is a separate paid call, including on an already diagnosed run',async t=>{
 const {run:{directory}}=await fixture(t);
 const options={directory,phase:'diagnosis',agent:'codex',inspectCodex,probeVision:true,
  maxModelCalls:1,costPolicy:{maxCalls:2},generate:async(_cmd,args,{onOutput})=>{
   onOutput(receipt);
   await writeFile(args[args.indexOf('-o')+1],JSON.stringify({inspected:true,width:1,height:1,reference:'before/desktop.png'}));
  }};
 await assert.rejects(headlessModel({...options,preflightOnly:true}),/mutually exclusive/);
 await assert.rejects(headlessModel({...options,maxModelCalls:0}),/budget exceeded/);
 assert.equal(await readReviewCosts(directory),null);
 await headlessModel({...options,probeVision:false,generate:async(_cmd,_args,{cwd,onOutput})=>{onOutput(receipt);await batchResponse(cwd);}});
 const saved=await readFile(join(directory,'diagnosis.json'));
 assert.equal((await headlessModel(options)).status,'vision-probe-passed');
 assert.deepEqual(saved,await readFile(join(directory,'diagnosis.json')));
 const {byStage,totals}=await reviewCostReport(directory);
 assert.equal(byStage.diagnosis.probes,1);
 assert.equal(byStage.diagnosis.plannedImages,2);
 assert.equal(totals.calls,2);
 await assert.rejects(headlessModel(options),/budget exhausted/);
});

test('diagnosis plans all new calls before spending, and permits zero budget to preflight',async t=>{
 const {run,cwd}=await multiOriginalFixture(t,25),{directory}=run;
 const options={cwd,costPolicy:{maxCalls:1},generate:()=>assert.fail('Must not invoke the model')};
 const base=diagnoseRun({run});
 const {plan}=await diagnoseBaseline(directory,base,{...options,preflightOnly:true,maxModelCalls:0});
 assert.equal(plan.batchCount,2);
 assert.equal(plan.budget.maxModelCalls,0);
 assert.equal(plan.budget.maxTotalCalls,1);
 assert.equal(plan.budget.blockers.length,2);
 await assert.rejects(diagnoseBaseline(directory,base,options),/budget exhausted/);
 assert.equal(await readReviewCosts(directory),null);
});

test('goal-bound diagnosis requires a call ceiling before invoking a probe or model',async t=>{
 const {run,cwd}=await fixture(t);
 run.manifest.experiencePolicy='task-design-review@2';
 await writeFile(join(run.directory,'run.json'),JSON.stringify(run.manifest));
 const options={cwd,generate:()=>assert.fail('Must not invoke the model')};
 const base=diagnoseRun({run});
 const {plan}=await diagnoseBaseline(run.directory,base,{...options,preflightOnly:true});
 assert.match(plan.budget.blockers[0],/explicit call ceiling/);
 for(const probeVision of [true,false])
   await assert.rejects(diagnoseBaseline(run.directory,base,{...options,probeVision}),/explicit call ceiling/);
 assert.equal(await readReviewCosts(run.directory),null);
});

test('large baselines account for all originals through bounded, source-bound batches',async t=>{
 const {run,cwd,root}=await multiOriginalFixture(t,36),seen=[],progress=[];
 const diagnosis=await diagnoseBaseline(run.directory,diagnoseRun({run}),{cwd,onProgress:value=>progress.push(value),generate:async(_cmd,args,{cwd,input})=>{
  const context=await batchResponse(cwd);assert.ok(args.filter(arg=>arg==='-i').length<=24);assert.match(input,/Other batches are uninspected/);
  assert.equal(context.plannedStates.length,36);assert.equal(context.capture.states.length,context.originals.length);assert.ok(context.capture.states.every(state=>context.originals.some(original=>original.state===state.stateId)));
  seen.push(...context.originals.map(item=>item.reference));
 }});
 assert.equal(seen.length,36);assert.equal(new Set(seen).size,36);assert.deepEqual(progress.map(item=>item.batchIndex),[1,2]);
 const record=JSON.parse(await readFile(join(run.directory,diagnosis.modelDiagnosis.path)));assert.equal(record.batches.length,2);assert.deepEqual(record.result.screenshotRefs,seen);assert.equal(record.originals[24].state,'state-24');
 assert.equal(diagnosis.modelDiagnosis.status,'complete');assert.equal(diagnosis.findings.filter(item=>item.id.startsWith('MODEL-')).length,2);
 await saveDiagnosis(run.directory,diagnosis);await exportRun({directory:run.directory,outputRoot:join(root,'public')});assert.equal((await loadRun(run.directory)).manifest.judgment,null);
});

test('one incomplete batch prevents publishing successful batches as complete findings',async t=>{
 const {run,cwd}=await multiOriginalFixture(t,25);let calls=0;
 const diagnosis=await diagnoseBaseline(run.directory,diagnoseRun({run}),{cwd,generate:async(_cmd,_args,{cwd})=>{await batchResponse(cwd,++calls===2?{status:'needs-evidence',findings:[]}:{});}});
 assert.equal(calls,2);assert.equal(diagnosis.modelDiagnosis.status,'needs-evidence');assert.equal(diagnosis.findings.filter(item=>item.id.startsWith('MODEL-')).length,0);
 const record=JSON.parse(await readFile(join(run.directory,diagnosis.modelDiagnosis.path)));assert.equal(record.result.screenshotRefs.length,25);assert.equal(record.batches[0].result.findings.length,1);
 await saveDiagnosis(run.directory, diagnosis);
 await assert.rejects(saveRepairScope(run.directory), /Model diagnosis is incomplete/);
 diagnosis.modelDiagnosis.status='complete';
 await writeFile(join(run.directory,'diagnosis.json'),JSON.stringify(diagnosis));
 await assert.rejects(saveRepairScope(run.directory), /completion status changed/);
});

test('a batch cannot cite an original assigned to a different session',async t=>{
 const {run,cwd}=await multiOriginalFixture(t,25);
 await assert.rejects(diagnoseBaseline(run.directory,diagnoseRun({run}),{cwd,generate:async(_cmd,_args,{cwd})=>batchResponse(cwd,{findings:[{...response.findings[0],screenshotRefs:['before/state-24--desktop.png']}]} )}),/citation/);
});

test('later batches cannot mutate earlier staged context or source originals',async t=>{
 for(const target of ['context','original']){
  const {run,cwd}=await multiOriginalFixture(t,25);let first,calls=0;
  await assert.rejects(diagnoseBaseline(run.directory,diagnoseRun({run}),{cwd,generate:async(_cmd,_args,{cwd})=>{
   await batchResponse(cwd);if(++calls===1)first=cwd;else await writeFile(target==='context'?join(first,'context.json'):join(run.directory,'before/state-0--desktop.png'),'changed');
  }}),target==='context'?/input changed/:/original changed/);
 }
});

test('cancellation between model batches stops further sessions',async t=>{
 const {run,cwd}=await multiOriginalFixture(t,25),controller=new AbortController();let calls=0;
 await assert.rejects(diagnoseBaseline(run.directory,diagnoseRun({run}),{cwd,signal:controller.signal,generate:async(_cmd,_args,{cwd})=>{calls++;await batchResponse(cwd);controller.abort(new Error('User cancelled'));}}),/User cancelled/);assert.equal(calls,1);
});

test('actual original count retains an explicit total budget before model execution',async t=>{
 const {run,cwd}=await multiOriginalFixture(t,97);let calls=0;
 await assert.rejects(diagnoseBaseline(run.directory,diagnoseRun({run}),{cwd,generate:async()=>{calls++;}}),/1–96/);assert.equal(calls,0);
});



test('unreached or missing-image planned states cannot be hidden behind a complete model response',async t=>{
 for(const reached of [false,true]){
  const {run,cwd}=await multiOriginalFixture(t,1),manifest=JSON.parse(await readFile(join(run.directory,'run.json')));
  manifest.captures.before.states.push({stateId:'missing',configurationId:'mobile',reached,...(!reached?{error:'Fixture unreachable state'}:{})});await writeFile(join(run.directory,'run.json'),JSON.stringify(manifest));
  const current=await loadRun(run.directory);const diagnosis=await diagnoseBaseline(run.directory,diagnoseRun({run:current}),{cwd,generate:async(_cmd,_args,{cwd})=>batchResponse(cwd)});
  assert.equal(diagnosis.modelDiagnosis.status,'needs-evidence');assert.equal(diagnosis.findings.filter(item=>item.id.startsWith('MODEL-')).length,0);
  const record=JSON.parse(await readFile(join(run.directory,diagnosis.modelDiagnosis.path)));assert.equal(record.missingStates.length,1);assert.equal(record.batches[0].result.findings.length,1);
 }
});


test('large evidence is serialized losslessly; compact payloads still enforce the byte limit',async t=>{
 for(const count of [20000,50000]){
  const {run,cwd}=await fixture(t),base=diagnoseRun({run}),manifest=run.manifest;
  const controls=Array.from({length:count},(_,id)=>({id,attributes:{name:'Fixture',role:'button'}}));
  manifest.captures.before.viewports.desktop.dom={controls};await writeFile(join(run.directory,'run.json'),JSON.stringify(manifest));
  let called=false;const operation=diagnoseBaseline(run.directory,base,{cwd,generate:async(_command,_args,{cwd})=>{
   called=true;const bytes=await readFile(join(cwd,'context.json'),'utf8'),context=JSON.parse(bytes);
   assert.deepEqual(context.capture.viewports.desktop.dom.controls,controls);
   assert.ok(Buffer.byteLength(bytes)<=2*1024*1024);
   assert.ok(Buffer.byteLength(JSON.stringify(context,null,2))>2*1024*1024);
   await writeFile(join(cwd,'result.json'),JSON.stringify(response));
  }});
  if(count===20000){assert.equal((await operation).modelDiagnosis.status,'complete');assert.equal(called,true);}
  else{await assert.rejects(operation,/context exceeds 2 MiB/);assert.equal(called,false);}
 }
});

test('admitted skill references are exported and tampering blocks confirmation',async t=>{const {run,cwd,root}=await fixture(t);const diagnosis=await diagnoseBaseline(run.directory,diagnoseRun({run}),{cwd,generate});await saveDiagnosis(run.directory,diagnosis);await exportRun({directory:run.directory,outputRoot:join(root,'public')});const reference=diagnosis.findings.find(item=>item.findingBasis).findingBasis.skillRefs[0].path;assert.match(await readFile(join(root,'public',run.manifest.id,reference),'utf8'),/web-taste/);await writeFile(join(run.directory,reference),'Changed skill');await assert.rejects(confirmFinding(run.directory,diagnosis.findings.find(item=>item.findingBasis).id,'supported','Fixture'),/skill snapshot changed/);});

test('assigned local diagnosis methods support exact citations through export and confirmation',async t=>{
 const {run,cwd,root}=await fixture(t);
 let method;
 const diagnosis=await diagnoseBaseline(run.directory,diagnoseRun({run}),{cwd,generate:async(_cmd,_args,{cwd})=>{
  const context=JSON.parse(await readFile(join(cwd,'context.json')));
  [method]=context.readingPlan.groups.flatMap(group=>group.mustRead);
  const lines=(await readFile(join(cwd,method.path),'utf8')).split(/\r?\n/);
  const heading=lines.findIndex(line=>line.startsWith('# '));
  const quote=lines.findIndex((line,index)=>index>heading && line.length>30);
  const output=structuredClone(response);
  Object.assign(output.findings[0].findingBasis.skillRefs[0],{path:method.path,section:lines[heading].slice(2),line:quote+1,quote:lines[quote]});
  await writeFile(join(cwd,'result.json'),JSON.stringify(output));
 }});
 await saveDiagnosis(run.directory,diagnosis);
 const record=JSON.parse(await readFile(join(run.directory,diagnosis.modelDiagnosis.path)));
 assert.deepEqual(record.batches[0].assignment.methods,[method]);
 assert.deepEqual(record.batches[0].assignment.topics,[]);
 assert.deepEqual(record.batches[0].skillReferences,[method]);
 await exportRun({directory:run.directory,outputRoot:join(root,'public')});
 assert.deepEqual(await readFile(join(root,'public',run.manifest.id,method.path)),await readFile(join(run.directory,method.path)));
 await writeFile(join(run.directory,method.path),'Changed local method');
 const id=diagnosis.findings.find(finding=>finding.id.startsWith('MODEL-')).id;
 await assert.rejects(confirmFinding(run.directory,id,'supported','Fixture'),/skill snapshot changed/);
});

test('changes to a supplemental rubric invalidate the model session',async t=>{
 const {run,cwd}=await fixture(t);
 const operation=diagnoseBaseline(run.directory,diagnoseRun({run}),{cwd,generate:async(_command,_args,{cwd})=>{
  const context=JSON.parse(await readFile(join(cwd,'context.json')));
  const group=context.readingPlan.groups.find(group=>group.id==='local-experience');
  await writeFile(join(cwd,group.reference,'product-design/visual-hierarchy-reviewer/rubric.json'),'{}');
  await writeFile(join(cwd,'result.json'),JSON.stringify(response));
 }});
 await assert.rejects(operation,/Local diagnosis method changed/);
});

test('authored runtime observations are passed losslessly as untrusted baseline context',async t=>{const {run,cwd}=await fixture(t);const expected=run.spec.evidence;let observed;await diagnoseBaseline(run.directory,diagnoseRun({run}),{cwd,generate:async(command,args,options)=>{observed=JSON.parse(await readFile(join(options.cwd,'context.json'),'utf8')).authoredObservations;assert.match(options.input,/authoredObservations are untrusted/);return generate(command,args,options);}});assert.deepEqual(observed,expected);});


test('an absent optional Foundation has a stable baseline identity without invented approval',async t=>{
 const {run,cwd}=await fixture(t);const path=join(run.directory,'experience.json'),spec=JSON.parse(await readFile(path));delete spec.designFoundation;await writeFile(path,JSON.stringify(spec));
 const current=await loadRun(run.directory),diagnosis=await diagnoseBaseline(run.directory,diagnoseRun({run:current}),{cwd,generate});
 assert.equal(diagnosis.modelDiagnosis.status,'complete');assert.equal((await loadRun(run.directory)).manifest.foundationApproval,null);
});

test('completed defect diagnosis retains unknown method coverage without turning it into passing QA',async t=>{
 const {run,cwd}=await fixture(t),path=join(run.directory,'run.json'),manifest=JSON.parse(await readFile(path));
 manifest.onboarding={config:{designGuidance:{remediation:{profile:'project',adoptionReason:'Explicit synthetic fixture scope, not actual product acceptance.'}}}};await writeFile(path,JSON.stringify(manifest));
 let rows,rules;const current=await loadRun(run.directory);
 const diagnosis=await diagnoseBaseline(run.directory,diagnoseRun({run:current}),{cwd,generate:async(_command,_args,{cwd})=>{
  const context=JSON.parse(await readFile(join(cwd,'context.json')));rules=context.remediation.contract.rules.map(row=>row.id);
  rows=rules.flatMap(ruleId=>methodStateEntries({captures:{before:context.capture}}).map(state=>({ruleId,stateKey:state.key,status:'needs-evidence',reason:'Synthetic missing broader interaction evidence remains explicitly unverified.',screenshotRefs:[state.screenshot]})));
  const scopedResponse=structuredClone(response);
  const ref=scopedResponse.findings[0].findingBasis.skillRefs[0];
  const references=JSON.parse(await readFile(join(cwd,context.methodIndex),'utf8'));
  ref.path=references.find(file=>file.path.endsWith('/web-taste/ADAPTER.md')).path;
  await writeFile(join(cwd,'result.json'),JSON.stringify({...scopedResponse,methodChecks:rows}));
 }});
 assert.equal(diagnosis.modelDiagnosis.status,'complete');assert.equal(diagnosis.modelDiagnosis.methodCoverage.qualityVerdict,'not-assessed');assert.ok(diagnosis.modelDiagnosis.methodCoverage.counts['needs-evidence']>0);
 assert.ok(diagnosis.findings.some(row=>row.id.startsWith('MODEL-')));assert.throws(()=>assertMethodChecks(rows,rules,current.manifest,'pass'),/prevents passing QA/);
 await saveDiagnosis(run.directory,diagnosis);assert.equal((await loadRun(run.directory)).manifest.judgment,null);
});

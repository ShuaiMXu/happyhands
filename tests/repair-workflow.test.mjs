import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {createRun,saveCapture,saveDiagnosis,saveFindingAssessment,saveExecution,saveVisualReview,saveFoundationApproval,saveRepairScope,savePlan,loadRun,verifiedExecutionBrief,confirmFinding,saveEvaluation,saveJudgment,recordAbsentBaseline} from '../packages/harness-core/store.js';
import {readFindingAssessments} from '../packages/harness-core/finding-assessments.js';
import {diagnoseRun} from '../packages/harness-core/diagnosis.js';
import {exportRun} from '../packages/harness-core/export.js';
import {workflowState} from '../packages/harness-core/workflow.js';
import {nextCliCommand} from '../packages/harness-core/next-command.js';
import {evaluateCaptures,evaluateFirstRender} from '../packages/harness-core/evaluate.js';
const spec=JSON.parse(await readFile(new URL('../examples/happyclaw-site/experience.json',import.meta.url),'utf8'));
const capture=phase=>({viewports:{desktop:{screenshot:`${phase}/desktop.png`,width:1280,height:800,status:200,dom:{h1:['Fixture'],actions:[],controls:[],horizontalOverflow:false}}}});
const visualQa=(verdict='pass')=>({schemaVersion:'0.1',skillId:'visual-qa-evaluator',reviewer:{type:'human',name:'Deterministic test fixture',version:'fixture@1'},reviewedAt:'2026-10-13T00:00:00Z',verdict,screenshotRefs:['before/desktop.png','after/desktop.png'],findings:verdict==='fail'?[{id:'UNRESOLVED',title:'Fixture issue',observation:'Test-only regression',impact:4,confidence:'high',screenshotRefs:['after/desktop.png']}]:[],rationale:'Test-only record to verify judgment gates.',limitations:['Fixture, not a model assessment.']});
async function fixture(t,mode='review'){
 const root=await mkdtemp(join(tmpdir(),'repair-workflow-'));t.after(()=>rm(root,{recursive:true,force:true}));
 await mkdir(join(root,'.harness','runs'),{recursive:true});
 const input=structuredClone(spec);
 if(mode==='review'){
  input.evidence=[{id:'E',state:'page',origin:'user-request',observation:'Make the action name explicit'}];
  input.findings=[{id:'TEST_FINDING',title:'Fixture action',evidenceIds:['E'],impact:3,confidence:4,effort:1,proposal:'Make the action name explicit'}];
 }
 const run=await createRun({spec:input,url:'http://127.0.0.1:4321',mode,outputRoot:join(root,'.harness','runs'),id:'stage-test'});
 for(const phase of ['before','after']){await mkdir(join(run.directory,phase));await writeFile(join(run.directory,phase,'desktop.png'),'fixture');}
 if(mode==='review'){
  await saveCapture(run.directory,'before',capture('before'));
  await saveDiagnosis(run.directory,diagnoseRun({run:await loadRun(run.directory)}));
 }
 return {run,root};
}

async function status(run){
 const {manifest}=await loadRun(run.directory);
 const workflow=workflowState(manifest);
 return {workflow,cli:nextCliCommand(workflow,manifest,run.directory)};
}

async function ordinaryCandidates(t){
 const result=await fixture(t),{run}=result;
 const diagnosis=JSON.parse(await readFile(join(run.directory,'diagnosis.json'),'utf8'));
 diagnosis.evidence[0].id='E';
 diagnosis.findings[0].evidenceRefs=['E'];
 diagnosis.evidence[0].source='source-code';
 diagnosis.evidence[0].observation='Synthetic observation, not an explicit user request.';
 diagnosis.findings.push({...diagnosis.findings[0],id:'SECOND',title:'Second candidate'});
 await saveDiagnosis(run.directory,diagnosis);
 return {...result,diagnosis};
}

test('ordinary candidates expose assessment commands before a repair scope can be saved',async t=>{
 const {run}=await ordinaryCandidates(t);
 const state=await status(run);
 assert.equal(state.workflow.stage,'awaiting-confirmation');
 assert.equal(state.workflow.next,'finding-assess');
 assert.equal(state.cli.actor,'agent');
 assert.deepEqual(state.cli.steps.map(step=>step.argv[0]),['finding-assess','finding-assess']);
 assert.deepEqual(state.cli.steps.map(step=>step.argv[step.argv.indexOf('--finding')+1]),['TEST_FINDING','SECOND']);
 assert.ok(state.cli.steps.every(step=>step.argv.includes('E')&&step.needs.VERDICT&&step.needs.NOTE));
 assert.ok(!state.cli.steps.some(step=>step.argv.includes('repair-scope')));
 await assert.rejects(saveRepairScope(run.directory),/Assess candidates/);
 assert.equal((await loadRun(run.directory)).manifest.confirmation,null);
});

test('assessed defects reach the repair plan while excluded candidates stay out',async t=>{
 const {run}=await ordinaryCandidates(t);
 for(const [findingId,verdict]of [['TEST_FINDING','not-issue'],['SECOND','defect']])await saveFindingAssessment(run.directory,{findingId,verdict,note:'Synthetic observed task behavior and checked alternatives',evidenceRefs:['E']});
 const state=await status(run);
 assert.deepEqual(state.workflow.assessmentCandidates,[]);
 assert.equal(state.workflow.next,'repair');
 await saveRepairScope(run.directory);
 const current=await loadRun(run.directory);
 assert.deepEqual(current.manifest.repair.findingIds,['SECOND']);
 await savePlan(run.directory,current.manifest.findingId);
 const brief=await verifiedExecutionBrief(await loadRun(run.directory));
 assert.match(brief,/SECOND/);
 assert.doesNotMatch(brief,/TEST_FINDING/);
 assert.equal(current.manifest.confirmation.authority,'user-delegated');assert.equal(current.manifest.judgment,null);
});

test('pending assessment projection survives scheduling changes and reopens on evidence drift',async t=>{
 const {run,diagnosis}=await ordinaryCandidates(t);
 await saveFindingAssessment(run.directory,{findingId:'TEST_FINDING',verdict:'not-issue',note:'Synthetic counterevidence supports existing behavior',evidenceRefs:['E']});
 diagnosis.findings[1].priority=99;await saveDiagnosis(run.directory,diagnosis);
 assert.deepEqual((await status(run)).workflow.assessmentCandidates.map(item=>item.id),['SECOND']);
 diagnosis.evidence[0].observation='Different synthetic behavior needs a fresh assessment';await saveDiagnosis(run.directory,diagnosis);
 assert.deepEqual((await status(run)).workflow.assessmentCandidates.map(item=>item.id),['TEST_FINDING','SECOND']);
});

test('an assessed individual repair is not blocked by another unassessed candidate',async t=>{
 const {run}=await ordinaryCandidates(t);
 await saveFindingAssessment(run.directory,{findingId:'TEST_FINDING',verdict:'defect',note:'Synthetic reproduced task failure with alternatives checked',evidenceRefs:['E']});
 for(const scope of [{},{findingId:'SECOND'}])await assert.rejects(saveRepairScope(run.directory,scope),/Assess candidates/);
 await saveRepairScope(run.directory,{findingId:'TEST_FINDING'});
 const current=await loadRun(run.directory);
 assert.deepEqual(current.manifest.repair.findingIds,['TEST_FINDING']);
 assert.deepEqual((await readFindingAssessments(current,JSON.parse(await readFile(join(run.directory,'diagnosis.json'))))).map(item=>item.findingId),['TEST_FINDING']);
 await savePlan(run.directory,current.manifest.findingId);
 assert.match(await verifiedExecutionBrief(await loadRun(run.directory)),/TEST_FINDING/);
});

// Older builds allowed a replacement diagnosis (with a valid new file hash)
// while keeping the prior scope and, in legacy runs, an executable plan.
async function replaceDiagnosis(directory,diagnosis) {
 const bytes=JSON.stringify(diagnosis,null,2)+'\n';
 const path=join(directory,'run.json');
 const manifest=JSON.parse(await readFile(path));
 manifest.diagnosis.hash=createHash('sha256').update(bytes).digest('hex');
 await writeFile(join(directory,'diagnosis.json'),bytes);
 await writeFile(path,JSON.stringify(manifest));
}

test('a prior scope cannot generate a plan after the assessed finding disappeared',async t=>{
 const {run:{directory},diagnosis}=await ordinaryCandidates(t);
 await saveFindingAssessment(directory,{findingId:'SECOND',verdict:'defect',note:'Synthetic verified task failure',evidenceRefs:['E']});
 await saveRepairScope(directory,{findingId:'SECOND'});
 diagnosis.findings.pop();
 await replaceDiagnosis(directory,diagnosis);
 await assert.rejects(savePlan(directory,'AUTOMATIC_REPAIR'),/diagnosis changed after scope selection/);
 assert.equal((await loadRun(directory)).manifest.plan,null);
 await assert.rejects(readFile(join(directory,'component-reuse-plan.json')),{code:'ENOENT'});
});

test('a plan without assessment records still requires the exact authorized diagnosis',async t=>{
 const {run:{directory}}=await fixture(t);
 await saveRepairScope(directory);
 await savePlan(directory,'AUTOMATIC_REPAIR');
 const diagnosis=JSON.parse(await readFile(join(directory,'diagnosis.json')));
 for(const change of [{proposal:'A different action for the same ID'},{priority:99}]){
  const changed=structuredClone(diagnosis);
  Object.assign(changed.findings[0],change);
  await replaceDiagnosis(directory,changed);
  await assert.rejects(verifiedExecutionBrief(await loadRun(directory)),/diagnosis changed after scope selection/);
 }
});

test('planning requires confirmation of the selected finding and never executes it',async t=>{
 const {run}=await fixture(t);
 await assert.rejects(savePlan(run.directory,'TEST_FINDING'),/Confirm this finding/);
 await confirmFinding(run.directory,'TEST_FINDING','supported','Make action explicit');
 await assert.rejects(savePlan(run.directory,'SECOND'),/Confirm this finding/);
 await savePlan(run.directory,'TEST_FINDING');
 assert.equal((await status(run)).workflow.stage,'needs-execution');
 const {manifest}=await loadRun(run.directory);
 assert.equal(manifest.findingId,'TEST_FINDING');
 assert.equal(manifest.execution,null);
});

test('automatic repair binds every eligible candidate without inventing human verification or acceptance',async t=>{
 const {run}=await fixture(t);
 const diagnosis=JSON.parse(await readFile(join(run.directory,'diagnosis.json'),'utf8'));
 diagnosis.findings.push({...diagnosis.findings[0],id:'SECOND',title:'Second repair'});
 diagnosis.findings.push({...diagnosis.findings[0],id:'STALE',verificationStatus:'stale-candidate'});
 await saveDiagnosis(run.directory,diagnosis);
 await assert.rejects(saveRepairScope(run.directory),/Assess candidates before repair-scope: SECOND/);
 await saveFindingAssessment(run.directory,{findingId:'SECOND',verdict:'defect',note:'Synthetic independent check of the second candidate',evidenceRefs:['spec:E']});
 await saveRepairScope(run.directory);
 let current=await loadRun(run.directory);
 assert.deepEqual(current.manifest.repair.findingIds,['TEST_FINDING','SECOND']);
 assert.equal(current.manifest.confirmation.authority,'user-delegated');
 assert.equal(current.manifest.judgment,null);
 await savePlan(run.directory,current.manifest.findingId);current=await loadRun(run.directory);
 const brief=await verifiedExecutionBrief(current);
 assert.match(brief,/SECOND/);assert.match(brief,/Skip false positives/);assert.doesNotMatch(brief,/## Human-confirmed scope/);
 const file=join(run.directory,'repair-request.json'),request=JSON.parse(await readFile(file,'utf8'));request.candidates[0].proposal='Tampered scope';await writeFile(file,JSON.stringify(request));
 await assert.rejects(verifiedExecutionBrief(await loadRun(run.directory)),/Repair request changed/);
});

test('automatic repair rejects incomplete diagnosis and unknown individual issues',async t=>{
 const {run}=await fixture(t);
 await assert.rejects(saveRepairScope(run.directory,{findingId:'UNKNOWN'}),/No current evidence-backed/);
 const diagnosis=JSON.parse(await readFile(join(run.directory,'diagnosis.json'),'utf8'));diagnosis.modelDiagnosis={status:'failed',summary:'Interrupted',limitations:['Test fixture']};await saveDiagnosis(run.directory,diagnosis);
 await assert.rejects(saveRepairScope(run.directory),/diagnosis is incomplete/);
 assert.equal((await loadRun(run.directory)).manifest.confirmation,null);
});

test('next carries exact prior authorization into the bound repair command without acting on a changed diagnosis', async t => {
 const {run}=await fixture(t);
 const cli=fileURLToPath(new URL('../scripts/harness.mjs',import.meta.url));
 const invoke=async (...args)=>JSON.parse((await promisify(execFile)(process.execPath,[cli,...args])).stdout);
 const next=(...args)=>invoke('next','--run',run.directory,...args);
 assert.equal((await next()).cli.actor,'user');
 await assert.rejects(next('--authorized-finding','UNKNOWN'),/No current evidence-backed/);
 const approved=await next('--authorized-finding','TEST_FINDING');
 assert.equal(approved.cli.actor,'agent');
 const [step]=approved.cli.steps;
 assert.deepEqual(step.argv.slice(0,-1),['repair-scope','--run',run.directory,'--finding','TEST_FINDING','--diagnosis-hash']);
 assert.equal((await loadRun(run.directory)).manifest.confirmation,null);

 const diagnosis=JSON.parse(await readFile(join(run.directory,'diagnosis.json'),'utf8'));
 diagnosis.findings.push({...diagnosis.findings[0],id:'SECOND'});
 await saveDiagnosis(run.directory,diagnosis);
 await assert.rejects(invoke(...step.argv),/diagnosis changed/);
 assert.equal((await loadRun(run.directory)).manifest.confirmation,null);
 const current=await next('--authorized-finding','TEST_FINDING');
 await invoke(...current.cli.steps[0].argv);
 const {manifest}=await loadRun(run.directory);
 assert.deepEqual(manifest.repair.findingIds,['TEST_FINDING']);
 assert.equal(manifest.confirmation.authority,'user-delegated');
 assert.equal(manifest.judgment,null);
 assert.equal((await next()).stage,'needs-plan');
 assert.deepEqual(await invoke(...current.cli.steps[0].argv),manifest);
 const planned=await savePlan(run.directory,manifest.findingId);
 assert.deepEqual(await invoke(...current.cli.steps[0].argv),planned);
 await assert.rejects(invoke(...step.argv),/diagnosis changed/);
 assert.equal((await next()).stage,'needs-execution');
});

test('repair retries preserve the recorded scope and cannot replace manual confirmation',async t=>{
 const {run:{directory}}=await ordinaryCandidates(t);
 for(const findingId of ['TEST_FINDING','SECOND']){
  await saveFindingAssessment(directory,{findingId,verdict:'defect',note:'Synthetic task failure with counterevidence checked',evidenceRefs:['E']});
 }
 await saveRepairScope(directory);
 const planned=await savePlan(directory,'AUTOMATIC_REPAIR');
 const readArtifacts=()=>Promise.all(['run.json','experience.json','repair-request.json',planned.plan.path].map(path=>readFile(join(directory,path))));
 const original=await readArtifacts();
 assert.deepEqual(await saveRepairScope(directory),planned);
 await assert.rejects(saveRepairScope(directory,{findingId:'SECOND'}),/different repair scope/);
 await assert.rejects(confirmFinding(directory,'SECOND','supported','Another scope'),/delegated repair scope/);
 assert.deepEqual(await readArtifacts(),original);
 const {run:manual}=await fixture(t);
 await confirmFinding(manual.directory,'TEST_FINDING','supported','Synthetic confirmation');
 const confirmed=await readFile(join(manual.directory,'run.json'));
 await assert.rejects(saveRepairScope(manual.directory),/confirmation is already recorded/);
 assert.deepEqual(await readFile(join(manual.directory,'run.json')),confirmed);
});

test('legacy requests can replay the exact effective set without migration or scope expansion',async t=>{
 for(const scope of [{findingId:'SECOND'},{}]){
  const {run:{directory}}=await ordinaryCandidates(t);
  for(const findingId of ['TEST_FINDING','SECOND']){
   await saveFindingAssessment(directory,{findingId,verdict:'defect',note:'Synthetic verified task failure',evidenceRefs:['E']});
  }
  const manifest=await saveRepairScope(directory,scope);
  const path=join(directory,'repair-request.json');
  const request=JSON.parse(await readFile(path));
  delete request.selection;
  const legacy=JSON.stringify(request);
  await writeFile(path,legacy);
  manifest.repair.hash=createHash('sha256').update(legacy).digest('hex');
  await writeFile(join(directory,'run.json'),JSON.stringify(manifest));
  const planned=await savePlan(directory,'AUTOMATIC_REPAIR');
  assert.deepEqual(await saveRepairScope(directory,scope),planned);
  if(scope.findingId)await assert.rejects(saveRepairScope(directory),/changed after scope selection/);
  assert.deepEqual((await loadRun(directory)).manifest,planned);
  assert.equal(await readFile(path,'utf8'),legacy);
 }
});

async function evaluated(t){
 const {run}=await fixture(t);
 await confirmFinding(run.directory,'TEST_FINDING','supported','Make the fixture action explicit');
 await savePlan(run.directory,'TEST_FINDING');
 await saveExecution(run.directory,{exitCode:0});
 await saveCapture(run.directory,'after',capture('after'));
 const {captures}=(await loadRun(run.directory)).manifest;
 await saveEvaluation(run.directory,evaluateCaptures(captures.before,captures.after));
 return run;
}

test('structural evaluation never invents QA or a human decision and failed QA allows only rejection',async t=>{
 const run=await evaluated(t);
 assert.equal((await status(run)).workflow.stage,'needs-visual-qa');
 await saveVisualReview(run.directory,visualQa('fail'));
 assert.equal((await status(run)).workflow.stage,'visual-qa-failed');
 await assert.rejects(saveJudgment(run.directory,'accept','Fixture'),/did not pass independent Visual QA/);
 await assert.rejects(saveJudgment(run.directory,'reject',''),/reason for rejecting/);
 await saveJudgment(run.directory,'reject','Test-only rejected regression');
 assert.equal((await status(run)).workflow.stage,'complete');
 await assert.rejects(saveJudgment(run.directory,'accept'),/already has a judgment/);
});

test('passing QA waits for an explicit decision with an optional acceptance reason',async t=>{
 const run=await evaluated(t);
 await saveVisualReview(run.directory,visualQa());
 assert.equal((await status(run)).workflow.stage,'awaiting-judgment');
 assert.equal((await loadRun(run.directory)).manifest.judgment,null);
 await assert.rejects(saveJudgment(run.directory,undefined,'Fixture'),/Choose accept or reject/);
 await saveJudgment(run.directory,'accept');
 const {judgment}=(await loadRun(run.directory)).manifest;
 assert.equal(judgment.reason,'');
 assert.ok(Number.isFinite(Date.parse(judgment.at)));
});

test('bootstrap uses absence and explicit foundation approval instead of confirming an invented finding',async t=>{
 const {run}=await fixture(t,'bootstrap');
 await recordAbsentBaseline(run.directory,'Test fixture has no initial page');
 assert.equal((await status(run)).workflow.stage,'needs-foundation-approval');
 await assert.rejects(savePlan(run.directory),/foundation/i);
 const foundation=structuredClone(spec.designFoundation);foundation.status='approved';for(const entry of [...foundation.tokens,...foundation.components,...foundation.patterns,...foundation.brand.assets])entry.status='approved';
 await saveFoundationApproval(run.directory,{schemaVersion:'0.1',foundationVersion:'1.0.0',reviewer:{type:'human',name:'Test fixture'},reason:'Fixture only',foundation});
 await savePlan(run.directory);
 assert.equal((await loadRun(run.directory)).manifest.findingId,null);
 await saveCapture(run.directory,'after',capture('after'));
 await saveEvaluation(run.directory,evaluateFirstRender(capture('after')));
 assert.equal((await loadRun(run.directory)).manifest.evaluation.kind,'first-render');
});

test('pending bootstrap control records never masquerade as captured evidence',async t=>{
 const {run,root}=await fixture(t,'bootstrap');
 await assert.rejects(exportRun({directory:run.directory,outputRoot:join(root,'strict-export')}),/Nothing to publish/);
 const result=await exportRun({directory:run.directory,outputRoot:join(root,'pending-export'),allowPendingBootstrap:true});
 assert.deepEqual(result.summary.captured,{before:false,after:false});assert.equal(result.summary.executed,false);assert.equal(result.summary.judgment,null);
});

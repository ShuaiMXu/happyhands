import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {createWorkbench} from '../packages/workbench/service.js';
import {createRun,saveCapture,saveDiagnosis,saveFindingAssessment,saveExecution,saveVisualReview,saveFoundationApproval,saveRepairScope,savePlan,loadRun,verifiedExecutionBrief,saveOnboarding} from '../packages/harness-core/store.js';
import {primaryActionForStage} from '../packages/harness-core/primary-action.js';
import {readFindingAssessments} from '../packages/harness-core/finding-assessments.js';
import {exportRun} from '../packages/harness-core/export.js';
import {loadProjectConfig} from '../packages/harness-core/onboard.js';
import {messages} from '../apps/designer/messages.js';
const spec=JSON.parse(await readFile(new URL('../examples/happyclaw-site/experience.json',import.meta.url),'utf8'));
export const capture=phase=>({viewports:{desktop:{screenshot:`${phase}/desktop.png`,width:1280,height:800,status:200,dom:{h1:['Fixture'],actions:[],controls:[],horizontalOverflow:false}}}});
export const visualQa=(verdict='pass')=>({schemaVersion:'0.1',skillId:'visual-qa-evaluator',reviewer:{type:'human',name:'Deterministic test fixture',version:'fixture@1'},reviewedAt:'2026-10-13T00:00:00Z',verdict,screenshotRefs:['before/desktop.png','after/desktop.png'],findings:verdict==='fail'?[{id:'UNRESOLVED',title:'Fixture issue',observation:'Test-only regression',impact:4,confidence:'high',screenshotRefs:['after/desktop.png']}]:[],rationale:'Test-only record to verify judgment gates.',limitations:['Fixture, not a model assessment.']});
async function fixture(t,mode='review',dependencies={}){
 const root=await mkdtemp(join(tmpdir(),'primary-action-'));t.after(()=>rm(root,{recursive:true,force:true}));
 await mkdir(join(root,'.harness','runs'),{recursive:true});
 const run=await createRun({spec,url:'http://127.0.0.1:4321',mode,outputRoot:join(root,'.harness','runs'),id:'stage-test'});
 for(const phase of ['before','after']){await mkdir(join(run.directory,phase));await writeFile(join(run.directory,phase,'desktop.png'),'fixture');}
 const specPath=join(root,'experience.json'),configPath=join(root,'project.json');await writeFile(specPath,JSON.stringify(spec));await writeFile(configPath,JSON.stringify({version:'0.1',spec:specPath,repo:root,url:'http://127.0.0.1:4321',mode}));
 const service=createWorkbench(root,{inspectRepository:async()=>({root,commit:'a'.repeat(40),dirty:false}),previewReachable:async()=>false,...dependencies});t.after(()=>service.close());await service.bind(run.manifest.id,configPath);
 if(mode==='review'){await saveCapture(run.directory,'before',capture('before'));await saveDiagnosis(run.directory,{schemaVersion:'0.1',evaluatorVersion:'fixture@1',experienceScore:{status:'insufficient-evidence'},findings:[{id:'TEST_FINDING',title:'Fixture action',evidenceRefs:['E'],impact:3,confidence:4,effort:1,priority:12,verificationStatus:'authored-candidate',sources:[{type:'experience-spec',id:'TEST_FINDING'}],proposal:'Make the action name explicit'}],evidence:[{id:'E',source:'authored-sample',type:'authored-observation',observation:'Synthetic user explicitly requests a clearer action name.'}]});}
 return {service,run,root};
}
async function terminal(service,job){for(let i=0;i<400;i++){const next=await service.jobs.get(job.id);if(!['queued','running','cancelling'].includes(next.status))return next;await new Promise(r=>setTimeout(r,10));}throw Error('Timed out');}
async function advance(service,stage,extra={}){const job=await service.advance({runId:'stage-test',expectedStage:stage,...extra});const final=await terminal(service,job);assert.equal(final.status,'succeeded',final.error);return final;}
async function planned(t){const result=await fixture(t);await advance(result.service,'awaiting-confirmation',{confirmed:true,findingId:'TEST_FINDING',note:'Make the fixture action explicit'});return result;}

async function ordinaryCandidates(t,dependencies={}){
 const result=await fixture(t,'review',dependencies),{root,run}=result;
 const configPath=join(root,'project.json'),config=JSON.parse(await readFile(configPath,'utf8'));config.start={command:'node',args:[]};await writeFile(configPath,JSON.stringify(config));
 await saveOnboarding(run.directory,{repository:{root,commit:'a'.repeat(40),dirty:false}});
 const diagnosis=JSON.parse(await readFile(join(run.directory,'diagnosis.json'),'utf8'));
 diagnosis.evidence[0].source='source-code';
 diagnosis.evidence[0].observation='Synthetic observation, not an explicit user request.';
 diagnosis.findings.push({...diagnosis.findings[0],id:'SECOND',title:'Second candidate'});
 await saveDiagnosis(run.directory,diagnosis);
 return {...result,diagnosis};
}

test('ordinary candidates expose assessment commands before a repair job can start',async t=>{
 let executions=0;
 const {service,run}=await ordinaryCandidates(t,{execute:async()=>{executions++;}});
 const current=await loadRun(run.directory),state=await service.state(run.manifest.id);
 assert.equal(state.workflow.stage,'awaiting-confirmation');
 assert.equal(state.workflow.next,'finding-assess');
 assert.equal(primaryActionForStage(state.workflow.stage,{...current.manifest,...state.workflow}).kind,'agent-command');
 assert.equal(state.cli.actor,'agent');
 assert.deepEqual(state.cli.steps.map(step=>step.argv[0]),['finding-assess','finding-assess']);
 assert.deepEqual(state.cli.steps.map(step=>step.argv[step.argv.indexOf('--finding')+1]),['TEST_FINDING','SECOND']);
 assert.ok(state.cli.steps.every(step=>step.argv.includes('E')&&step.needs.VERDICT&&step.needs.NOTE));
 assert.ok(!state.cli.steps.some(step=>step.argv.includes('repair-scope')));
 await assert.rejects(service.advance({runId:run.manifest.id,expectedStage:'awaiting-confirmation',repairRequested:true}),/Continue with the commands/);
 assert.equal((await service.jobs.list()).length,0);assert.equal(executions,0);
 assert.equal((await loadRun(run.directory)).manifest.confirmation,null);
});

test('assessed defects reach the existing repair job while excluded candidates stay out',async t=>{
 let executions=0;
 const {service,run}=await ordinaryCandidates(t,{execute:async()=>{executions++;throw Error('Fixture reached isolated execution');}});
 for(const [findingId,verdict]of [['TEST_FINDING','not-issue'],['SECOND','defect']])await saveFindingAssessment(run.directory,{findingId,verdict,note:'Synthetic observed task behavior and checked alternatives',evidenceRefs:['E']});
 const state=await service.state(run.manifest.id);
 assert.deepEqual(state.workflow.assessmentCandidates,[]);
 assert.equal(primaryActionForStage(state.workflow.stage,state.workflow).kind,'repair');
 const result=await terminal(service,await service.advance({runId:run.manifest.id,expectedStage:'awaiting-confirmation',repairRequested:true}));
 assert.match(result.error,/Fixture reached isolated execution/);assert.equal(executions,1);
 const current=await loadRun(run.directory);
 assert.deepEqual(current.manifest.repair.findingIds,['SECOND']);
 assert.equal(current.manifest.confirmation.authority,'user-delegated');assert.equal(current.manifest.judgment,null);
});

test('pending assessment projection survives scheduling changes and reopens on evidence drift',async t=>{
 const {service,run,diagnosis}=await ordinaryCandidates(t);
 await saveFindingAssessment(run.directory,{findingId:'TEST_FINDING',verdict:'not-issue',note:'Synthetic counterevidence supports existing behavior',evidenceRefs:['E']});
 diagnosis.findings[1].priority=99;await saveDiagnosis(run.directory,diagnosis);
 assert.deepEqual((await service.state(run.manifest.id)).workflow.assessmentCandidates.map(item=>item.id),['SECOND']);
 diagnosis.evidence[0].observation='Different synthetic behavior needs a fresh assessment';await saveDiagnosis(run.directory,diagnosis);
 assert.deepEqual((await service.state(run.manifest.id)).workflow.assessmentCandidates.map(item=>item.id),['TEST_FINDING','SECOND']);
});

test('an assessed individual repair is not blocked by another unassessed candidate',async t=>{
 let executions=0;
 const {service,run}=await ordinaryCandidates(t,{execute:async()=>{executions++;throw Error('Fixture reached selected repair');}});
 await saveFindingAssessment(run.directory,{findingId:'TEST_FINDING',verdict:'defect',note:'Synthetic reproduced task failure with alternatives checked',evidenceRefs:['E']});
 for(const scope of [{},{findingId:'SECOND'}])await assert.rejects(service.advance({runId:run.manifest.id,expectedStage:'awaiting-confirmation',repairRequested:true,...scope}),/Continue with the commands/);
 assert.equal((await service.jobs.list()).length,0);
 const job=await service.action({runId:run.manifest.id,action:'repair',repairRequested:true,findingId:'TEST_FINDING'});
 const result=await terminal(service,job);assert.match(result.error,/Fixture reached selected repair/);
 assert.equal(executions,1);
 const current=await loadRun(run.directory);
 assert.deepEqual(current.manifest.repair.findingIds,['TEST_FINDING']);
 assert.deepEqual((await readFindingAssessments(current,JSON.parse(await readFile(join(run.directory,'diagnosis.json'))))).map(item=>item.findingId),['TEST_FINDING']);
});

test('every reachable workflow stage has exactly one translated primary action',()=>{
 const stages=['needs-baseline','needs-experience-audit','needs-design-decision','needs-diagnosis-report','diagnosis-needs-evidence','needs-diagnosis','awaiting-confirmation','needs-plan','needs-execution','needs-after-capture','needs-structural-evaluation','needs-visual-qa','awaiting-judgment','complete','onboarding-failed','finding-stale','execution-failed','boundary-breached','visual-qa-needs-evidence','visual-qa-failed','needs-absent-baseline','needs-foundation-approval','needs-first-render-plan'];
 for(const stage of stages){const action=primaryActionForStage(stage);assert.equal(action.stage,stage);assert.ok(action.kind);assert.ok(messages[action.label],action.label);assert.ok(messages[action.description],action.description);}
 assert.equal(primaryActionForStage('unknown'),null);
 const diagnosis=primaryActionForStage('complete',{completionKind:'diagnosis'});assert.equal(diagnosis.kind,'agent-command');assert.equal(diagnosis.label,'查看诊断报告');assert.ok(messages[diagnosis.label]);assert.ok(messages[diagnosis.description]);
});
test('scope confirmation prepares a durable plan without executing; action overrides cannot bypass approval',async t=>{
 const {service}=await fixture(t);
 await assert.rejects(service.advance({runId:'stage-test',expectedStage:'needs-execution',confirmed:true}),/stage changed/);
 await assert.rejects(service.advance({runId:'stage-test',expectedStage:'awaiting-confirmation',findingId:'TEST_FINDING',note:'fixture'}),/repair request/);
 await advance(service,'awaiting-confirmation',{confirmed:true,findingId:'TEST_FINDING',note:'Make action explicit',action:'execute'});
 assert.equal((await service.state('stage-test')).workflow.stage,'needs-execution');assert.equal((await service.localRun('stage-test')).manifest.execution,null);
 await assert.rejects(service.advance({runId:'stage-test',expectedStage:'needs-plan',findingId:'INVENTED',action:'execute'}),/stage changed/);
 const current=await service.localRun('stage-test');assert.equal(current.manifest.findingId,'TEST_FINDING');assert.equal(current.manifest.execution,null);
 await assert.rejects(service.advance({runId:'stage-test',expectedStage:'needs-execution',findingId:'TEST_FINDING'}),/repair request/);
});

test('automatic repair binds every eligible candidate without inventing human verification or acceptance',async t=>{
 const {run}=await fixture(t);
 const diagnosis=JSON.parse(await readFile(join(run.directory,'diagnosis.json'),'utf8'));
 diagnosis.findings.push({...diagnosis.findings[0],id:'SECOND',title:'Second repair'});
 diagnosis.findings.push({...diagnosis.findings[0],id:'STALE',verificationStatus:'stale-candidate'});
 await saveDiagnosis(run.directory,diagnosis);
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
 await assert.rejects(invoke(...current.cli.steps[0].argv),/confirmation is already recorded/);
});

for(const resume of [false,true])test(`one click ${resume?'resumes a bound scope':'prepares scope and plan'} before isolated execution`,async t=>{
 let calls=0;
 const {service,run,root}=await fixture(t,'review',{execute:async()=>{calls++;throw Error('Fixture stopped before editing');}});
 const configPath=join(root,'project.json'),config=JSON.parse(await readFile(configPath,'utf8'));config.start={command:'node',args:[]};await writeFile(configPath,JSON.stringify(config));
 await saveOnboarding(run.directory,{repository:{root,commit:'a'.repeat(40),dirty:false}});
 if(resume)await saveRepairScope(run.directory);
 const stage=resume?'needs-plan':'awaiting-confirmation';
 const job=await service.advance({runId:'stage-test',expectedStage:stage,repairRequested:true});
 const result=await terminal(service,job);assert.equal(result.status,'failed');assert.match(result.error,/Fixture stopped before editing/);
 const current=await loadRun(run.directory);
 assert.equal(calls,1);assert.equal(current.manifest.confirmation.authority,'user-delegated');assert.ok(current.manifest.plan.briefHash);assert.equal(current.manifest.execution,null);assert.equal(current.manifest.judgment,null);
});

test('repair preflight rejects a read-only preview before editing or binding a scope',async t=>{
 let calls=0;const {service,run,root}=await fixture(t,'review',{execute:async()=>{calls++;}});
 await saveOnboarding(run.directory,{repository:{root,commit:'a'.repeat(40),dirty:false}});
 await assert.rejects(service.advance({runId:'stage-test',expectedStage:'awaiting-confirmation',repairRequested:true}),/runnable project preview/);
 assert.equal(calls,0);assert.equal((await loadRun(run.directory)).manifest.confirmation,null);
});
test('simultaneous submissions create one task and stale queued actions cannot mutate evidence',async t=>{
 const {service,run}=await fixture(t);let release;const blocker=await service.jobs.start({kind:'fixture-blocker'},()=>new Promise(r=>{release=r;}));
 while(!release)await new Promise(r=>setTimeout(r,5));
 const input={runId:'stage-test',expectedStage:'awaiting-confirmation',confirmed:true,findingId:'TEST_FINDING',note:'Fixture confirmation'};
 const requests=await Promise.allSettled([service.advance(input),service.advance(input)]);
 assert.equal(requests.filter(r=>r.status==='fulfilled').length,1);
 const job=requests.find(r=>r.status==='fulfilled').value;
 await assert.rejects(service.advance(input),/already running/);
 const manifest=JSON.parse(await readFile(join(run.directory,'run.json'),'utf8'));manifest.onboarding={status:'failed',error:'Fixture changed stage'};await writeFile(join(run.directory,'run.json'),JSON.stringify(manifest));
 release();await terminal(service,blocker);const final=await terminal(service,job);assert.equal(final.status,'failed');assert.match(final.error,/stage changed/);assert.equal((await service.localRun('stage-test')).manifest.confirmation,null);
});
test('structural evaluation never invents QA or a human decision; failed QA allows only rejection',async t=>{
 const {service,run}=await planned(t);await saveExecution(run.directory,{exitCode:0});await saveCapture(run.directory,'after',capture('after'));
 await advance(service,'needs-structural-evaluation');assert.equal((await service.state('stage-test')).workflow.stage,'needs-visual-qa');
 await saveVisualReview(run.directory,visualQa('fail'));
 await assert.rejects(service.advance({runId:'stage-test',expectedStage:'visual-qa-failed',decision:'accept',reason:'Fixture'}),/only allows rejection/);
 await assert.rejects(service.advance({runId:'stage-test',expectedStage:'visual-qa-failed',decision:'reject',reason:''}),/reason is required/);
 await advance(service,'visual-qa-failed',{decision:'reject',reason:'Test-only rejected regression'});assert.equal((await service.state('stage-test')).workflow.stage,'complete');
 await assert.rejects(service.advance({runId:'stage-test',expectedStage:'complete'}),/Explicit plan or source/);
});
test('passing QA waits for an explicit decision with an optional acceptance reason',async t=>{
 const {service,run}=await planned(t);await saveExecution(run.directory,{exitCode:0});await saveCapture(run.directory,'after',capture('after'));await advance(service,'needs-structural-evaluation');await saveVisualReview(run.directory,visualQa());
 assert.equal((await service.state('stage-test')).workflow.stage,'awaiting-judgment');assert.equal((await service.localRun('stage-test')).manifest.judgment,null);
 await assert.rejects(service.advance({runId:'stage-test',expectedStage:'awaiting-judgment',reason:'Fixture'}),/Choose accept or reject/);
 await advance(service,'awaiting-judgment',{decision:'accept'});
 assert.equal((await service.localRun('stage-test')).manifest.judgment.reason,'');
 assert.ok(Number.isFinite(Date.parse((await service.localRun('stage-test')).manifest.judgment.at)));
});
test('bootstrap uses absence and explicit foundation approval instead of confirming an invented finding',async t=>{
 const {service,run}=await fixture(t,'bootstrap');await advance(service,'needs-absent-baseline',{reason:'Test fixture has no initial page'});
 await assert.rejects(service.advance({runId:'stage-test',expectedStage:'needs-foundation-approval',action:'plan'}),/foundation form/);
 const foundation=structuredClone(spec.designFoundation);foundation.status='approved';for(const entry of [...foundation.tokens,...foundation.components,...foundation.patterns,...foundation.brand.assets])entry.status='approved';
 await saveFoundationApproval(run.directory,{schemaVersion:'0.1',foundationVersion:'1.0.0',reviewer:{type:'human',name:'Test fixture'},reason:'Fixture only',foundation});
 await advance(service,'needs-first-render-plan',{findingId:'INVENTED'});assert.equal((await service.localRun('stage-test')).manifest.findingId,null);
 await saveCapture(run.directory,'after',capture('after'));await advance(service,'needs-structural-evaluation');assert.equal((await service.localRun('stage-test')).manifest.evaluation.kind,'first-render');
});
test('unconnected local records cannot be changed through the primary action endpoint',async t=>{
 const {service,root}=await fixture(t);await rm(join(root,'.harness','workbench-projects','stage-test.json'));
 await assert.rejects(service.advance({runId:'stage-test',expectedStage:'awaiting-confirmation',confirmed:true,findingId:'TEST_FINDING',note:'Fixture'}),/no local project connection/);
});

test('reconnecting preserves the complete capture plan, routes and startup environment',async t=>{
 const {service,root}=await fixture(t);
 const planPath=join(root,'capture-plan.json'),configPath=join(root,'project.json');
 const plan={schemaVersion:'0.1',adapter:'web',configurations:[{id:'desktop',viewport:{width:1280,height:800}}],states:[{id:'home',start:{url:'http://127.0.0.1:4321/'},actions:[]}]};
 await writeFile(planPath,JSON.stringify(plan));const config=JSON.parse(await readFile(configPath,'utf8'));Object.assign(config,{capturePlan:'capture-plan.json',routes:['/'],browser:'chrome',timeoutMs:45000,start:{command:'node',args:['preview.mjs'],env:{FIXTURE_ENV:'retained'},cwd:root}});await writeFile(configPath,JSON.stringify(config));
 const connected=await service.configure({runId:'stage-test',repo:root,url:'http://127.0.0.1:4321/',start:{command:'node',args:['fixed-preview.mjs']}});
 const next=await loadProjectConfig(connected.configPath);assert.deepEqual(next.capturePlanDocument,plan);assert.equal(next.capturePlanPath,planPath);assert.deepEqual(next.routes,['/']);assert.equal(next.timeoutMs,45000);assert.deepEqual(next.start.env,{FIXTURE_ENV:'retained'});assert.deepEqual(next.start.args,['fixed-preview.mjs']);
});
test('pending bootstrap control records never masquerade as captured evidence',async t=>{
 const {run,root}=await fixture(t,'bootstrap');
 await assert.rejects(exportRun({directory:run.directory,outputRoot:join(root,'strict-export')}),/Nothing to publish/);
 const result=await exportRun({directory:run.directory,outputRoot:join(root,'pending-export'),allowPendingBootstrap:true});
 assert.deepEqual(result.summary.captured,{before:false,after:false});assert.equal(result.summary.executed,false);assert.equal(result.summary.judgment,null);
});

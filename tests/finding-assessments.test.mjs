import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {createRun,loadRun,saveCapture,saveDiagnosis,saveFindingAssessment,saveRepairScope,confirmFinding} from '../packages/harness-core/store.js';
import {diagnoseProduct} from '../packages/harness-core/diagnose-product.js';
import {diagnoseRun,overridePriority} from '../packages/harness-core/diagnosis.js';
import {readFindingAssessments} from '../packages/harness-core/finding-assessments.js';
import {buildQuickstartInputs,requestEvidence} from '../packages/harness-core/quickstart.js';
import {workflowState} from '../packages/harness-core/workflow.js';
import {buildRunReport} from '../packages/harness-core/report.js';
import {exportRun} from '../packages/harness-core/export.js';
import {savePlan,verifiedExecutionBrief} from '../packages/harness-core/store.js';
import sample from '../examples/happyclaw-site/experience.json' with {type:'json'};
import authoredSample from '../examples/vibe-coded-app/experience.json' with {type:'json'};

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1sAAAAASUVORK5CYII=','base64');
async function fixture(t,{raw=false,referenceLineEnding='native',input}={}){
 const root=await mkdtemp(join(tmpdir(),'finding-assessment-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const spec=structuredClone(input??{...sample,findings:[],evidence:[]});
 const {directory}=await createRun({spec,url:'http://localhost',outputRoot:root});
 await mkdir(join(directory,'before'));await writeFile(join(directory,'before/desktop.png'),png);
 await saveCapture(directory,'before',{viewports:{desktop:{screenshot:'before/desktop.png',width:1,height:1,status:200,dom:{controls:[],actions:[],horizontalOverflow:false}}}});
 let diagnosis;
 if(input){
  diagnosis=diagnoseRun({run:await loadRun(directory)});
  await saveDiagnosis(directory,diagnosis);
 }else if(raw){
  diagnosis=diagnoseRun({run:await loadRun(directory)});
  diagnosis.findings.push({id:'RAW-SIZE',title:'Small measured target',rootKey:'raw-size',evidenceRefs:['capture:before:desktop'],sources:[{type:'deterministic',id:'target-size'}],verificationStatus:'review-target',impact:3,confidence:5,effort:1,priority:15,proposal:'Enlarge the measured target'});
  await saveDiagnosis(directory,diagnosis);
 }else{
  diagnosis=await diagnoseProduct(directory,{cwd:join(root,'model'),generate:async(_command,_args,{cwd})=>{
   const context=JSON.parse(await readFile(join(cwd,'context.json'))),refs=JSON.parse(await readFile(join(cwd,context.methodIndex)));
   const ref=refs.find(item=>item.path.endsWith('/review-product/SKILL.md'));
   const source=await readFile(join(cwd,ref.path),'utf8');
   const referenceText=referenceLineEnding==='CRLF'?source.replace(/\r?\n/g,'\r\n'):source;
   const lines=referenceText.split(/\r?\n/);
   const heading=lines.findIndex(value=>/^#{1,6}\s+/.test(value));
   const line=lines.findIndex((value,index)=>index>heading&&value.length>20&&!value.startsWith('#'));
   const section=lines.slice(0,line+1).filter(value=>/^#{1,6}\s+/.test(value)).at(-1).replace(/^#{1,6}\s+/, '');
   const findingBasis={policyVersion:'clear-defects@1',kind:'defect',category:'functional',observed:'Synthetic observed blocked action',expected:'Synthetic action should complete',whyWrong:'Synthetic user task cannot complete',reproduction:['Synthetic action trace only'],alternativesChecked:['Synthetic normal alternatives checked'],skillRefs:[{path:ref.path,section,line:line+1,quote:lines[line],application:'Synthetic fixture judgment only',authority:'principle'}]};
   await writeFile(join(cwd,'result.json'),JSON.stringify({status:'complete',summary:'Synthetic two-candidate diagnosis',screenshotRefs:['before/desktop.png'],limitations:['Protocol fixture only, not actual UI evidence.'],findings:['First','Second'].map(title=>({title,observation:'Synthetic observed action',proposal:'Synthetic scoped repair',confidence:'high',impact:3,effort:1,screenshotRefs:['before/desktop.png'],findingBasis}))}));
  }});
 }
 if(!raw&&!input)assert.equal(diagnosis.findings.length,2,'The synthetic model fixture must pass actual citation admission before testing repair judgments.');
 return {directory,root,diagnosis,ids:diagnosis.findings.map(item=>item.id)};
}
const assess=(directory,diagnosis,id,verdict,note='Synthetic observed behavior and checked alternatives')=>saveFindingAssessment(directory,{findingId:id,verdict,note,evidenceRefs:diagnosis.findings.find(item=>item.id===id).evidenceRefs});

test('CRLF method references produce valid candidates before judgment checks',async t=>{
 const {directory,diagnosis,ids}=await fixture(t,{referenceLineEnding:'CRLF'});
 assert.equal(ids.length,2);
 await assert.rejects(saveRepairScope(directory),/Assess candidates before repair-scope/);
 await assess(directory,diagnosis,ids[0],'not-issue','Synthetic counterevidence excludes this candidate');
 assert.equal((await readFindingAssessments(await loadRun(directory),diagnosis))[0].verdict,'not-issue');
});

test('reprioritizing candidates preserves existing non-issue judgments',async t=>{
 const {directory,diagnosis,ids}=await fixture(t);
 await assess(directory,diagnosis,ids[0],'not-issue','Synthetic runtime evidence confirms the existing behavior is correct');
 overridePriority(diagnosis,ids[1],99,'Synthetic scheduling change, not new defect evidence');
 await saveDiagnosis(directory,diagnosis);
 const run=await loadRun(directory);
 const judgments=await readFindingAssessments(run,diagnosis);
 assert.equal(judgments.length,1);
 assert.equal(judgments[0].findingId,ids[0]);
 assert.equal(judgments[0].verdict,'not-issue');
 await assert.rejects(saveRepairScope(directory,{findingId:ids[0]}),/No current evidence-backed/);
 assert.equal(run.manifest.diagnosisState.reportableFindingCount,1);
});

test('changed evidence still invalidates judgments after rank-only changes are excluded',async t=>{
 const {directory,diagnosis}=await fixture(t,{raw:true});
 await assess(directory,diagnosis,'RAW-SIZE','not-issue','Synthetic runtime counterevidence supports the existing behavior');
 diagnosis.evidence[0].facts.status=500;
 await saveDiagnosis(directory,diagnosis);
 assert.deepEqual(await readFindingAssessments(await loadRun(directory),diagnosis),[]);
});

test('raw numeric candidates cannot be batch-repaired or promoted by a defect label',async t=>{
 const {directory,diagnosis}=await fixture(t,{raw:true});
 await assert.rejects(saveRepairScope(directory),/No current evidence-backed/);
 await assert.rejects(assess(directory,diagnosis,'RAW-SIZE','defect'),/Raw measurements/);
 await assess(directory,diagnosis,'RAW-SIZE','not-issue','Synthetic measured target has an equivalent reachable action');
 await assert.rejects(saveRepairScope(directory,{findingId:'RAW-SIZE'}),/No current evidence-backed/);
 assert.equal((await loadRun(directory)).manifest.confirmation,null);
});

test('authorization alone cannot repair a model candidate; exclusions survive scope selection',async t=>{
 const {directory,diagnosis,ids}=await fixture(t);
 await assert.rejects(saveRepairScope(directory),/Assess candidates before repair-scope/);
 await assess(directory,diagnosis,ids[0],'defect');
 await assert.rejects(saveRepairScope(directory),/Assess candidates before repair-scope/);
 await assess(directory,diagnosis,ids[1],'not-issue','Synthetic counterevidence proves the original behavior is correct');
 await assert.rejects(confirmFinding(directory,ids[1],'supported','Synthetic delegated permission'),/not a confirmed defect/);
 await saveRepairScope(directory);
 const run=await loadRun(directory);
 assert.deepEqual(run.manifest.repair.findingIds,[ids[0]]);
 assert.equal(run.manifest.confirmation.authority,'user-delegated');
 assert.equal(run.manifest.judgment,null);
 const request=JSON.parse(await readFile(join(directory,'repair-request.json')));
 assert.equal(request.candidates[0].assessment.verdict,'defect');
 assert.equal(request.assessmentHash,run.manifest.findingAssessments.hash);
 await assert.rejects(assess(directory,diagnosis,ids[1],'defect'),/before confirmation/);
});

test('unverified candidates remain unmodified; all excluded candidates end with a diagnostic report',async t=>{
 const {directory,root,diagnosis,ids}=await fixture(t);
 const original=await readFile(join(directory,'diagnosis.json'),'utf8');
 await assess(directory,diagnosis,ids[0],'needs-evidence','Synthetic still image does not establish keyboard behavior');
 await assess(directory,diagnosis,ids[1],'not-issue','Synthetic runtime counterevidence disproves the static claim');
 await assert.rejects(saveRepairScope(directory),/No current evidence-backed/);
 const run=await loadRun(directory);
 assert.equal(workflowState(run.manifest).stage,'needs-diagnosis-report');
 const report=await buildRunReport({directory});assert.equal(report.findings,0);
 assert.equal(workflowState((await loadRun(directory)).manifest).stage,'complete');
 const html=await readFile(report.path,'utf8');
 assert.match(html,/needs-evidence/);
 assert.match(html,/not-issue/);
 assert.match(html,/Operator assessments do not grant human acceptance\./);
 assert.equal(await readFile(join(directory,'diagnosis.json'),'utf8'),original);
 const exported=await exportRun({directory,outputRoot:join(root,'export')});
 const ref=(await loadRun(directory)).manifest.findingAssessments;
 assert.ok(await readFile(join(root,'export',run.manifest.id,ref.path)));
 assert.equal((await loadRun(directory)).manifest.execution,null);
 assert.equal((await loadRun(directory)).manifest.judgment,null);
 assert.ok(exported);
});

test('judgments require candidate-owned evidence, are idempotent and reject tampering',async t=>{
 const {directory,diagnosis,ids}=await fixture(t);
 await assert.rejects(saveFindingAssessment(directory,{findingId:ids[0],verdict:'defect',note:'Synthetic valid reason',evidenceRefs:['made-up']}),/actual diagnosis evidence/);
 await assess(directory,diagnosis,ids[0],'not-issue');
 const before=(await loadRun(directory)).manifest.findingAssessments;
 await assess(directory,diagnosis,ids[0],'not-issue');
 assert.deepEqual((await loadRun(directory)).manifest.findingAssessments,before);
 await writeFile(join(directory,before.path),'Changed judgment');
 await assert.rejects(saveRepairScope(directory),/assessment record changed/);
 await assert.rejects(readFindingAssessments(await loadRun(directory),diagnosis),/assessment record changed/);
});

test('the authorized CLI next step requests operator judgment without another model call',async t=>{
 const {directory,diagnosis,ids}=await fixture(t);
 const cli=fileURLToPath(new URL('../scripts/harness.mjs',import.meta.url));
 const invoke=async(...args)=>JSON.parse((await promisify(execFile)(process.execPath,[cli,...args])).stdout);
 const pending=await invoke('next','--run',directory);
 assert.equal(pending.cli.actor,'agent');
 assert.deepEqual(pending.cli.steps.map(step=>step.argv[0]),['finding-assess','finding-assess']);
 assert.equal(pending.next,'finding-assess');
 const next=await invoke('next','--run',directory,'--authorized-finding',ids[0]);
 assert.equal(next.cli.actor,'agent');assert.equal(next.cli.steps[0].argv[0],'finding-assess');
 assert.ok(next.cli.steps[0].argv.includes(diagnosis.findings[0].evidenceRefs[0]));
 await invoke('finding-assess','--run',directory,'--finding',ids[0],'--verdict','defect','--note','Synthetic reproduced task failure with normal alternatives checked','--evidence',diagnosis.findings[0].evidenceRefs[0]);
 const judged=await invoke('next','--run',directory,'--authorized-finding',ids[0]);
 assert.equal(judged.cli.steps[0].argv[0],'repair-scope');
});

test('a diagnosis cannot turn an observation into a request without a matching intake record',async t=>{
 const {directory,diagnosis}=await fixture(t,{raw:true});
 const finding=diagnosis.findings[0];finding.verificationStatus='authored-candidate';finding.sources=[{type:'experience-spec',id:finding.id}];
 await saveDiagnosis(directory,diagnosis);
 await assert.rejects(saveRepairScope(directory),/Assess candidates before repair-scope/);
 const evidence=diagnosis.evidence.find(item=>item.id===finding.evidenceRefs[0]);
 evidence.type='authored-observation';evidence.source='authored-sample';evidence.observation='Synthetic user explicitly requests this design change.';
 await saveDiagnosis(directory,diagnosis);
 await assert.rejects(saveRepairScope(directory),/Assess candidates before repair-scope/);
 evidence.source='user-request';
 await saveDiagnosis(directory,diagnosis);
 await assert.rejects(saveRepairScope(directory),/Assess candidates before repair-scope/);
});

test('authored sample observations need assessment even with --all or exact authorization',async t=>{
 const {directory}=await fixture(t,{input:authoredSample});
 const cli=fileURLToPath(new URL('../scripts/harness.mjs',import.meta.url));
 const invoke=(...args)=>promisify(execFile)(process.execPath,[cli,...args,'--run',directory]);
 const pending=(await loadRun(directory)).manifest.diagnosisState.assessmentCandidates;
 assert.deepEqual(pending.map(item=>item.id).sort(),['F1','F2']);
 const next=JSON.parse((await invoke('next','--authorized-finding','F1')).stdout);
 assert.equal(next.cli.steps[0].argv[0],'finding-assess');
 await assert.rejects(invoke('repair-scope','--all','true'),/Assess candidates before repair-scope/);
 await assert.rejects(saveRepairScope(directory,{findingId:'F1'}),/Assess candidates before repair-scope/);
 assert.equal((await loadRun(directory)).manifest.confirmation,null);
});

test('only the exact quickstart request bypasses assessment, including legacy quickstart specs',async t=>{
 const request='Keep the calendar\nand show the next renewal date';
 for(const legacy of [false,true]){
  const {spec}=buildQuickstartInputs({repo:'.',url:'http://localhost',task:'Review renewals',request});
  assert.equal(spec.evidence[0].origin,'user-request');
  if(legacy)spec.evidence[0].origin='authored-sample';
  spec.evidence.push(...authoredSample.evidence);
  spec.findings.push(...structuredClone(authoredSample.findings));
  spec.findings.find(item=>item.id==='F1').evidenceIds.push('E-request');
  assert.deepEqual(requestEvidence(spec).map(item=>item.observation),['User request: '+request]);
  const {directory,diagnosis}=await fixture(t,{input:spec});
  const pending=(await loadRun(directory)).manifest.diagnosisState.assessmentCandidates;
  assert.deepEqual(pending.map(item=>item.id).sort(),['F1','F2']);
  await assert.rejects(saveRepairScope(directory),/Assess candidates before repair-scope/);
  await assert.rejects(saveRepairScope(directory,{findingId:'F1'}),/Assess candidates before repair-scope/);
  for(const [findingId,mutate] of [
   ['REQUEST',draft=>draft.evidence[0].observation='Different user request'],
   ['REQUEST',draft=>draft.findings.find(item=>item.id==='REQUEST').proposal='A different change'],
   ['REQUEST',draft=>draft.findings.find(item=>item.id==='REQUEST').evidenceRefs=['spec:E1']],
   ['F1',draft=>draft.findings.find(item=>item.id==='F1').evidenceRefs=['spec:E-request']]
  ]){
   const draft=structuredClone(diagnosis);
   mutate(draft);
   await saveDiagnosis(directory,draft);
   await assert.rejects(saveRepairScope(directory,{findingId}),/Assess candidates before repair-scope/);
  }
  await saveDiagnosis(directory,diagnosis);
  await saveRepairScope(directory,{findingId:'REQUEST'});
  const run=await loadRun(directory);
  assert.deepEqual(run.manifest.repair.findingIds,['REQUEST']);
  assert.equal(run.manifest.findingAssessments,undefined);
  assert.equal(run.manifest.confirmation.authority,'user-delegated');
 }
});

test('one user request cannot authorize multiple hand-authored observations',async t=>{
 const input=structuredClone(authoredSample);
 input.evidence.push({id:'ask',origin:'user-request',state:'page',observation:'Keep the calendar'});
 for(const item of input.findings)item.evidenceIds=['ask'];
 const {directory}=await fixture(t,{input});
 assert.deepEqual((await loadRun(directory)).manifest.diagnosisState.assessmentCandidates.map(item=>item.id).sort(),['F1','F2']);
 await assert.rejects(saveRepairScope(directory),/Assess candidates before repair-scope/);
});

test('a changed judgment record blocks execution after scope and plan are bound',async t=>{
 const {directory,diagnosis,ids}=await fixture(t);
 for(const id of ids)await assess(directory,diagnosis,id,'defect');
 await saveRepairScope(directory);
 await savePlan(directory,'AUTOMATIC_REPAIR');
 let run=await loadRun(directory);await verifiedExecutionBrief(run);
 await writeFile(join(directory,run.manifest.findingAssessments.path),'Changed assessment after planning');
 run=await loadRun(directory);
 await assert.rejects(verifiedExecutionBrief(run),/assessment record changed/);
});

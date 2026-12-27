import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createRun,loadRun,saveCapture,saveDiagnosis,saveRepairScope,confirmFinding,savePlan,saveEvaluation,readVerifiedExecutionPlan} from '../packages/harness-core/store.js';
import {buildQuickstartInputs} from '../packages/harness-core/quickstart.js';
import {verificationHash} from '../packages/harness-core/verification.js';
import {saveExperienceRecord, CURRENT_EXPERIENCE_POLICY as version} from '../packages/harness-core/experience-orchestration.js';
import {readQuickReview,saveQuickReview,horizontalReview} from '../packages/harness-core/quick-review.js';
import {repairRoute,replayTargetedChange} from '../packages/harness-core/repair-routing.js';
import {buildRunReport} from '../packages/harness-core/report.js';
import {workflowState} from '../packages/harness-core/workflow.js';
import {nextCliCommand} from '../packages/harness-core/next-command.js';
import {diagnoseRun} from '../packages/harness-core/diagnosis.js';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1sAAAAASUVORK5CYII=','base64');
const url = 'http://localhost:4391/setup';
const screenshot = 'before/page--phone.png';
const task = 'Check the installation label';
const entry = () => ({
  stateId:'page', configurationId:'phone', reached:true, status:200, screenshot, finalUrl:url,
  start:{url}, width:390, height:844, actions:[], screenshotSize:{width:1,height:1}, documentSize:{width:390,height:844},
  dom:{language:'en', visibleCopy:['Download now'], actions:[], controls:[], h1:['Setup'], horizontalOverflow:false,
    horizontalLayout:{viewport:390,content:390,local:[{tag:'pre',viewport:340,content:810}],crossing:[]}}
});

async function fixture(t, extra = []) {
  const root = await mkdtemp(join(tmpdir(),'hh-read-only-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const {spec} = buildQuickstartInputs({repo:root,url,task,request:'Change Download now to Install'});
  const {directory} = await createRun({spec,url,outputRoot:root,experiencePolicy:version});
  await mkdir(join(directory,'before'));
  await writeFile(join(directory,screenshot),png);
  await saveCapture(directory,'before',{states:[entry(),...extra],verificationOriginalHashes:{[screenshot]:verificationHash(png)}});
  return directory;
}

test('geometry alone never promotes page overflow or a screenshot crop to a defect', () => {
  const state = entry();
  assert.equal(horizontalReview(state).verdict,'not-issue');
  state.dom.horizontalLayout.content = state.documentSize.width = 701;
  state.dom.horizontalOverflow = true;
  assert.equal(horizontalReview(state).verdict,'needs-evidence');
  state.dom.horizontalLayout.crossing.push({tag:'button',left:8,right:701});
  assert.equal(horizontalReview(state).verdict,'defect');
  state.documentSize.width = 390;
  assert.equal(horizontalReview(state).verdict,'needs-evidence');
});

test('an unreachable key state yields a read-only missing-evidence report and no action', async t => {
  const directory = await fixture(t,[{stateId:'open',configurationId:'phone',reached:false,error:'Menu <unavailable>',start:{url},width:390,height:844}]);
  const review = await saveQuickReview(directory);
  assert.equal(review.verdict,'needs-evidence');
  assert.match(review.untested[0],/Menu/);
  assert.equal((await loadRun(directory)).manifest.confirmation,null);
  assert.equal(workflowState((await loadRun(directory)).manifest).stage,'needs-diagnosis-report');
  const report = await buildRunReport({directory});
  const html = await readFile(report.path,'utf8');
  assert.match(html,/Menu &lt;unavailable&gt;/);
  assert.doesNotMatch(html,/Menu <unavailable>/);
  const {manifest} = await loadRun(directory);
  assert.equal(workflowState(manifest).completionKind,'quick-review');
  assert.deepEqual(nextCliCommand(workflowState(manifest),manifest,directory).steps,[]);
  await writeFile(report.path,'changed');
  assert.equal(workflowState((await loadRun(directory)).manifest).stage,'needs-diagnosis-report');
  await assert.rejects(confirmFinding(directory,'REQUEST','supported','an edit'),/read-only/);
  await assert.rejects(saveRepairScope(directory,{findingId:'REQUEST'}),/authorization/);
  await assert.rejects(savePlan(directory,'REQUEST'),/experience audit/);
});

test('a task assessment requires its own evidence, remains separate from formal findings and rejects drift', async t => {
  const directory = await fixture(t);
  const assessment = {verdict:'defect', observation:'An install label says Download now',expected:'Install',
    impact:'Unclear whether installation starts', reproduction:['Open setup'], alternativesChecked:'Compared the target action',
    untested:['Keyboard submission'],screenshotRefs:[screenshot]};
  await assert.rejects(saveQuickReview(directory,{...assessment,screenshotRefs:['before/other.png']}),/original/);
  await assert.rejects(saveQuickReview(directory,{...assessment,verdict:'needs-evidence',untested:[]}),/Invalid quick/);
  const review = await saveQuickReview(directory,assessment);
  assert.equal(review.scope,'task');
  assert.equal(review.verdict,'defect');
  assert.equal((await buildRunReport({directory})).findings,0);
  const run = await loadRun(directory);
  assert.deepEqual(await readQuickReview(run),review);
  await writeFile(join(directory,screenshot),Buffer.concat([png,Buffer.from('drift')]));
  await assert.rejects(buildRunReport({directory}),/originals changed/);
});

test('shared components, writes, conflicting evidence, unknown impact and multiple routes expand verification', () => {
  const change = {kind:'link',from:'/old',to:'/new'};
  const state = entry();
  state.dom.controls = [{tag:'a',href:'/old',label:'Get started'}];
  const manifest = {confirmation:{verdict:'supported'},captures:{before:{states:[state]}}};
  const decision = {components:[{consumers:['Setup']}],problemIds:['label'],repairImpact:'local',targetedChange:change};
  const route = override => repairRoute(manifest,{audit:{task:{goal:{kind:'repair'}}},decision:{...decision,...override}});
  assert.equal(route().mode,'targeted');
  const after = structuredClone(state);
  after.dom.controls[0].href = '/new';
  manifest.captures.after = {states:[after]};
  assert.equal(replayTargetedChange(manifest,route()).status,'pass');
  after.dom.language = 'fr';
  assert.equal(replayTargetedChange(manifest,route()).status,'needs-evidence');
  after.dom.language = 'en';
  after.dom.controls[0].href = '/wrong';
  assert.equal(replayTargetedChange(manifest,route()).status,'fail');
  for (const risk of ['shared','write','conflict','cross-page','unknown']) assert.equal(route({risk}).mode,'full');
  assert.match(route({components:[{consumers:['Setup','Help']}]}).reason,/shared/);
  manifest.captures.before.states.push({...state,stateId:'another',finalUrl:url+'/other'});
  assert.match(route().reason,/more than one page/);
});

test('review-only audit delivers the original report, then explicit approval unlocks a single bound targeted repair', async t => {
  const directory = await fixture(t);
  const methods = [{path:'review-product/SKILL.md',application:'Check the primary setup action.'}];
  const goal = {version:'design-goal@1',kind:'review',requestQuote:task,criteria:['Check the label']};
  const audit = {version,surface:'app-screen',task:{originalRequest:task,goal,user:'Developer',scenario:'Setup',outcome:'Install',
    constraints:[],operatorProposals:[],assumptions:[],scope:'Setup label',outOfScope:'Checkout'},
    journey:[{step:'Setup',userQuestion:'How to install?',action:'Read the instructions',observation:'Download now',screenshotRefs:[screenshot],unknowns:[]}],
    issues:[{id:'label',kind:'user-request',problem:'Change the label',impact:'Clearer installation instructions',rootCause:'Old copy',priority:'medium',screenshotRefs:[screenshot]}],methods};
  await assert.rejects(saveExperienceRecord(directory,'audit',{...audit,task:{...audit.task,goal:{...goal,allowedChanges:['any']}}}),/allowedChanges/);
  await assert.rejects(saveExperienceRecord(directory,'audit',{...audit,task:{...audit.task,goal:{...goal,kind:'repair'}}}),/allowedChanges/);
  await saveExperienceRecord(directory,'audit',audit);
  await saveDiagnosis(directory,diagnoseRun({run:await loadRun(directory)}));
  assert.equal(workflowState((await loadRun(directory)).manifest).stage,'needs-diagnosis-report');
  await buildRunReport({directory});
  assert.equal(workflowState((await loadRun(directory)).manifest).stage,'complete');
  await assert.rejects(confirmFinding(directory,'REQUEST','supported','approved'),/read-only/);
  await assert.rejects(saveRepairScope(directory,{findingId:'REQUEST'}),/authorization/);
  await assert.rejects(saveRepairScope(directory,{authorization:'Edit all'}),/Batch/);
  const scope = {findingId:'REQUEST',authorization:'Only change Download now to Install.'};
  await saveRepairScope(directory,scope);
  await assert.rejects(saveRepairScope(directory,{...scope,authorization:'Change everything'}),/differs/);
  const decision = {version, findingId:'AUTOMATIC_REPAIR',problemIds:['label'],readingOrder:['Setup','Install'],grouping:'Keep the same block',
    primaryAction:'Install',content:{show:['Install'],merge:[],defer:[],reason:'Match requested action'},layout:'No layout change',
    components:[{source:'Install label',consumers:['Setup'],states:['default'],decision:'Change the local label'}],
    alternatives:[{kind:'preserve',description:'Keep Download now',benefit:'No code edits',cost:'Different label'}],chosen:'Install',
    whyBetterForTask:'Names the next step',tradeoffs:'A shorter label',verification:[{criterion:'Install',method:'Compare label',expectedEvidence:'Matched originals'}],
    repairImpact:'local',targetedChange:{kind:'copy',from:'Download now',to:'Install'},methods};
  await saveExperienceRecord(directory,'decision',decision);
  await savePlan(directory,'AUTOMATIC_REPAIR');
  const run = await loadRun(directory);
  assert.equal(run.manifest.plan.repairRoute.mode,'targeted');
  assert.match((await readVerifiedExecutionPlan(run)).brief,/Only change Download now/);
  const after = entry();
  after.screenshot = 'after/page--phone.png';
  after.dom.visibleCopy = ['Install'];
  await saveCapture(directory,'after',{states:[after]});
  const saved = await saveEvaluation(directory,{views:{}});
  assert.equal(saved.evaluation.targeted.status,'pass');
});

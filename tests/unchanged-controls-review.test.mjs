import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PNG} from 'pngjs';
import sample from '../examples/happyclaw-site/experience.json' with {type:'json'};
import {createRun,saveCapture,saveEvaluation,confirmFinding,saveVisualReview,saveReviewAttachment,loadRun} from '../packages/harness-core/store.js';
import {readVisualReviewBinding} from '../packages/harness-core/visual-review-binding.js';
import {verificationHash} from '../packages/harness-core/verification.js';
import {runAiVisualReview} from '../packages/harness-core/ai-review.js';
import {CURRENT_VISUAL_REVIEW_PROTOCOL} from '../packages/harness-core/review-retry.js';

const image=value=>{const png=new PNG({width:1,height:1});png.data.set([value,value,value,255]);return PNG.sync.write(png);};
const controlImage=image(220),beforeImage=image(20),afterImage=image(80);
const role='pixel-and-dom-identical-regression-control-not-an-improvement';
const control=()=>({stateId:'control',configurationId:'desktop',before:'before/control--desktop.png',after:'after/control--desktop.png',sha256:verificationHash(controlImage),role});
const review=()=>({schemaVersion:'0.1',skillId:'visual-qa-evaluator',reviewer:{type:'model',name:'Synthetic fixture only',version:CURRENT_VISUAL_REVIEW_PROTOCOL+'; fixture'},reviewedAt:new Date().toISOString(),verdict:'needs-evidence',screenshotRefs:['before/target--desktop.png','after/target--desktop.png'],unchangedRegressionControls:[control()],findings:[],rationale:'Synthetic proof validation fixture.',limitations:['No real interface or model assessment.']});

async function fixture(t,{mutateEntries,changedControl=false}={}){
  const root=await mkdtemp(join(tmpdir(),'unchanged-controls-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const spec=structuredClone(sample);
  spec.evidence=[{id:'E-TARGET',state:'target',observation:'Synthetic target state',origin:'browser'}];
  spec.findings=[{id:'F-TARGET',title:'Synthetic target change',evidenceIds:['E-TARGET'],impact:4,confidence:4,effort:2,proposal:'Change only target'}];
  const {directory}=await createRun({spec,url:'http://localhost',outputRoot:root,id:'controls'});
  for(const phase of ['before','after']){
    if(phase==='after')await confirmFinding(directory,'F-TARGET','supported','Synthetic fixture scope');
    await mkdir(join(directory,phase));
    await writeFile(join(directory,phase,'target--desktop.png'),phase==='before'?beforeImage:afterImage);
    await writeFile(join(directory,phase,'control--desktop.png'),changedControl&&phase==='after'?afterImage:controlImage);
    const entries=['target','control'].map(stateId=>({stateId,configurationId:'desktop',width:1,height:1,reached:true,start:{url:'http://localhost/'+stateId},actions:[],screenshot:`${phase}/${stateId}--desktop.png`,dom:{h1:[stateId==='target'?phase:'Static control'],actions:[]}}));
    mutateEntries?.(entries,phase);
    await saveCapture(directory,phase,{states:entries});
  }
  await saveEvaluation(directory,{status:'fixture'});
  return {directory,root};
}

test('verified unchanged controls satisfy coverage without claiming their images were inspected',async t=>{
  const {directory}=await fixture(t),candidate=review();
  await saveVisualReview(directory,candidate);
  const run=await loadRun(directory),bound=await readVisualReviewBinding(run,run.manifest.visualReviews[0],{requireBound:true});
  assert.deepEqual(bound.review.screenshotRefs,candidate.screenshotRefs);
  assert.equal(bound.record.originals.length,4);
  assert.deepEqual(bound.review.unchangedRegressionControls,[control()]);
});

test('imported reviews reject invented pairs, mismatched originals and duplicate controls',async t=>{
  for(const [label,change] of [
    ['state',row=>{row.stateId='invented';}],
    ['configuration',row=>{row.configurationId='invented';}],
    ['unmatched original',row=>{row.after='after/target--desktop.png';}],
    ['opposite phase',row=>{row.before='after/control--desktop.png';}],
    ['duplicate',(_row,candidate)=>{candidate.unchangedRegressionControls.push(control());}]
  ])await t.test(label,async sub=>{
    const {directory}=await fixture(sub),candidate=review();change(candidate.unchangedRegressionControls[0],candidate);
    await assert.rejects(saveVisualReview(directory,candidate),/actual matched|distinct/);
    assert.equal((await loadRun(directory)).manifest.visualReviews.length,0);
  });
});

test('imported reviews verify both original hashes and reject fabricated unchanged claims',async t=>{
  for(const kind of ['wrong hash','changed image'])await t.test(kind,async sub=>{
    const {directory}=await fixture(sub,{changedControl:kind==='changed image'}),candidate=review();
    if(kind==='wrong hash')candidate.unchangedRegressionControls[0].sha256='0'.repeat(64);
    await assert.rejects(saveVisualReview(directory,candidate),/SHA-256 does not match both/);
    assert.equal((await loadRun(directory)).manifest.visualReviews.length,0);
  });
});

test('unchanged controls require equal DOM and captured route, action and display context',async t=>{
  for(const kind of ['DOM','route','action','fontScale','unreached','full-page'])await t.test(kind,async sub=>{
    const {directory}=await fixture(sub,{mutateEntries(entries,phase){
      if(phase!=='after')return;
      const entry=entries[1];
      if(kind==='DOM')entry.dom.h1=['Changed'];
      if(kind==='route')entry.start.url='http://localhost/another-route';
      if(kind==='action')entry.actions=[{type:'click',selector:'#open'}];
      if(kind==='fontScale')entry.fontScale=1.5;
      if(kind==='unreached')entry.reached=false;
      if(kind==='full-page')entry.captureMode='full-page';
    }});
    await assert.rejects(saveVisualReview(directory,review()),/equal captured DOM and task context/);
  });
});

test('an unchanged confirmed task must still be inspected',async t=>{
  const {directory}=await fixture(t),run=await loadRun(directory);
  run.spec.evidence[0].state='control';await writeFile(join(directory,'experience.json'),JSON.stringify(run.spec));
  await assert.rejects(saveVisualReview(directory,review()),/cannot replace confirmed-task/);
});

test('a counter-evidence state must still be inspected',async t=>{
  const {directory}=await fixture(t);
  const evidence=await saveReviewAttachment(directory,{screenshot:'after/control--desktop.png',fingerprint:verificationHash(controlImage),image:beforeImage,notes:'Synthetic counter-evidence only.'});
  const candidate=review();candidate.attempt={kind:'evidence-retry',previousReviewPath:'reviews/visual-qa-evaluator.json',previousReviewHash:'0'.repeat(64),previousReferenceHash:'0'.repeat(64),fromProtocol:CURRENT_VISUAL_REVIEW_PROTOCOL,toProtocol:CURRENT_VISUAL_REVIEW_PROTOCOL,reason:'Synthetic proof exclusion',evidenceIds:[evidence.id],evidenceHash:'0'.repeat(64)};
  // Validate the evidence exemption directly; save also validates the parent
  // retry contract before it reaches binding validation.
  const {assertUnchangedRegressionControls}=await import('../packages/harness-core/unchanged-regression-control-proof.js');
  await assert.rejects(assertUnchangedRegressionControls(await loadRun(directory),candidate),/counter-evidence/);
});

// Simulate a previously admitted binding: internally consistent metadata and
// current evidence hashes must not make an untrue control claim valid on read.
async function rewriteBoundReview(directory,reference,mutate){
  const candidate=JSON.parse(await readFile(join(directory,reference.path)));
  mutate(candidate);
  const bytes=JSON.stringify(candidate);await writeFile(join(directory,reference.path),bytes);
  const binding=JSON.parse(await readFile(join(directory,reference.evidenceBinding.path)));
  binding.reviewHash=verificationHash(bytes);
  const raw=JSON.stringify(binding);await writeFile(join(directory,reference.evidenceBinding.path),raw);
  return {...reference,evidenceBinding:{...reference.evidenceBinding,hash:verificationHash(raw)}};
}

test('bound reads revalidate unchanged control claims even when the sidecar is self-consistent',async t=>{
  for(const kind of ['state','hash'])await t.test(kind,async sub=>{
    const {directory}=await fixture(sub);await saveVisualReview(directory,review());
    const run=await loadRun(directory),reference=await rewriteBoundReview(directory,run.manifest.visualReviews[0],candidate=>{
      if(kind==='state')candidate.unchangedRegressionControls[0].stateId='invented';
      else candidate.unchangedRegressionControls[0].sha256='0'.repeat(64);
    });
    await assert.rejects(readVisualReviewBinding(run,reference,{requireBound:true}),/actual matched|SHA-256/);
  });
});

test('changed control originals invalidate an existing bound review',async t=>{
  const {directory}=await fixture(t);await saveVisualReview(directory,review());
  const run=await loadRun(directory);await writeFile(join(directory,'before/control--desktop.png'),beforeImage);
  await assert.rejects(readVisualReviewBinding(run,run.manifest.visualReviews[0]),/SHA-256/);
});

test('bound reads validate captured control context and task scope independently of the context sidecar check',async t=>{
  for(const kind of ['DOM','route','task scope'])await t.test(kind,async sub=>{
    const {directory}=await fixture(sub);await saveVisualReview(directory,review());
    const run=await loadRun(directory),reference=run.manifest.visualReviews[0];
    if(kind==='DOM')run.manifest.captures.after.states[1].dom.h1=['Changed'];
    if(kind==='route')run.manifest.captures.after.states[1].start.url='http://localhost/different';
    if(kind==='task scope')run.spec.evidence[0].state='control';
    await assert.rejects(readVisualReviewBinding(run,reference,{checkContext:false}),/equal captured DOM and task context|cannot replace confirmed-task/);
  });
});

test('automatic prescreen retains originals with different task context for actual inspection',async t=>{
  const {directory,root}=await fixture(t,{mutateEntries(entries,phase){if(phase==='after')entries[1].actions=[{type:'click',selector:'#control'}];}});
  const result=await runAiVisualReview(directory,{cwd:join(root,'reviewer'),signal:new AbortController().signal,prescreenUnchanged:true,generate:async(_command,args,options)=>{
    const context=JSON.parse(await readFile(join(options.cwd,'review-context.json')));
    assert.equal(context.evidence.length,4);
    await writeFile(args[args.indexOf('-o')+1],JSON.stringify({verdict:'needs-evidence',screenshotRefs:context.allowedScreenshotRefs,findings:[],rationale:'Synthetic all-originals inspection fixture.',limitations:['Test fixture only.']}));
  }});
  assert.equal(result.unchangedRegressionControls,undefined);assert.equal(result.screenshotRefs.length,4);
});

test('small prescreened protocol retry retains attempt lineage and cannot reroll the current protocol',async t=>{
  const {directory,root}=await fixture(t),previous={...review(),reviewer:{type:'model',name:'Synthetic older fixture reviewer',version:'ai-visual-review@15; fixture'},screenshotRefs:['before/target--desktop.png','after/target--desktop.png','before/control--desktop.png','after/control--desktop.png']};
  delete previous.unchangedRegressionControls;
  await saveVisualReview(directory,previous);
  const before=await loadRun(directory),old=before.manifest.visualReviews[0],oldBytes=await readFile(join(directory,old.path));
  let calls=0;
  const result=await runAiVisualReview(directory,{cwd:join(root,'reviewer'),signal:new AbortController().signal,prescreenUnchanged:true,retry:{reason:'Synthetic explicit protocol retry with unchanged controls.'},generate:async(_command,args,options)=>{
    calls++;
    const context=JSON.parse(await readFile(join(options.cwd,'review-context.json')));
    assert.equal(context.reviewAttempt.fromProtocol,'ai-visual-review@15');
    assert.deepEqual(context.evidence.map(item=>item.reference),review().screenshotRefs);
    await writeFile(args[args.indexOf('-o')+1],JSON.stringify({verdict:'needs-evidence',screenshotRefs:context.allowedScreenshotRefs,findings:[],rationale:'Synthetic retry remains uncertain.',limitations:['Test fixture only.']}));
  }});
  assert.equal(calls,1);assert.equal(result.attempt.kind,'protocol-retry');assert.equal(result.attempt.previousReviewPath,old.path);
  const current=await loadRun(directory);
  assert.deepEqual(current.manifest.visualReviewHistory,[old]);assert.equal(current.manifest.visualReviews.length,1);
  assert.deepEqual(await readFile(join(directory,old.path)),oldBytes);
  assert.equal((await readVisualReviewBinding(current,current.manifest.visualReviews[0],{requireBound:true})).status,'bound');
  await assert.rejects(runAiVisualReview(directory,{cwd:join(root,'reroll'),signal:new AbortController().signal,prescreenUnchanged:true,retry:{reason:'Same method cannot reroll.'},generate:async()=>{calls++;}}),/unchanged methods require new evidence/);
  assert.equal(calls,1);
});

test('new counter-evidence on a prior prescreened control keeps the parent valid and inspects the control in the retry',async t=>{
  const {directory,root}=await fixture(t);
  await saveVisualReview(directory,review());
  const previous=await loadRun(directory),old=previous.manifest.visualReviews[0],oldBytes=await readFile(join(directory,old.path));
  const evidence=await saveReviewAttachment(directory,{screenshot:'after/control--desktop.png',fingerprint:verificationHash(controlImage),image:beforeImage,notes:'Synthetic new counter-evidence for a formerly prescreened control.'});
  let calls=0;
  const result=await runAiVisualReview(directory,{cwd:join(root,'evidence-retry'),signal:new AbortController().signal,prescreenUnchanged:true,evidenceRetry:{reason:'Inspect new counter-evidence for the previous unchanged control.',evidenceIds:[evidence.id]},generate:async(_command,args,options)=>{
    calls++;
    const context=JSON.parse(await readFile(join(options.cwd,'review-context.json')));
    assert.equal(context.previousReview.attempt,undefined);
    assert.deepEqual(context.previousReview.unchangedRegressionControls,[control()]);
    assert.equal(context.reviewAttempt.kind,'evidence-retry');
    assert.deepEqual(context.reviewAttempt.evidenceIds,[evidence.id]);
    assert.deepEqual(context.evidence.map(item=>item.reference),['before/target--desktop.png','before/control--desktop.png','after/target--desktop.png','after/control--desktop.png']);
    assert.equal(context.annotations[0].screenshot,'after/control--desktop.png');
    await writeFile(args[args.indexOf('-o')+1],JSON.stringify({verdict:'needs-evidence',screenshotRefs:context.allowedScreenshotRefs,findings:[],findingResolutions:[],rationale:'Synthetic retry inspects the new control evidence without changing historical scope.',limitations:['Test fixture only.']}));
  }});
  assert.equal(calls,1);
  assert.equal(result.attempt.kind,'evidence-retry');
  assert.deepEqual(result.attempt.evidenceIds,[evidence.id]);
  assert.equal(result.attempt.previousReviewPath,old.path);
  assert.equal(result.unchangedRegressionControls,undefined);
  assert.deepEqual(result.attachmentRefs,[evidence.id]);
  const current=await loadRun(directory);
  assert.deepEqual(current.manifest.visualReviewHistory,[old]);
  assert.equal(current.manifest.visualReviews.length,1);
  assert.deepEqual(await readFile(join(directory,old.path)),oldBytes);
  const historical=await readVisualReviewBinding({...current,retryAttempt:result.attempt},old,{requireBound:true});
  assert.equal(historical.status,'bound');
  assert.equal(historical.review.attempt,undefined);
  assert.deepEqual(historical.review.unchangedRegressionControls,[control()]);
  assert.equal((await readVisualReviewBinding(current,current.manifest.visualReviews[0],{requireBound:true})).status,'bound');
});

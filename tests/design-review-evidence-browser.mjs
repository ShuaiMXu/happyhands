// Real browser and source bindings, synthetic task and review. No human verdict.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {captureBrowserPlan} from '../packages/harness-core/browser.js';
import {captureWithDesignSystem} from '../packages/harness-core/design-system.js';
import {designSystemContext} from '../packages/skill-core/design-system.js';
import {createRun, loadRun, confirmFinding} from '../packages/harness-core/store.js';
import {CURRENT_EXPERIENCE_POLICY} from '../packages/harness-core/experience-contract.js';
import {assertDesignReviewEvidence} from '../packages/harness-core/design-review-evidence.js';
import {assertCriterionFiles} from '../packages/harness-core/criterion-source-evidence.js';
import sample from '../examples/happyclaw-site/experience.json' with {type:'json'};

test('shared consumer checks bind independent citations to each rendered source instance', async t => {
  const root = await mkdtemp(join(tmpdir(),'hh-design-evidence-'));
  const repo = join(root,'pages');
  await mkdir(repo);
  const source = 'Plan.js';
  const consumers = ['account.html','settings.html'];
  const script = text => `document.querySelector('main').innerHTML = '<button id="plan" data-ui="plan">${text}</button>';`;
  const server = createServer(async (req, res) => {
    const file = req.url.slice(1);
    if (![source,...consumers].includes(file)) return res.writeHead(404).end();
    res.writeHead(200,{'Content-Type':file === source?'text/javascript':'text/html','Cache-Control':'no-store'});
    res.end(await readFile(join(repo,file)));
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(root,{recursive:true,force:true});
  });
  const url = 'http://127.0.0.1:'+server.address().port;
  for (const file of consumers) {
    await writeFile(join(repo,file),`<!doctype html><title>Plans</title><h1>${file}</h1><main></main><script src="Plan.js"></script>`);
  }
  const git = (...args) => promisify(execFile)('git',args,{cwd:repo,env:{
    ...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null'
  }});
  await git('init','-q');
  await writeFile(join(repo,source),script('More'));
  await git('add','.');
  await git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','Fixture');
  const {directory} = await createRun({spec:structuredClone(sample),url,outputRoot:root,experiencePolicy:CURRENT_EXPERIENCE_POLICY});
  const plan = {schemaVersion:'0.1',adapter:'web',configurations:[{id:'desktop',viewport:{width:960,height:720}}],
    states:consumers.map(file => ({
      id:file.split('.')[0],sourceEntries:[file],start:{url:url+'/'+file},
      actions:[{type:'focus-selector',selector:'#plan'},{type:'assert-state',selector:'#plan',state:'focused'}],
      region:{selector:'#plan',source:{file:source,component:'Plan',line:1,anchor:'data-ui="plan"'},instance:{id:'plan',variants:[]}}
    }))};
  for (const phase of ['before','after']) {
    await writeFile(join(repo,source),script(phase==='before'?'More':'Review annual cost'));
    const capture = await captureWithDesignSystem({directory,repo,phase,
      capture:()=>captureBrowserPlan({plan,directory,phase,sourceRoot:repo,channel:process.env.BROWSER_CHANNEL || 'chrome'})});
    assert.equal(capture.incrementalSource.status,'bound');
    assert.equal(capture.verificationPreviewFingerprint,undefined);
    assert.equal(capture.verificationSource,undefined);
    for(const entry of capture.states) {
      assert.match(capture.verificationOriginalHashes[entry.screenshot],/^[a-f0-9]{64}$/);
      assert.equal(entry.reached,true,entry.error);
      assert.equal(entry.componentInstance.states.focused,true);
      assert.equal(entry.finalStateEvidence[0].verified,true);
    }
    if (phase === 'before') {
      await confirmFinding(directory,'F1','supported','Protocol fixture only');
    }
  }
  const run = await loadRun(directory);
  const design = await designSystemContext(run);
  const refs = Object.values(run.manifest.captures).flatMap(capture => capture.states.map(entry=>entry.screenshot));
  const experience = {
    audit:{task:{goal:{kind:'improvement'}},issues:[{id:'cost',screenshotRefs:['before/account--desktop.png']}],designBasis:{sources:[]},methods:[]},
    decision:{problemIds:['cost'],components:[{source, consumers}],methods:[],referenceApplications:[],chosen:'Mention billing cycle',whyBetterForTask:'Clearer cost period',tradeoffs:'Longer label'}
  };
  const assessment = {verdict:'pass',reason:'Synthetic reviewer for protocol test',screenshotRefs:refs};
  const review = {
    criterionAssessments:[{...assessment,changedFiles:[source],verificationRefs:[]}],
    experienceAssessments:['task','hierarchy','design-system'].map(dimension=>({...assessment,dimension})),
    designComparison:{...assessment,verdict:'improved',reason:'Annual term appears at the action on the account page.'}
  };
  const check = () => assertDesignReviewEvidence(run.manifest,review,experience,design);
  await assertCriterionFiles(run,review);
  assert.doesNotThrow(check);
  review.criterionAssessments[0].screenshotRefs=refs.filter(ref=>ref.includes('settings'));
  assert.throws(check,/criterion for the audited task/);
  review.criterionAssessments[0].screenshotRefs=refs;
  const shared = review.experienceAssessments.at(-1);
  shared.screenshotRefs = refs.filter(ref=>ref.includes('account'));
  assert.throws(check,/settings\.html/);
  shared.screenshotRefs = refs;
  const original = run.manifest.captures.after.verificationOriginalHashes['after/account--desktop.png'];
  run.manifest.captures.after.verificationOriginalHashes['after/account--desktop.png'] =
    run.manifest.captures.before.verificationOriginalHashes['before/account--desktop.png'];
  assert.throws(check,/changed capture-bound target originals/);
  run.manifest.captures.after.verificationOriginalHashes['after/account--desktop.png']=original;
  review.designComparison.screenshotRefs = refs.filter(ref=>ref.includes('settings'));
  assert.throws(check,/audited task/);
  review.designComparison.screenshotRefs = refs;
  const second = run.manifest.captures.after.states[1];
  second.componentInstance.verification = 'unverified';
  assert.throws(check,/settings\.html/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRun, loadRun, saveCapture, saveDiagnosis, confirmFinding} from '../packages/harness-core/store.js';
import {diagnoseProduct} from '../packages/harness-core/diagnose-product.js';
import {diagnoseRun} from '../packages/harness-core/diagnosis.js';
import {workflowState} from '../packages/harness-core/workflow.js';
import {nextCliCommand} from '../packages/harness-core/next-command.js';
import {buildRunReport} from '../packages/harness-core/report.js';
import {exportRun} from '../packages/harness-core/export.js';
import sample from '../examples/happyclaw-site/experience.json' with {type:'json'};

const executeFile = promisify(execFile);
const cli = fileURLToPath(new URL('../scripts/harness.mjs', import.meta.url));
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1sAAAAASUVORK5CYII=', 'base64');

async function fixture(t, {authored = false} = {}) {
  const root = await mkdtemp(join(tmpdir(), 'diagnosis-completion-'));
  t.after(() => rm(root, {recursive:true, force:true}));
  const spec = structuredClone(sample);
  if (!authored) { spec.findings = []; spec.evidence = []; }
  const {directory} = await createRun({spec, url:'http://localhost', outputRoot:root});
  await mkdir(join(directory, 'before'));
  await writeFile(join(directory, 'before/desktop.png'), png);
  await saveCapture(directory, 'before', {viewports:{desktop:{screenshot:'before/desktop.png', width:1, height:1, status:200, dom:{h1:[], actions:[], controls:[], horizontalOverflow:false}}}});
  return {root, directory};
}

async function modelDiagnosis(directory, {status = 'complete'} = {}) {
  return diagnoseProduct(directory, {cwd:join(directory, 'test-model'), generate:async (_command, _args, {cwd}) => {
    const context = JSON.parse(await readFile(join(cwd, 'context.json')));
    await writeFile(join(cwd, 'result.json'), JSON.stringify({status, summary:'Synthetic baseline diagnosis', screenshotRefs:context.originals.map(item => item.reference), findings:[], limitations:['Only the synthetic captured state was inspected; this is not a product quality assessment.']}));
  }});
}

async function current(directory) {
  const run = await loadRun(directory);
  return {...run, state:workflowState(run.manifest)};
}

test('a verified zero-candidate diagnosis delivers a report then ends the actual CLI loop', async t => {
  const {directory, root} = await fixture(t);
  await modelDiagnosis(directory);
  const first = await current(directory);
  assert.equal(first.state.stage, 'needs-diagnosis-report');
  assert.equal(first.state.completionKind, 'diagnosis');
  const next = async () => JSON.parse((await executeFile(process.execPath, [cli, 'next', '--run', directory], {timeout:20000})).stdout);
  const command = await next();
  assert.deepEqual(command.cli.steps[0].argv, ['report', '--run', directory]);
  await executeFile(process.execPath, [cli, ...command.cli.steps[0].argv], {timeout:20000});
  const terminal = await next();
  assert.equal(terminal.stage, 'complete');
  assert.equal(terminal.completionKind, 'diagnosis');
  assert.equal(terminal.cli.actor, null);
  assert.deepEqual(terminal.cli.steps, []);
  const complete = await current(directory);
  for (const field of ['confirmation', 'plan', 'execution', 'evaluation', 'judgment']) assert.equal(complete.manifest[field], null);
  assert.deepEqual(complete.manifest.visualReviews, []);
  assert.equal(complete.manifest.captures.after, null);
  const html = await readFile(join(directory, 'report.html'), 'utf8');
  assert.match(html, /No reportable repair candidates/);
  assert.match(html, /does not establish a quality pass/);
  assert.match(html, /not requested · no change submitted for acceptance/);
  assert.match(html, /Only the synthetic captured state/);
  await exportRun({directory, outputRoot:join(root, 'public')});
  assert.equal(await readFile(join(root, 'public', complete.manifest.id, 'report.html'), 'utf8'), html);
  const exported = JSON.parse(await readFile(join(root, 'public', complete.manifest.id, 'run.json')));
  assert.equal(workflowState(exported).completionKind, 'diagnosis');
  assert.equal(exported.judgment, null);
});

test('authored candidates retain normal repair and confirmed workflow despite a model finding none', async t => {
  const {directory} = await fixture(t, {authored:true});
  await modelDiagnosis(directory);
  const run = await current(directory);
  assert.equal(run.state.stage, 'awaiting-confirmation');
  assert.ok(run.manifest.diagnosisState.reportableFindingCount > 0);
  assert.equal(run.manifest.diagnosisReport, undefined);
  await confirmFinding(directory, run.spec.findings[0].id, 'supported', 'Synthetic authored request confirmed for the current baseline.');
  const confirmed = await current(directory);
  assert.equal(confirmed.state.stage, 'needs-plan');
  assert.equal(confirmed.manifest.diagnosisState, null);
});

test('unadmitted observations stay in the original diagnosis without creating a repair obligation', async t => {
  const {directory} = await fixture(t);
  const diagnosis = await modelDiagnosis(directory);
  diagnosis.evidence.push({id:'synthetic-skill', type:'skill-evidence', source:'synthetic@1', value:'Synthetic suggestion without defect assessment'});
  diagnosis.findings.push({id:'SUGGESTION', title:'Synthetic preference', verificationStatus:'review-target', sources:[{type:'skill', id:'synthetic'}], evidenceRefs:['synthetic-skill'], impact:1, confidence:1, effort:1, priority:1, proposal:'Synthetic optional change'});
  await saveDiagnosis(directory, diagnosis);
  const run = await current(directory);
  assert.equal(run.manifest.diagnosis.findingCount, 1);
  assert.equal(run.manifest.diagnosisState.reportableFindingCount, 0);
  assert.equal(run.state.stage, 'needs-diagnosis-report');
  const report = await buildRunReport({directory});
  assert.equal(report.findings, 0);
  assert.equal(JSON.parse(await readFile(join(directory, 'diagnosis.json'))).findings.length, 1);
  assert.equal((await current(directory)).state.stage, 'complete');
});

test('failed, incomplete, unknown and unbound empty diagnoses remain missing evidence', async t => {
  for (const status of ['failed', 'needs-evidence', 'unknown', 'complete', null]) {
    const {directory} = await fixture(t);
    const diagnosis = diagnoseRun({run:await loadRun(directory)});
    if (status) diagnosis.modelDiagnosis = {status, summary:'Synthetic unbound diagnosis', limitations:['No verified model record.']};
    await saveDiagnosis(directory, diagnosis);
    const run = await current(directory);
    assert.equal(run.state.stage, 'diagnosis-needs-evidence', String(status));
    assert.equal(run.state.blocked, true);
    assert.equal(run.state.completionKind, undefined);
    assert.deepEqual(nextCliCommand(run.state, run.manifest, directory).steps, []);
    await buildRunReport({directory});
    assert.equal((await current(directory)).state.stage, 'diagnosis-needs-evidence');
    assert.equal((await current(directory)).manifest.diagnosisReport, undefined);
  }
  const {directory} = await fixture(t);
  await modelDiagnosis(directory, {status:'needs-evidence'});
  assert.equal((await current(directory)).state.stage, 'diagnosis-needs-evidence');
});

test('cached counts and completion claims cannot hide authored candidates or failed diagnosis', async t => {
  for (const authored of [true, false]) {
    const {directory} = await fixture(t, {authored});
    if (authored) await modelDiagnosis(directory);
    else {
      const diagnosis = diagnoseRun({run:await loadRun(directory)});
      diagnosis.modelDiagnosis = {status:'failed', summary:'Synthetic failure', limitations:['No complete diagnosis.']};
      await saveDiagnosis(directory, diagnosis);
    }
    const path = join(directory, 'run.json');
    const manifest = JSON.parse(await readFile(path));
    manifest.diagnosis.findingCount = 0;
    manifest.diagnosisState = {status:'complete', reportableFindingCount:0, reportDelivered:true};
    await writeFile(path, JSON.stringify(manifest));
    assert.equal((await current(directory)).state.stage, authored ? 'awaiting-confirmation' : 'diagnosis-needs-evidence');
  }
});

test('changed cached diagnosis or original invalidates zero completion', async t => {
  for (const artifact of ['diagnosis.json', 'before/desktop.png']) {
    const {directory} = await fixture(t);
    await modelDiagnosis(directory);
    await buildRunReport({directory});
    assert.equal((await current(directory)).state.stage, 'complete');
    if (artifact === 'diagnosis.json') {
      const diagnosis = JSON.parse(await readFile(join(directory, artifact)));
      diagnosis.modelDiagnosis.summary = 'Changed after saving';
      await writeFile(join(directory, artifact), JSON.stringify(diagnosis));
    } else await writeFile(join(directory, artifact), 'changed original');
    assert.equal((await current(directory)).state.stage, 'diagnosis-needs-evidence');
  }
});

test('a missing or changed delivery requires report regeneration without inventing a review', async t => {
  const {directory, root} = await fixture(t);
  await modelDiagnosis(directory);
  const external = join(root, 'external.html');
  await buildRunReport({directory, outputPath:external});
  assert.equal(await readFile(external, 'utf8'), await readFile(join(directory, 'report.html'), 'utf8'));
  for (const change of [() => rm(join(directory, 'report.html')), () => writeFile(join(directory, 'report.html'), 'changed report')]) {
    await change();
    assert.equal((await current(directory)).state.stage, 'needs-diagnosis-report');
    await buildRunReport({directory});
    assert.equal((await current(directory)).state.stage, 'complete');
    assert.equal((await current(directory)).manifest.judgment, null);
  }
});

test('legacy positive diagnoses remain repairable and empty records do not gain completion', async t => {
  for (const authored of [true, false]) {
    const {directory} = await fixture(t, {authored});
    await saveDiagnosis(directory, diagnoseRun({run:await loadRun(directory)}));
    const path = join(directory, 'run.json');
    const manifest = JSON.parse(await readFile(path));
    delete manifest.diagnosis.hash;
    await writeFile(path, JSON.stringify(manifest));
    assert.equal((await current(directory)).state.stage, authored ? 'awaiting-confirmation' : 'diagnosis-needs-evidence');
  }
});

test('an older bound diagnosis without cached metadata can complete after verified report delivery', async t => {
  const {directory} = await fixture(t);
  await modelDiagnosis(directory);
  const path = join(directory, 'run.json');
  const manifest = JSON.parse(await readFile(path));
  delete manifest.diagnosis.hash;
  delete manifest.diagnosis.findingCount;
  await writeFile(path, JSON.stringify(manifest));
  assert.equal((await current(directory)).state.stage, 'needs-diagnosis-report');
  await buildRunReport({directory});
  assert.equal((await current(directory)).state.stage, 'complete');
});

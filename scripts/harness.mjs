#!/usr/bin/env node
import {saveExperienceCase} from '../packages/harness-core/store.js';
import {listExperienceCases} from '../packages/harness-core/experience-cases.js';
import {evidenceLevel} from '../packages/harness-core/evidence-policy.js';
import {runManagedVerification,runVerificationChecks} from '../packages/harness-core/run-verification.js';
import {withdrawJudgment} from '../packages/harness-core/store.js';
import {saveRunMemoryException} from '../packages/harness-core/store.js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import runtime from '../package.json' with { type: 'json' };
import { createRun, loadRun, runFilePath, captureOnce, saveCapture, confirmFinding, readRepairCandidates, savePlan, saveEvaluation, saveJudgment, saveOnboarding, saveDiagnosis, saveVisualReview, recordAbsentBaseline, saveFoundationApproval } from '../packages/harness-core/store.js';
import { captureBrowser, captureBrowserPlan, DEFAULT_VIEWPORTS } from '../packages/harness-core/browser.js';
import { evaluateCaptures, evaluateFirstRender } from '../packages/harness-core/evaluate.js';
import { resolveMode } from '../packages/harness-core/entry.js';
import { executeWithAgent } from '../packages/harness-core/runner.js';
import { listAgents, DEFAULT_AGENT } from '../packages/harness-core/agents.js';
import { exportRun, reindex } from '../packages/harness-core/export.js';
import {exportComparison} from '../packages/harness-core/comparison.js';
import { inspectRepository, loadProjectConfig, publicProjectConfig, assertManagedPreview, spawnPreview, stopPreview, waitForPreview } from '../packages/harness-core/onboard.js';
import { diagnoseRun, overridePriority } from '../packages/harness-core/diagnosis.js';
import { executionBlock, workflowState } from '../packages/harness-core/workflow.js';
import { executeSkill, loadRegistry } from '../packages/skill-core/runner.js';
import { extractFoundationInventory } from '../packages/skill-core/foundation-inventory.js';
import {captureWithDesignSystem} from '../packages/harness-core/design-system.js';
import {saveRepairScope} from '../packages/harness-core/store.js';
import {saveFindingAssessment} from '../packages/harness-core/store.js';

import {CURRENT_EXPERIENCE_POLICY,experienceContext,saveExperienceRecord} from '../packages/harness-core/experience-orchestration.js';

const commandOptions = new Map([
  ['ui', 'url task target trigger dialog image close before browser out'],
  ['experience', 'run phase input surface step topic'],
  ['init', 'spec url mode out'],
  ['start', 'config out'],
  ['quickstart', 'repo url task name request out browser'],
  ['quick-review', 'repo url task name out browser run input'],
  ['continue', 'run config reason out'],
  ['onboard', 'config out'],
  ['baseline', 'run reason'],
  ['foundation-approve', 'run input'],
  ['capture', 'run phase url plan repo bind-evidence extract-design-system browser'],
  ['skills', ''],
  ['agents', ''],
  ['check', 'run url plan states browser repo fast'],
  ['derive-routes', 'plan repo out'],
  ['share', 'run state configuration out input'],
  ['model-diagnose', 'run model language agent max-model-calls max-total-calls max-input-tokens max-output-tokens retry-reason preflight-only probe-vision'],
  ['model-review', 'run model language agent max-model-calls max-total-calls max-input-tokens max-output-tokens resume-review retry-reason preflight-only probe-vision prescreen-unchanged'],
  ['review-budget', 'run input reason'],
  ['review-costs', 'run'],
  ['review-reconcile', 'run input'],
  ['review-normalize', 'run input out'],
  ['repair-scope', 'run finding all diagnosis-hash authorization'],
  ['finding-assess', 'run finding verdict note evidence'],
  ['skill', 'run skill repo'],
  ['diagnose', 'run rubric'],
  ['prioritize', 'run finding priority reason'],
  ['verify', 'run config repo phase managed'],
  ['attest', 'run input'],
  ['confirm', 'run finding verdict note'],
  ['plan', 'run finding'],
  ['execute', 'run repo agent command model'],
  ['execute-finish', 'run'],
  ['evaluate', 'run'],
  ['judge', 'run decision reason'],
  ['withdraw-judgment', 'run reason'],
  ['case-collect', 'run'],
  ['case-list', 'run query'],
  ['case-admit', 'run id kind reason tags'],
  ['memory-exception', 'run principle hash decision reason'],
  ['memory', 'run action input'],
  ['status', 'run'],
  ['next', 'run authorized-finding'],
  ['report', 'run out'],
  ['export', 'run out'],
  ['compare', 'run state configuration out'],
  ['reindex', 'out']
]);

function argsOf(command, values) {
  if (!commandOptions.has(command)) throw new Error(`Unknown command: ${command}`);
  const supported = commandOptions.get(command).split(' ');
  const options = Object.create(null);
  for (let i = 0; i < values.length; i++) {
    const match = /^--([a-z][a-z-]*)(?:=([\s\S]*))?$/.exec(values[i]);
    if (!match) throw new Error(`Expected --option near ${values[i]}`);
    const [, key, inlineValue] = match;
    if (!supported.includes(key)) throw new Error(`Unknown option --${key} for ${command}`);
    if (Object.hasOwn(options, key)) throw new Error(`Duplicate option --${key}`);
    if (inlineValue !== undefined) {
      options[key] = inlineValue;
    } else {
      const value = values[++i];
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`Expected a value after --${key}; use --${key}=VALUE for values starting with --`);
      }
      options[key] = value;
    }
  }
  return options;
}

function runOutputRoot(options) {
  return resolve(options.out || (process.env.PD_HARNESS_HEADLESS === '1'
    ? process.env.HAPPYHANDS_RUNS_DIR || join(homedir(), '.happyhands', 'runs')
    : '.harness/runs'));
}

function required(options, key) {
  if (!options[key]) throw new Error(`Missing --${key}`);
  return options[key];
}

async function cliWorkflowState(run) {
  const state = workflowState(run.manifest);
  if (state.stage !== 'needs-visual-qa' || !run.manifest.verificationEvidence) return state;
  const {readVerificationEvidence} = await import('../packages/harness-core/verification.js');
  try {
    const {records} = await readVerificationEvidence(run.directory, run.manifest);
    const failures = records.filter(record => record.stage !== 'auxiliary' && record.status === 'fail');
    if (!failures.length) return state;
    return {
      ...state,
      stage: 'specialist-verification-failed',
      blocked: true,
      reason: `Required specialist checks failed: ${failures.map(record => record.id).join(', ')}.`,
      next: 'Inspect the failed checks before starting a visual review.'
    };
  } catch (error) {
    return {...state, stage: 'verification-invalid', blocked: true, reason: error.message, next: 'Collect fresh specialist evidence.'};
  }
}

async function deliverQuickReview(directory, options, context = {}) {
  const {saveQuickReview} = await import('../packages/harness-core/quick-review.js');
  const {buildRunReport} = await import('../packages/harness-core/report.js');
  const input = options.input !== undefined ? JSON.parse(await readFile(required(options, 'input'), 'utf8')) : undefined;
  const review = await saveQuickReview(directory, input);
  const report = await buildRunReport({directory});
  const {manifest} = await loadRun(directory);
  console.log(JSON.stringify({run:directory, ...context, ...review, record:join(directory, manifest.quickReview.path), report:report.path}, null, 2));
}

async function main() {
  const [requestedCommand, ...rest] = process.argv.slice(2);
  const command = ['--help', '-h'].includes(requestedCommand) ? 'help' : requestedCommand;
  if (command === 'ui') {
    const {uiCommand,uiHelp} = await import('../packages/harness-core/ui-check.js');
    if (['--help','-h'].includes(rest[0])) return console.log(uiHelp);
    return uiCommand(argsOf('ui',rest));
  }
  if (!command || command === 'help') {
    process.stdout.write(`HappyHands Harness v${runtime.version} (workflow schema 0.1)

pnpm harness ui --url URL [--task TEXT] [--target CSS | --trigger CSS] [--before DIRECTORY]
pnpm harness quickstart --repo DIRECTORY --url URL --task TEXT [--request TEXT] [--name TEXT] [--out DIRECTORY] [--browser chrome|msedge]
pnpm harness quick-review --repo DIRECTORY --url URL --task TEXT [--name TEXT] [--out DIRECTORY] [--browser chrome|msedge]
pnpm harness quick-review --run DIRECTORY [--input ASSESSMENT.json]
pnpm harness init --spec FILE [--url URL] [--mode review|bootstrap] [--out DIRECTORY]
pnpm harness start --config FILE [--out DIRECTORY]
pnpm harness continue --run DIRECTORY --config FILE --reason TEXT [--out DIRECTORY]
pnpm harness onboard --config FILE [--out DIRECTORY]
pnpm harness baseline --run DIRECTORY --reason TEXT
pnpm harness foundation-approve --run DIRECTORY --input FILE
pnpm harness capture --run DIRECTORY --phase before|after [--url URL] [--plan FILE] [--repo DIRECTORY] [--bind-evidence true|false] [--extract-design-system true|false] [--browser chrome|msedge]
pnpm harness skills
pnpm harness agents
pnpm harness experience --run DIRECTORY --phase context [--surface public-page|app-screen] [--step inspect|method|record] [--topic TOPIC]
pnpm harness experience --run DIRECTORY --phase audit|decision --input FILE
pnpm harness check --run DIRECTORY [--url URL] [--plan FILE] [--states ID1,ID2] [--repo DIRECTORY] [--browser chrome|msedge] [--fast true]
pnpm harness derive-routes --plan FILE --repo DIRECTORY [--out FILE]
pnpm harness model-diagnose --run DIRECTORY [--model ID] [--language zh|en] [--agent ID] [--max-model-calls N] [--max-total-calls N] [--max-input-tokens N] [--max-output-tokens N] [--retry-reason TEXT] [--preflight-only true] [--probe-vision true]
pnpm harness model-review --run DIRECTORY [--model ID] [--language zh|en] [--agent ID] [--max-model-calls N] [--resume-review true] [--max-total-calls N] [--max-input-tokens N] [--max-output-tokens N] [--retry-reason TEXT] [--preflight-only true] [--probe-vision true] [--prescreen-unchanged true]
pnpm harness review-costs --run DIRECTORY
pnpm harness review-budget --run DIRECTORY --input POLICY.json --reason TEXT
pnpm harness review-reconcile --run DIRECTORY --input RECEIPT-REFERENCE.json
pnpm harness review-normalize --run DIRECTORY --input REVIEW.json --out NEW.json
pnpm harness repair-scope --run DIRECTORY (--finding ID | --all true) [--diagnosis-hash SHA256] [--authorization TEXT]
pnpm harness finding-assess --run DIRECTORY --finding ID --verdict defect|needs-evidence|not-issue --note TEXT --evidence EVIDENCE_ID
pnpm harness skill --run DIRECTORY --skill ID [--repo DIRECTORY]
pnpm harness diagnose --run DIRECTORY [--rubric FILE]
pnpm harness prioritize --run DIRECTORY --finding ID --priority NUMBER --reason TEXT
pnpm harness verify --run DIRECTORY --config FILE [--repo DIRECTORY]
pnpm harness verify --run DIRECTORY --managed true [--repo DIRECTORY]
pnpm harness verify --run DIRECTORY --phase before|after [--repo DIRECTORY]
pnpm harness attest --run DIRECTORY --input FILE
pnpm harness confirm --run DIRECTORY --finding ID --verdict supported|stale --note TEXT
pnpm harness plan --run DIRECTORY [--finding ID] (required for review)
pnpm harness execute --run DIRECTORY --repo DIRECTORY [--agent self|ID] [--command PATH] [--model CODEX_MODEL]
pnpm harness execute-finish --run DIRECTORY
pnpm harness evaluate --run DIRECTORY
pnpm harness judge --run DIRECTORY --decision accept|reject [--reason TEXT] (required for reject)
pnpm harness withdraw-judgment --run DIRECTORY --reason TEXT
pnpm harness case-collect --run DIRECTORY
pnpm harness case-list --run DIRECTORY [--query TEXT]
pnpm harness case-admit --run DIRECTORY --id HASH --kind improved|preserved|regressed|withdrawn --reason TEXT [--tags comma,separated]
pnpm harness memory-exception --run DIRECTORY --principle ID --hash CONTENT_HASH --decision exclude|apply --reason TEXT
pnpm harness memory --run DIRECTORY --action list|propose|decide|retire|checks|distill [--input FILE]
pnpm harness status --run DIRECTORY
pnpm harness next --run DIRECTORY [--authorized-finding FINDING_ID]
pnpm harness report --run DIRECTORY [--out FILE]
pnpm harness export --run DIRECTORY [--out DIRECTORY]
pnpm harness compare --run DIRECTORY --state ID --configuration ID [--out DIRECTORY]
pnpm harness share --run DIRECTORY --state ID --configuration ID [--input REDACT_CALLOUTS.json] [--out DIRECTORY]
pnpm harness reindex [--out DIRECTORY]
pnpm harness video collect --manifest FILE --out NEW_DIRECTORY [--ffmpeg PATH --ffprobe PATH]
pnpm harness video review --run DIRECTORY --report FILE

Every --option takes the next value (--run DIR); --option=value also works, for values that
themselves start with "--" such as a judgment reason.
The video subcommands require separate --option VALUE pairs.
Before an experience audit, context starts with inspect. Use method for the primary method, add --topic to focus on one of the listed topics, and use record for the audit form.
After the audit, context returns the design-decision materials.

export copies an allow-list of run files into a statically served folder; it never copies the Git worktree or the agent event log.
init, capture and plan do not edit the target repository. execute starts the selected agent in a new Git worktree.
With --agent self, edit only in the prepared worktree and run execute-finish to record the changes.
Execution never pushes or deploys. A run fails if the agent modifies the host repository.

A run is either a review run or a bootstrap run. onboard infers which by probing the entry routes: a route that
renders gives a baseline to review, a route that is missing has to be built first. A bootstrap run has no baseline,
so baseline records why it is absent, plan is constrained by the approved design foundation instead of a confirmed
finding, and evaluate reports deterministic render checks without claiming an improvement.
`);
    return;
  }
  if(command==='video'){
    const {runVideoReview,videoExitCode}=await import('../skills/review-video/scripts/video-review.mjs');
    const result=await runVideoReview(rest);
    console.log(JSON.stringify(result,null,2));
    process.exitCode=videoExitCode(result);
    return;
  }
  const options = argsOf(command, rest);
  if(command==='continue'){
    const {continueReview}=await import('../packages/harness-core/continue-review.js');
    console.log(await continueReview({directory:required(options,'run'),configPath:required(options,'config'),reason:required(options,'reason'),outputRoot:runOutputRoot(options)}));
    return;
  }
  if(command==='experience'){
    const directory=required(options,'run'),phase=required(options,'phase');
    if(phase==='context'){
      if(Object.hasOwn(options,'input'))throw Error('Context does not take --input.');
      const context=await experienceContext(directory,options.surface,{step:options.step,topic:options.topic});
      console.log(JSON.stringify(context,null,2));
    }else{
      if(!['audit','decision'].includes(phase))throw Error('Choose context, audit or decision.');
      for(const key of ['step','topic','surface']){
        if(Object.hasOwn(options,key))throw Error(`--${key} is only available with --phase context.`);
      }
      const record=JSON.parse(await readFile(required(options,'input'),'utf8'));
      console.log(JSON.stringify(await saveExperienceRecord(directory,phase,record),null,2));
    }
    return;
  }
  if (command === 'quick-review' && options.run !== undefined) {
    if (Object.keys(options).some(key => !['run','input'].includes(key))) throw Error('Use --run with an existing capture or supply --repo, --url and --task for a new review.');
    return deliverQuickReview(resolve(required(options, 'run')), options);
  }
  if(command==='quickstart' || command==='quick-review'){
    const quick = command === 'quick-review';
    if (quick && options.input !== undefined) throw Error('Inspect the captured originals first, then use quick-review --run DIRECTORY --input ASSESSMENT.json.');
    // Writes the three input files outside the repository, then runs the
    // ordinary start and baseline capture so nothing behaves differently.
    const {buildQuickstartInputs}=await import('../packages/harness-core/quickstart.js');
    const {execFile}=await import('node:child_process');const {promisify}=await import('node:util');
    const inputs=buildQuickstartInputs({repo:required(options,'repo'),url:required(options,'url'),task:required(options,'task'),name:options.name,request:options.request});
    const {populateCapturePlanSourceEntries}=await import('../packages/skill-core/route-entries.js');
    inputs.capturePlan=(await populateCapturePlanSourceEntries(inputs.capturePlan,inputs.config.repo)).plan;
    const outputRoot=quick ? resolve(options.out || process.env.HAPPYHANDS_RUNS_DIR || join(homedir(), '.happyhands', 'runs')) : runOutputRoot(options);
    const inputDirectory=join(dirname(outputRoot),'inputs',new Date().toISOString().replace(/[:.]/g,'-'));
    await mkdir(inputDirectory,{recursive:true});
    const writeJson = async (name, value) => writeFile(join(inputDirectory, name), JSON.stringify(value, null, 2) + '\n');
    await writeJson('experience.json', inputs.spec);
    await writeJson('capture-plan.json', inputs.capturePlan);
    await writeJson('project.json', inputs.config);
    const self = (...args) => promisify(execFile)(process.execPath, [fileURLToPath(import.meta.url), ...args], { env: process.env, maxBuffer: 16 * 1024 * 1024 });
    const run = (await self('start', '--config', join(inputDirectory, 'project.json'), '--out', outputRoot)).stdout.trim().split(/\r?\n/).pop();
    let capture={status:'captured'};
    try{await self('capture','--run',run,'--phase','before','--plan',join(inputDirectory,'capture-plan.json'),'--repo',inputs.config.repo,'--bind-evidence','true',...(options.browser?['--browser',options.browser]:[]));}
    catch(error){capture={status:'failed',error:String(error.stderr||error.message).trim().slice(-2000)};process.exitCode=1;}
    if (quick) return deliverQuickReview(run, options, {inputs:inputDirectory,capture});
    console.log(JSON.stringify({run,inputs:inputDirectory,capture,next:`next --run ${run}`},null,2));return;
  }
  if(command==='start'){
    const config=await loadProjectConfig(required(options,'config'));
    const level = evidenceLevel(config.evidencePolicy);
    if(config.mode!=='review'||(!config.url && level !== 'source'))throw Error('Lightweight start requires an existing preview and explicit mode review; use onboard for bootstrap.');
    const repository=await inspectRepository(config.repo);
    if (level !== 'visual' && repository.dirty) throw Error('Technical start requires a committed baseline.');
    if (level === 'visual') await waitForPreview(config.url,{timeoutMs:config.timeoutMs ?? 10000});
    if (level === 'runtime') await assertManagedPreview(config);
    const spec=JSON.parse(await readFile(config.spec,'utf8'));
    const outputRoot=runOutputRoot(options);await mkdir(outputRoot,{recursive:true});
    const run=await createRun({spec,url:config.url,outputRoot,mode:'review',
      experiencePolicy:level === 'visual' ? CURRENT_EXPERIENCE_POLICY : null, evidencePolicy:config.evidencePolicy});
    const pubConfig=publicProjectConfig(config);
    if(pubConfig.designSources?.length){
      const {freezeLocalDesignSources}=await import('../packages/harness-core/design-sources.js');
      pubConfig.designSources=await freezeLocalDesignSources(run.directory,config.repo,pubConfig.designSources);
    }
    await saveOnboarding(run.directory,{status:'ready',mode:'review',config:pubConfig,repository,preview:{url:config.url,managed:level==='runtime'},viewports:DEFAULT_VIEWPORTS,completedAt:new Date().toISOString()});
    console.log(run.directory);return;
  }
  if(command==='finding-assess'){
    console.log(JSON.stringify(await saveFindingAssessment(required(options,'run'),{findingId:required(options,'finding'),verdict:required(options,'verdict'),note:required(options,'note'),evidenceRefs:[required(options,'evidence')]}),null,2));return;
  }
  if(command==='repair-scope'){
    if(Boolean(options.finding)===(options.all==='true')||options.all!==undefined&&options.all!=='true')throw Error('Explicitly choose --finding ID or --all true within the user-authorized repair scope.');
    if(options['diagnosis-hash']!==undefined&&(!options.finding||!/^[0-9a-f]{64}$/.test(options['diagnosis-hash'])))throw Error('--diagnosis-hash requires --finding and a SHA-256 digest.');
    console.log(JSON.stringify(await saveRepairScope(required(options,'run'),{findingId:options.finding,expectedDiagnosisHash:options['diagnosis-hash'],authorization:options.authorization}),null,2));return;
  }
  if(['review-budget','review-costs','review-reconcile'].includes(command)){
    const {configureReviewCosts,reviewCostReport,reconcileReviewCall}=await import('../packages/harness-core/review-costs.js');
    const directory=required(options,'run');
    if(command==='review-budget')await configureReviewCosts(directory,JSON.parse(await readFile(required(options,'input'),'utf8')),required(options,'reason'));
    if(command==='review-reconcile'){const input=JSON.parse(await readFile(required(options,'input'),'utf8'));await reconcileReviewCall(directory,input.callId,input);}
    console.log(JSON.stringify(await reviewCostReport(directory),null,2));return;
  }
  if(command==='review-normalize'){
    const {normalizeReviewReferences}=await import('../packages/harness-core/review-reference-normalization.js');
    const {readVerificationEvidence}=await import('../packages/harness-core/verification.js');
    const directory=required(options,'run'),run=await loadRun(directory),verification=await readVerificationEvidence(directory,run.manifest);
    const inputBytes=await readFile(required(options,'input'));const result=normalizeReviewReferences(JSON.parse(inputBytes),{...run.manifest,verificationRecords:verification.records});
    const {verificationHash}=await import('../packages/harness-core/verification.js');result.provenance.rawInputBytesHash=verificationHash(inputBytes);result.provenance.normalizedOutputBytesHash=verificationHash(JSON.stringify(result.review,null,2)+'\n');
    const out=required(options,'out');await writeFile(out,JSON.stringify(result.review,null,2)+'\n',{flag:'wx'});await writeFile(out+'.provenance.json',JSON.stringify(result.provenance,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(result.provenance,null,2));return;
  }
  if(command==='derive-routes'){
    const {populateCapturePlanSourceEntries}=await import('../packages/skill-core/route-entries.js');
    const {assertCapturePlan}=await import('../packages/harness-core/capture-state.js');
    const plan=assertCapturePlan(JSON.parse(await readFile(resolve(required(options,'plan')),'utf8')));
    const derived=await populateCapturePlanSourceEntries(plan,resolve(required(options,'repo')));
    if(options.out)await writeFile(resolve(options.out),JSON.stringify(derived.plan,null,2)+'\n','utf8');
    console.log(JSON.stringify(derived,null,2));return;
  }
  if(['model-diagnose','model-review'].includes(command)){
    const {headlessModel}=await import('../packages/harness-core/headless-models.js');
    const costPolicy={};for(const [flag,key] of [['max-total-calls','maxCalls'],['max-input-tokens','maxInputTokens'],['max-output-tokens','maxOutputTokens']])if(options[flag]!==undefined){if(!/^(0|[1-9][0-9]*)$/.test(options[flag]))throw Error('Invalid '+flag+' budget.');costPolicy[key]=Number(options[flag]);}
    for(const boolFlag of ['preflight-only','resume-review','probe-vision','prescreen-unchanged']){
      if(options[boolFlag]!==undefined&&!['true','false'].includes(options[boolFlag]))throw Error(`--${boolFlag} must be true or false.`);
    }
    if(options['max-model-calls']!==undefined&&!/^(0|[1-9][0-9]*)$/.test(options['max-model-calls']))throw Error('--max-model-calls must be a nonnegative integer.');
    console.log(JSON.stringify(await headlessModel({directory:required(options,'run'),phase:command==='model-diagnose'?'diagnosis':'review',model:options.model,...(options.agent?{agent:options.agent}:{}),language:options.language||'zh',...(options['max-model-calls']!==undefined?{maxModelCalls:Number(options['max-model-calls'])}:{}),resumeReview:options['resume-review']==='true',...(Object.keys(costPolicy).length?{costPolicy}:{}),retryReason:options['retry-reason'],preflightOnly:options['preflight-only']==='true',probeVision:options['probe-vision']==='true',prescreenUnchanged:options['prescreen-unchanged']==='true'}),null,2));return;
  }
  if (command === 'skills') {
    const skills = await loadRegistry();
    process.stdout.write(JSON.stringify(skills.map(({ directory, ...skill }) => skill), null, 2) + '\n');
    return;
  }
  if (command === 'agents') {
    process.stdout.write(JSON.stringify(listAgents(), null, 2) + '\n');
    return;
  }
  if (command === 'reindex') {
    const outputRoot = resolve(options.out || 'public/runs');
    const runs = await reindex(outputRoot);
    process.stdout.write(`Indexed ${runs.length} run(s) in ${outputRoot}
`);
    return;
  }
  if (command === 'init') {
    const spec = JSON.parse(await readFile(resolve(required(options, 'spec')), 'utf8'));
    const outputRoot = runOutputRoot(options);
    const mode = options.mode || (options.url ? 'review' : 'bootstrap');
    if (mode === 'review' && !options.url) throw new Error('Missing --url; a review run needs a baseline to capture.');
    await mkdir(outputRoot, { recursive: true });
    const run = await createRun({ spec, url: options.url || null, outputRoot, mode,
      experiencePolicy: mode === 'review' ? CURRENT_EXPERIENCE_POLICY : null });
    process.stdout.write(`${run.directory}\n`);
    return;
  }
  if (command === 'onboard') {
    const startedAt = new Date().toISOString();
    const config = await loadProjectConfig(required(options, 'config'));
    if (evidenceLevel(config.evidencePolicy) !== 'visual') throw Error('Technical evidence uses start, then verify.');
    const spec = JSON.parse(await readFile(config.spec, 'utf8'));
    const repository = await inspectRepository(config.repo);
    const outputRoot = runOutputRoot(options);
    await mkdir(outputRoot, { recursive: true });
    let preview = null;
    let child = null;
    const previewLifetime = new AbortController();
    const previewStopped = () => previewLifetime.abort(new Error('The managed preview stopped. Check its startup command and try again.'));
    try {
      if (config.start) {
        await assertManagedPreview(config);
        child = spawnPreview(config.start);
        child.once('error', previewStopped);
        child.once('exit', previewStopped);
      }
      let previewError = null;
      if (config.url) {
        // The entry probe distinguishes a missing route from an unavailable preview.
        try {
          preview = await waitForPreview(config.url, { timeoutMs: config.timeoutMs ?? 30000, signal: previewLifetime.signal });
        } catch (error) { previewError = error; }
        previewLifetime.signal.throwIfAborted();
        if (child && preview && new URL(preview.finalUrl).origin !== new URL(config.url).origin) {
          throw new Error('The managed preview redirected to a different origin.');
        }
      }
      const entry = await resolveMode({ mode: config.mode, url: config.url, routes: config.routes });
      previewLifetime.signal.throwIfAborted();
      if (entry.mode === 'review' && previewError) throw previewError;
      if (entry.mode === 'bootstrap') {
        const run = await createRun({ spec, url: config.url, outputRoot, mode: 'bootstrap', entry });
        await recordAbsentBaseline(run.directory, entry.reason, entry.entries);
        let foundationInventory;
        try {
          foundationInventory = (await extractFoundationInventory({ directory: run.directory, repo: config.repo })).inventory;
        } catch (error) {
          foundationInventory = { status: 'failed', error: error.message };
          process.stderr.write(`Design Foundation extraction failed; the run remains usable and can be retried: ${error.message}\n`);
        }
        await saveOnboarding(run.directory, {
          status: 'ready', mode: 'bootstrap', startedAt, config: publicProjectConfig(config), repository,
          preview, previewError: previewError?.message || null, viewports: DEFAULT_VIEWPORTS,
          foundationInventory: { status: foundationInventory.status },
          completedAt: new Date().toISOString()
        });
        process.stdout.write(`${run.directory}\n`);
        process.stderr.write(`Bootstrap run: ${entry.reason}\nThere is no baseline to review. Plan the first render with: pnpm harness plan --run ${run.directory}\n`);
        return;
      }
      const run = await createRun({ spec, url: config.url, outputRoot, mode: 'review', entry,
        experiencePolicy: CURRENT_EXPERIENCE_POLICY, evidencePolicy: config.evidencePolicy });
      const pubConfig = publicProjectConfig(config);
      if (pubConfig.designSources?.length) {
        const {freezeLocalDesignSources} = await import('../packages/harness-core/design-sources.js');
        pubConfig.designSources = await freezeLocalDesignSources(run.directory, config.repo, pubConfig.designSources);
      }
      const base = {
        status: 'capturing', mode: 'review', startedAt, config: pubConfig, repository, preview,
        viewports: DEFAULT_VIEWPORTS
      };
      await saveOnboarding(run.directory, base);
      try {
        await captureWithDesignSystem({directory:run.directory,repo:config.repo,phase:'before',bindVerificationSource:Boolean(config.verificationChecks?.length),verificationUrl:config.url,signal:previewLifetime.signal,capture:async()=>{
          const result = config.capturePlanDocument
            ? await captureBrowserPlan({ plan: config.capturePlanDocument, directory: run.directory, phase: 'before', channel: config.browser, sourceRoot: config.repo, signal: previewLifetime.signal })
            : await captureBrowser({ url: config.url, directory: run.directory, phase: 'before', channel: config.browser, signal: previewLifetime.signal });
          previewLifetime.signal.throwIfAborted();
          return result;
        }});
        let foundationInventory;
        try {
          foundationInventory = (await extractFoundationInventory({ directory: run.directory, repo: config.repo })).inventory;
        } catch (error) {
          foundationInventory = { status: 'failed', error: error.message };
          process.stderr.write(`Design Foundation extraction failed; the baseline remains usable and can be retried: ${error.message}\n`);
        }
        await saveOnboarding(run.directory, { ...base, status: 'ready', foundationInventory: { status: foundationInventory.status }, completedAt: new Date().toISOString() });
        process.stdout.write(`${run.directory}\n`);
      } catch (error) {
        await saveOnboarding(run.directory, { ...base, status: 'failed', failedAt: new Date().toISOString(), error: error.message });
        throw new Error(`Baseline capture failed; the failed run is preserved at ${run.directory}: ${error.message}`);
      }
    } finally {
      child?.off('error', previewStopped);
      child?.off('exit', previewStopped);
      stopPreview(child);
    }
    return;
  }
  const directory = resolve(required(options, 'run'));
  if (command === 'status') {
    const run = await loadRun(directory);
    const state = await cliWorkflowState(run);
    process.stdout.write(JSON.stringify({ ...run.manifest, workflow: state }, null, 2) + '\n');
  } else if (command === 'report') {
    const { buildRunReport } = await import('../packages/harness-core/report.js');
    process.stdout.write(JSON.stringify(await buildRunReport({ directory, outputPath: options.out }), null, 2) + '\n');
  } else if (command === 'next') {
    const run = await loadRun(directory);
    const {manifest} = run;
    const state = await cliWorkflowState(run);
    let authorizedFinding;
    if (options['authorized-finding'] !== undefined) {
      if (state.stage !== 'awaiting-confirmation' && state.completionKind !== 'review') throw Error('--authorized-finding is only for the current unconfirmed diagnosis.');
      if (state.completionKind === 'review') state.stage = 'awaiting-confirmation';
      const id = required(options,'authorized-finding');
      const {diagnosisHash,unassessed,selected} = await readRepairCandidates(run, id,{allowUnassessed:true});
      authorizedFinding = {id, diagnosisHash,assessmentRequired:unassessed.length>0,evidenceId:selected[0].evidenceRefs[0]};
    }
    const { nextCliCommand } = await import('../packages/harness-core/next-command.js');
    const { hasPendingSelfExecution } = await import('../packages/harness-core/runner.js');
    const pendingSelf = state.stage === 'needs-execution' && await hasPendingSelfExecution(directory);
    let reviewCallCeiling;
    if (['needs-diagnosis','diagnosis-needs-evidence','needs-visual-qa'].includes(state.stage) && manifest.experiencePolicy === CURRENT_EXPERIENCE_POLICY) {
      const {reviewCostReport} = await import('../packages/harness-core/review-costs.js');
      reviewCallCeiling = (await reviewCostReport(directory)).policy.maxCalls;
    }
    process.stdout.write(JSON.stringify({ ...state, cli: nextCliCommand(state, manifest, directory, { pendingSelf, reviewCallCeiling, authorizedFinding }) }, null, 2) + '\n');
  } else if (command === 'skill') {
    const result = await executeSkill({ id: required(options, 'skill'), directory, repo: options.repo ? resolve(options.repo) : undefined });
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  } else if (command === 'baseline') {
    const manifest = await recordAbsentBaseline(directory, required(options, 'reason'));
    process.stdout.write(JSON.stringify(manifest.baseline, null, 2) + '\n');
  } else if (command === 'foundation-approve') {
    const input = JSON.parse(await readFile(resolve(required(options, 'input')), 'utf8'));
    const manifest = await saveFoundationApproval(directory, input);
    process.stdout.write(JSON.stringify(manifest.foundationApproval, null, 2) + '\n');
  } else if (command === 'diagnose') {
    const run = await loadRun(directory);
    if (run.manifest.mode === 'bootstrap') throw new Error('A bootstrap run has nothing rendered to diagnose. Plan the first render, then diagnose it in the next run.');
    if (!run.manifest.captures.before) throw new Error('Capture a baseline before diagnosing.');
    const skillResults = await Promise.all(run.manifest.skills.map(async item => JSON.parse(await readFile(runFilePath(directory, item.path), 'utf8'))));
    const rubric = options.rubric ? JSON.parse(await readFile(resolve(options.rubric), 'utf8')) : null;
    const diagnosis = diagnoseRun({ run, skillResults, rubric });
    await saveDiagnosis(directory, diagnosis);
    process.stdout.write(JSON.stringify(diagnosis, null, 2) + '\n');
  } else if (command === 'prioritize') {
    const run = await loadRun(directory);
    if (!run.manifest.diagnosis) throw new Error('Run diagnose before overriding priority.');
    const diagnosisPath = runFilePath(directory, run.manifest.diagnosis.path);
    const diagnosis = JSON.parse(await readFile(diagnosisPath, 'utf8'));
    overridePriority(diagnosis, required(options, 'finding'), Number(required(options, 'priority')), required(options, 'reason'));
    await saveDiagnosis(directory, diagnosis);
    process.stdout.write(JSON.stringify(diagnosis.findings, null, 2) + '\n');
  } else if (command === 'verify') {
    if(options.managed!==undefined){
      if(options.managed!=='true'||options.phase!==undefined||options.config!==undefined)throw Error('--managed true uses the recorded specialist config, without --config or --phase.');
      const controller=new AbortController();
      const cancel=()=>controller.abort(new Error('Managed verification was interrupted.'));
      process.once('SIGINT',cancel);
      process.once('SIGTERM',cancel);
      try {
        const result=await runManagedVerification({directory,repo:options.repo,signal:controller.signal});
        process.stdout.write(JSON.stringify(result,null,2)+'\n');
      } finally {
        process.off('SIGINT',cancel);
        process.off('SIGTERM',cancel);
      }
      return;
    }
    if (options.phase !== undefined) {
      if (options.config !== undefined) throw Error('Technical verify uses the policy frozen by start.');
      const {verifyTechnicalRepair} = await import('../packages/harness-core/technical-verification.js');
      const result = await verifyTechnicalRepair({directory,phase:options.phase,repo:options.repo});
      process.stdout.write(JSON.stringify(result,null,2)+'\n');
      if (result.status !== (options.phase === 'before' ? 'fail' : 'pass')) process.exitCode = 1;
      return;
    }
    const config=await loadProjectConfig(required(options,'config'));
    const result=await runVerificationChecks({directory,repo:options.repo?resolve(options.repo):config.repo,url:config.url,checks:config.verificationChecks,signal:new AbortController().signal});
    process.stdout.write(JSON.stringify(result,null,2)+'\n');
  } else if (command === 'attest') {
    const review = JSON.parse(await readFile(resolve(required(options, 'input')), 'utf8'));
    await saveVisualReview(directory, review);
    process.stdout.write(`Saved ${review.skillId} ${review.verdict} attestation in ${directory}\n`);
  } else if (command === 'capture') {
    const phase = required(options, 'phase');
    const run = await loadRun(directory);
    const bootstrap = run.manifest.mode === 'bootstrap';
    if (!['before', 'after'].includes(phase)) throw new Error('Phase must be before or after.');
    const blocked = phase === 'after' && executionBlock(run.manifest);
    if (blocked) throw new Error(blocked.reason);
    if (run.manifest.captures[phase]) throw new Error(`${phase} is already captured; start a new run for another comparison.`);
    if (bootstrap && phase === 'before') throw new Error('A bootstrap run has no baseline; capture the first render as after.');
    if (bootstrap && phase === 'after' && !run.manifest.plan) throw new Error('Plan the first render before capturing it.');
    if (!bootstrap && phase === 'after' && !run.manifest.captures.before) throw new Error('Capture the baseline first.');
    if (!bootstrap && phase === 'after' && run.manifest.confirmation?.verdict !== 'supported') throw new Error('Confirm a supported finding before capturing after.');
    if (!options.plan && !options.url && !run.manifest.url) throw new Error('Missing --url or --plan; this run has no recorded start point.');
    const repo=options.repo ? resolve(options.repo) : phase==='after' ? run.manifest.execution?.worktree : run.manifest.onboarding?.repository?.root;
    const plan=options.plan?JSON.parse(await readFile(resolve(options.plan),'utf8')):null;
    if(options['bind-evidence']!==undefined&&!['true','false'].includes(options['bind-evidence']))throw Error('--bind-evidence must be true or false.');
    const bound=options['bind-evidence']==='true'||Boolean(run.manifest.onboarding?.config?.verificationChecks?.length);
    if(bound&&!repo)throw Error('Bound evidence capture requires --repo DIRECTORY.');
    const verificationUrl=plan?.states?.[0]?.start?.url||options.url||run.manifest.url;
    if(bound&&plan){const origin=new URL(verificationUrl).origin;if(plan.states.some(state=>new URL(state.start.url).origin!==origin||state.actions.some(action=>action.type==='navigate'&&new URL(action.url).origin!==origin)))throw Error('Specialist capture requires one preview origin.');}
    const channel = options.browser ?? run.manifest.onboarding?.config?.browser ?? 'chrome';
    const takeCapture=async()=>plan
      ? await captureBrowserPlan({ plan, directory, phase, channel, sourceRoot: repo || null })
      : await captureBrowser({ url: options.url || run.manifest.url, directory, phase, channel });
    const extraction=options['extract-design-system']??(process.env.PD_HARNESS_HEADLESS==='1'?'false':'true');
    if(!['true','false'].includes(extraction))throw Error('--extract-design-system must be true or false.');
    if(repo)await captureWithDesignSystem({directory,repo,phase,bindVerificationSource:bound,verificationUrl,capture:takeCapture,extract:extraction==='true'});
    else await captureOnce(directory,phase,async()=>saveCapture(directory,phase,await takeCapture()));
    process.stdout.write(`Saved ${phase} ${options.plan ? 'task-state' : 'desktop/mobile'} captures in ${directory}\n`);
  } else if (command === 'confirm') {
    await confirmFinding(directory, required(options, 'finding'), required(options, 'verdict'), required(options, 'note'));
    process.stdout.write(`Recorded finding confirmation in ${directory}\n`);
  } else if (command === 'plan') {
    const run = await loadRun(directory);
    const bootstrap = run.manifest.mode === 'bootstrap';
    await savePlan(directory, bootstrap ? null : required(options, 'finding'));
    process.stdout.write(`Saved ${bootstrap ? 'first-render' : 'scoped'} brief in ${directory}\n`);
  } else if (command === 'execute') {
    const execution = await executeWithAgent({
      directory,
      repo: required(options, 'repo'),
      agent: options.agent || DEFAULT_AGENT,
      commandOverride: options.command,
      model: options.model
    });
    if (execution.status === 'awaiting-operator-edit') {
      process.stdout.write(JSON.stringify(execution, null, 2) + '\n');
      return;
    }
    process.stdout.write(JSON.stringify(execution, null, 2) + '\n');
    if (executionBlock({ execution })) process.exitCode = 1;
  } else if (command === 'execute-finish') {
    const { finishSelfExecution } = await import('../packages/harness-core/runner.js');
    const execution = await finishSelfExecution({ directory });
    process.stdout.write(JSON.stringify(execution, null, 2) + '\n');
    if (executionBlock({ execution })) process.exitCode = 1;
  } else if (command === 'evaluate') {
    const run = await loadRun(directory);
    const bootstrap = run.manifest.mode === 'bootstrap';
    if (bootstrap && !run.manifest.captures.after) throw new Error('Capture the first render first.');
    if (!bootstrap && (!run.manifest.captures.before || !run.manifest.captures.after)) throw new Error('Capture before and after first.');
    const evaluation = bootstrap
      ? evaluateFirstRender(run.manifest.captures.after)
      : evaluateCaptures(run.manifest.captures.before, run.manifest.captures.after);
    const saved = await saveEvaluation(directory, evaluation);
    process.stdout.write(JSON.stringify(saved.evaluation, null, 2) + '\n');
  } else if (command === 'check') {
    if (options.fast !== undefined && !['true', 'false'].includes(options.fast)) throw Error('--fast must be true or false.');
    const { runFastCheck } = await import('../packages/harness-core/fast-check.js');
    const states = options.states ? options.states.split(',').map(s => s.trim()).filter(Boolean) : null;
    const report = await runFastCheck({
      directory,
      url: options.url || null,
      planPath: options.plan ? resolve(options.plan) : null,
      states,
      browser: options.browser || 'chrome',
      repo: options.repo ? resolve(options.repo) : null
    });
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
    if (report.status !== 'clean') process.exitCode = 1;
  } else if (command === 'compare') {
    console.log(JSON.stringify(await exportComparison({directory,state:required(options,'state'),configuration:required(options,'configuration'),outputRoot:options.out?resolve(options.out):undefined}),null,2));
  } else if (command === 'share') {
    const { exportShareBundle } = await import('../packages/harness-core/share.js');
    const extra = options.input ? JSON.parse(await readFile(resolve(options.input), 'utf8')) : {};
    console.log(JSON.stringify(await exportShareBundle({
      directory,
      state: required(options, 'state'),
      configuration: required(options, 'configuration'),
      outputRoot: options.out ? resolve(options.out) : undefined,
      redactRects: extra.redactRects || [],
      callouts: extra.callouts || []
    }), null, 2));
  } else if (command === 'export') {
    const result = await exportRun({ directory, outputRoot: resolve(options.out || 'public/runs') });
    process.stdout.write(`Published run ${result.summary.id} to ${result.directory} (${result.files.length} files)
`);
  } else if (command === 'case-collect') {
    console.log(JSON.stringify(await saveExperienceCase(required(options,'run')),null,2));
  } else if (command === 'case-list') {
    console.log(JSON.stringify(await listExperienceCases(await loadRun(required(options,'run')),{query:options.query||''}),null,2));
  } else if (command === 'case-admit') {
    console.log(JSON.stringify(await saveExperienceCase(required(options,'run'),{id:required(options,'id'),kind:required(options,'kind'),reason:required(options,'reason'),tags:options.tags?options.tags.split(','):[]}),null,2));
  } else if (command === 'memory') {
    const run=await loadRun(required(options,'run')),action=required(options,'action');
    const {projectMemoryRegistry}=await import('../packages/harness-core/project-memory.js');
    const registry=await projectMemoryRegistry(run);
    if(!registry)throw Error('Connect the run to the project repository before managing memory.');
    if(action==='checks'){
      const {memoryChecks}=await import('../packages/harness-core/memory-checks.js');
      console.log(JSON.stringify(await memoryChecks(run),null,2));
    }else if(action==='distill'){
      const {distillJudgmentMemoryCandidate}=await import('../packages/harness-core/project-memory.js');
      console.log(JSON.stringify(await distillJudgmentMemoryCandidate(run),null,2));
    }else if(action==='list')console.log(JSON.stringify(await registry.store.list(),null,2));
    else if(['propose','decide','retire'].includes(action)){
      const input=JSON.parse(await readFile(required(options,'input'),'utf8'));
      if(action==='propose'&&!input.scope)throw Error('A new CLI memory proposal requires an explicit scope.');
      console.log(JSON.stringify(await (action==='propose'?registry.store.propose(run,input):registry.store[action](input)),null,2));
    }else throw Error('Unknown project memory action.');
  } else if (command === 'memory-exception') {
    await saveRunMemoryException(required(options,'run'),{id:required(options,'principle'),principleHash:required(options,'hash'),decision:required(options,'decision'),reason:required(options,'reason')});
    console.log('Run exception recorded. Generate a new plan before execution.');
  } else if (command === 'withdraw-judgment') {
    await withdrawJudgment(required(options,'run'),required(options,'reason'));
    console.log('Judgment withdrawn. Original decision and evidence retained; start a new run to reassess.');
  } else if (command === 'judge') {
    await saveJudgment(directory, required(options, 'decision'), options.reason ?? '');
    process.stdout.write(`Saved judgment in ${directory}\n`);
  } else {
    throw new Error(`Unknown command: ${command}`);
  }
}

main().catch(error => {
  process.stderr.write(`Harness error: ${error.message}\n`);
  process.exitCode = 1;
});

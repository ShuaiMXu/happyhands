import {sourceFiles} from '../skill-core/scan.js';
import {selectSkills} from '../skill-core/method-policy.js';
import {experienceFor} from './experience-orchestration.js';
import {readFile} from 'node:fs/promises';
import {executeSkill} from '../skill-core/runner.js';
import {diagnoseBaseline} from './baseline-diagnosis.js';
import {diagnoseRun} from './diagnosis.js';
import {loadRun, runFilePath, saveDiagnosis} from './store.js';
import {verifyBaselineDiagnosis,baselineHash} from './baseline-diagnosis-record.js';

const diagnosisInputs=diagnosis=>JSON.stringify({
 evidence:diagnosis.evidence.filter(item=>item.type!=='model-baseline-observation'),
 findings:diagnosis.findings.filter(item=>!item.sources?.some(source=>source.id==='baseline-model-diagnosis')).map(({priority,humanPriority,...item})=>item).sort((a,b)=>a.id.localeCompare(b.id)),
 experienceScore:diagnosis.experienceScore
});

function assertDiagnosisOpen(run) {
  if (run.manifest.confirmation || run.manifest.plan || run.manifest.execution) {
    throw new Error('Start a fresh review before changing a confirmed diagnosis.');
  }
}

// Recorded results and fresh project analysis share the same ledger rules.
export async function diagnoseProduct(directory, {
  strategy = 'recorded',
  repo,
  selectedSkills,
  registryRoot,
  cwd,
  generate,
  language = 'zh',
  signal = new AbortController().signal,
  onProgress,
  verifySource,
  modelFailure = 'throw',
  costPolicy,
  maxModelCalls,
  preflightOnly = false,
  probeVision = false,
  trackCosts = false,
  modelIdentity = null,
  retryReason
} = {}) {
  if (!['recorded', 'project'].includes(strategy)) throw new Error('Unknown diagnosis strategy.');
  if (!['throw', 'record'].includes(modelFailure)) throw new Error('Unknown diagnosis failure policy.');
  if (strategy === 'project' && !repo) throw new Error('Project diagnosis requires a repository.');
  if (strategy === 'recorded' && selectedSkills !== undefined) throw new Error('Recorded diagnosis consumes existing Skill results.');

  signal.throwIfAborted();
  let run = await loadRun(directory);
  assertDiagnosisOpen(run);
  await experienceFor(run);
  if (strategy === 'project') {
    const requested = selectedSkills === undefined ? undefined : [...selectedSkills, 'design-system-drift-detector', 'component-state-auditor'];
    const selection = await selectSkills('diagnose', {registryRoot, requested});
    const sourceSnapshot = await sourceFiles(repo, {includeDesignDocs:selection.selected.some(({id}) => ['brand-foundation-extractor','pattern-library-curator'].includes(id))});
    for (const {id} of selection.selected) {
      signal.throwIfAborted();
      const previous = run.manifest.skills.find(item => item.id === id);
      if (!previous || previous.status !== 'complete') {
        await executeSkill({id, directory, repo, registryRoot, sourceSnapshot, retry: Boolean(previous)});
      }
    }
    run = await loadRun(directory);
    assertDiagnosisOpen(run);
  }
  const skillResults = await Promise.all(run.manifest.skills.map(async item =>
    JSON.parse(await readFile(runFilePath(directory, item.path), 'utf8'))
  ));
  let diagnosis = diagnoseRun({run, skillResults});
  let previousComplete=null;
  if(run.manifest.diagnosis){
    const bytes=await readFile(runFilePath(directory,run.manifest.diagnosis.path));
    const previous=JSON.parse(bytes);
    if(previous.modelDiagnosis?.status==='complete'){
      if(run.manifest.diagnosis.hash&&baselineHash(bytes)!==run.manifest.diagnosis.hash)throw Error('Saved diagnosis changed; preserve and inspect the prior result before spending again.');
      const verified=await verifyBaselineDiagnosis(run,previous);
      if(!verified||verified.foundationChanged)throw Error('Baseline diagnosis context changed; inspect the changed inputs before requesting a new diagnosis.');
      if(diagnosisInputs(previous)!==diagnosisInputs(diagnosis))throw Error('Diagnosis inputs changed; inspect the changed observations or Skill results before requesting a new diagnosis.');
      previousComplete=previous;
      if(!preflightOnly&&!probeVision&&!retryReason?.trim()){
        await verifySource?.();
        signal.throwIfAborted();
        await onProgress?.({stage:'diagnosis-reused',reason:'Verified current baseline diagnosis reused without another model call.'});
        return previous;
      }
    }
  }
  if (preflightOnly || probeVision) {
    return diagnoseBaseline(directory, diagnosis, {
      cwd, generate, signal, language, costPolicy, maxModelCalls, preflightOnly, probeVision, trackCosts, modelIdentity, retryReason,
      previousCompleteHash: previousComplete ? run.manifest.diagnosis.hash : null,
      reuseComplete: Boolean(previousComplete && !retryReason?.trim())
    });
  }
  let modelError;
  try {
    await onProgress?.({stage: 'model-diagnosis'});
    diagnosis = await diagnoseBaseline(directory, diagnosis, {
      cwd, generate, signal, language, costPolicy, maxModelCalls, trackCosts, modelIdentity, retryReason,
      previousCompleteHash: previousComplete ? run.manifest.diagnosis.hash : null,
      onProgress: progress => onProgress?.({stage: 'model-diagnosis', ...progress})
    });
  } catch (error) {
    signal.throwIfAborted();
    // Failed explicit retries retain the verified result and their own attempt records.
    if(previousComplete)throw error;
    modelError = error;
    diagnosis = diagnoseRun({run, skillResults});
    diagnosis.modelDiagnosis = {
      status: 'failed',
      summary: 'Model diagnosis did not complete; rule candidates remain unverified.',
      limitations: [error.message]
    };
  }
  signal.throwIfAborted();
  assertDiagnosisOpen(await loadRun(directory));
  await verifySource?.();
  await saveDiagnosis(directory, diagnosis);
  if (modelError && modelFailure === 'throw') throw modelError;
  return diagnosis;
}

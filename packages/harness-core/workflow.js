import {technicalWorkflow} from './evidence-policy.js';
import { missingAfterStates } from './whole-page.js';
export const DEFAULT_LIMITS = Object.freeze({ maxRounds: 3, maxMinutes: 60, round: 1 });

export function visualReviewFor(manifest, skillId) {
  if(skillId==='visual-qa-evaluator'&&manifest.verificationIntegrity==='invalid')return null;
  const review=(manifest.visualReviews || []).find(item => item.skillId === skillId) || null;
  if(skillId==='visual-qa-evaluator'&&manifest.verificationEvidence?.digest && review?.verificationDigest!==manifest.verificationEvidence.digest)return null;
  return review;
}

function agentName(manifest) {
  return manifest.execution?.agent?.id ? `Agent ${manifest.execution.agent.id}` : 'The agent';
}

export function executionBlock(manifest) {
  const execution = manifest.execution;
  if (execution?.boundaryBreaches?.length) {
    return { stage: 'boundary-breached', blocked: true, reason: `The agent changed the host repository outside its worktree: ${execution.boundaryBreaches.join('; ')}.`, next: 'Inspect the repository, then start a new run.' };
  }
  if (execution?.cancelled) {
    return { stage: 'execution-failed', blocked: true, reason: `${agentName(manifest)} was cancelled; the worktree may hold a partial edit.`, next: 'Inspect the retained worktree, then start a new run.' };
  }
  if (execution?.timedOut) {
    return { stage: 'execution-failed', blocked: true, reason: `${agentName(manifest)} was stopped at the ${execution.limits?.maxMinutes ?? 'configured'}-minute execution window; the worktree holds a partial edit.`, next: 'Inspect the retained worktree, then start a new run.' };
  }
  if (execution && execution.exitCode !== 0) {
    const how = execution.exitCode === null || execution.exitCode === undefined
      ? `was stopped by ${execution.signal || 'a signal'}`
      : `exited ${execution.exitCode}`;
    return { stage: 'execution-failed', blocked: true, reason: `${agentName(manifest)} ${how}; inspect the retained worktree and log.`, next: 'Repair in the retained worktree or start a new run.' };
  }
  return null;
}

// First renders and changes use the same post-execution gates.
function fromExecution(manifest, result) {
  if (!manifest.execution && !manifest.captures.after) return { ...result, stage: 'needs-execution', next: 'execute' };
  const block = executionBlock(manifest);
  if (block) return { ...result, ...block };
  if (!manifest.captures.after) return { ...result, stage: 'needs-after-capture', next: 'Start the retained worktree preview, then capture --phase after.' };
  if (!manifest.evaluation) return { ...result, stage: 'needs-structural-evaluation', next: 'evaluate' };
  if (manifest.plan?.repairRoute?.mode === 'targeted' && manifest.evaluation.targeted?.status !== 'pass') {
    return {...result, stage:'targeted-check-failed', blocked:true, reason:'The scoped change failed or lacks matching evidence.',
      next:'Inspect the replay and preserve failures. Use a new comparison for a corrected candidate.'};
  }
  if (missingAfterStates(manifest).length) return {...result,stage:'visual-qa-needs-evidence',blocked:true,reason:'Some planned after states were not captured. Complete the capture plan and start a new review.',next:'Start a new run with the missing states.'};
  if(manifest.onboarding?.config?.verificationChecks?.length&&(!manifest.verificationEvidence||manifest.verificationEvidence.retryable)){
    return {...result,stage:'needs-specialist-verification',next:'ai-review',reason:manifest.verificationEvidence?
      'Specialist checks need another execution against the same captured source.':'Run the configured specialist checks against the captured candidate.'};
  }
  const qa = visualReviewFor(manifest, 'visual-qa-evaluator');
  if (!qa) return { ...result, stage: 'needs-visual-qa', next: 'attest --input VISUAL_QA.json' };
  if (qa.verdict === 'needs-evidence') return { ...result, stage: 'visual-qa-needs-evidence', blocked: true, reason: 'Visual QA needs more evidence. Inspect the exact gap before choosing recovery.', next: 'Supplement source-bound evidence on this candidate when possible. Continue only for missing immutable primary captures or an actual product source correction.' };
  if (!manifest.judgment) return { ...result, stage: qa.verdict === 'fail' ? 'visual-qa-failed' : 'awaiting-judgment', blocked: qa.verdict === 'fail', reason: qa.verdict === 'fail' ? 'Independent Visual QA found an unresolved regression. Reject or submit new counter-evidence for independent re-review.' : null, next: 'judge' };
  return { ...result, stage: 'complete', next: null };
}

// A bootstrap run has no baseline to capture, nothing rendered to diagnose and no finding to
// confirm. Its constraint is the approved design foundation, so it reaches execution by a shorter
// path — and then meets the same evaluation and human judgment as every other run.
function bootstrapWorkflow(manifest, result) {
  if (!manifest.baseline) return { ...result, stage: 'needs-absent-baseline', blocked: true, reason: 'A run without a baseline has to record why one is absent before it can plan.', next: 'baseline --reason TEXT' };
  if (!manifest.foundationApproval) return { ...result, stage: 'needs-foundation-approval', blocked: true, reason: 'A person must approve a versioned Design Foundation before page composition.', next: 'foundation-approve --input FILE' };
  if (!manifest.plan) return { ...result, stage: 'needs-first-render-plan', next: 'plan' };
  return fromExecution(manifest, result);
}

export function workflowState(manifest) {
  const result = { stage: 'unknown', next: null, blocked: false, reason: null, mode: manifest.mode || 'review', experiencePolicy: manifest.experiencePolicy || 'legacy-unassessed' };
  if (manifest.plan?.repairRoute) result.repairRoute = manifest.plan.repairRoute;
  if(manifest.judgmentWithdrawal)return {...result,stage:'judgment-withdrawn',blocked:true,reason:'The recorded human judgment was withdrawn. Preserve this history and start a new review to reassess the current project.',next:'Start a new run.'};
  if (manifest.onboarding?.status === 'failed') return { ...result, stage: 'onboarding-failed', blocked: true, reason: manifest.onboarding.error || 'Project onboarding failed.', next: 'Fix the preview and start a new run.' };
  const technical = technicalWorkflow(manifest, result);
  if (technical) return technical;
  if (result.mode === 'bootstrap') return bootstrapWorkflow(manifest, result);
  if (manifest.quickReview && !manifest.experienceAudit && !manifest.diagnosis && !manifest.confirmation) {
    const delivered = manifest.quickReport?.hash === manifest.quickReview.hash;
    return {...result, stage:delivered ? 'complete' : 'needs-diagnosis-report', completionKind:'quick-review', next:delivered ? null : 'report',
      reason:'Read-only result recorded. No repair was authorized or started.'};
  }
  if (!manifest.captures?.before) return { ...result, stage: 'needs-baseline', next: 'capture --phase before' };
  if(manifest.patternAdmissions?.length&&!manifest.foundationApproval)return {...result,stage:'needs-foundation-approval',blocked:true,reason:'Staged patterns need explicit decisions and a Foundation version approval before planning.',next:'foundation-approve --input FILE'};
  if(['task-design-review@1','task-design-review@2'].includes(manifest.experiencePolicy)&&!manifest.experienceAudit)return {...result,stage:'needs-experience-audit',next:'Start with experience --phase context --step inspect. Use --step method for relevant guidance and --step record for the audit form. Submit with experience --phase audit --input FILE.'};
  // A replay of an already merged change has captures and a confirmed scope,
  // but no new agent execution or diagnosis. Continue through the SAME QA and
  // human-decision gates instead of asking the user to edit the project again.
  if (manifest.captures.after && manifest.confirmation?.verdict === 'supported') return fromExecution(manifest, result);
  if (!manifest.diagnosis) return { ...result, stage: 'needs-diagnosis', next: 'diagnose' };
  if (!manifest.confirmation && (manifest.quickReview || manifest.experienceAudit?.goal?.kind === 'review')) {
    const delivered = manifest.diagnosisState?.reportDelivered;
    return {...result, stage:delivered ? 'complete' : 'needs-diagnosis-report', completionKind:'review',
      next:delivered ? null : 'report', reason:'Read-only review. Report observations, limitations and unresolved candidates. Stop before repair.'};
  }
  if (!manifest.confirmation && manifest.diagnosisState?.status === 'needs-evidence') return { ...result, stage:'diagnosis-needs-evidence', blocked:true, reason:manifest.diagnosisState.reason || 'Baseline diagnosis needs more evidence.', next:'Complete the baseline evidence and retry diagnosis.' };
  if (!manifest.confirmation && manifest.diagnosisState?.status === 'complete' && manifest.diagnosisState.reportableFindingCount === 0) {
    const delivered = manifest.diagnosisState.reportDelivered;
    return {...result, stage:delivered ? 'complete' : 'needs-diagnosis-report', completionKind:'diagnosis', next:delivered ? null : 'report', reason:'No reportable repair candidates were found in the captured scope. Diagnostic completion does not establish a quality pass or human acceptance.'};
  }
  if (!manifest.confirmation) {
    const assessmentCandidates=manifest.diagnosisState?.assessmentCandidates||[];
    return { ...result, stage:'awaiting-confirmation', assessmentCandidates, blocked:true,
      reason:assessmentCandidates.length?'Assess the current candidates before selecting repair scope.':'Diagnosis is ready. Request automatic repair; final acceptance remains with the user.',
      next:assessmentCandidates.length?'finding-assess':'repair' };
  }
  if (manifest.confirmation.verdict === 'stale') return { ...result, stage: 'finding-stale', blocked: true, reason: 'The selected finding no longer matches the baseline.', next: 'Start a new diagnosis or run.' };
  if(['task-design-review@1','task-design-review@2'].includes(manifest.experiencePolicy)&&!manifest.designDecision)return {...result,stage:'needs-design-decision',next:'experience --phase context, then experience --phase decision --input FILE'};
  if (!manifest.plan) return { ...result, stage: 'needs-plan', next: 'plan' };
  return fromExecution(manifest, result);
}

export function assertWithinLimits(manifest, now = Date.now()) {
  const limits = { ...DEFAULT_LIMITS, ...(manifest.limits || {}) };
  if (limits.round > limits.maxRounds) throw new Error(`Run exceeded its ${limits.maxRounds}-round limit.`);
  return { ...limits, startedAt: new Date(now).toISOString(), timeoutMs: limits.maxMinutes * 60000 };
}

import {configuredExperienceSurface} from './experience-contract.js';

// `next` used to return workbench-flavoured hints ("ai-review", "repair") that
// are not CLI commands, so an agent driving the CLI had to translate them. This
// projection turns each workflow stage into the exact CLI step(s): argv with the
// run directory and every value the ledger already knows filled in, the
// placeholders that remain, and whether the step belongs to the agent or must
// be decided by the user. The agent loop becomes: call `next`, run `cli.steps`,
// ask the user when `cli.actor` is "user", repeat.

import {CURRENT_EXPERIENCE_POLICY} from './experience-contract.js';

const run = directory => ['--run', directory];

function step(argv, needs = {}) {
  return {argv, needs};
}

export function nextCliCommand(state, manifest, directory, {pendingSelf = false, reviewCallCeiling, authorizedFinding} = {}) {
  const repo = manifest.onboarding?.repository?.root || 'REPO';
  const worktree = manifest.execution?.worktree || 'WORKTREE';
  const finding = manifest.confirmation?.findingId || 'FINDING_ID';
  const capturePlan = manifest.onboarding?.config?.capturePlan || 'CAPTURE_PLAN';
  const modelSteps = command => {
    const argv = [command, ...run(directory)];
    if (manifest.experiencePolicy !== CURRENT_EXPERIENCE_POLICY || reviewCallCeiling !== undefined) return [step(argv)];
    return [
      step([...argv, '--preflight-only', 'true']),
      step([...argv, '--max-model-calls', 'MAX_MODEL_CALLS'], {
        MAX_MODEL_CALLS: 'Choose a ceiling within the authorized budget after the free preflight. Check plan.plannedModelCalls for diagnosis or plan.potentialModelCalls for visual review.'
      })
    ];
  };
  switch (state.stage) {
    case 'needs-technical-before':
      return {actor: 'agent', steps: [step(['verify', ...run(directory), '--phase', 'before'])]};
    case 'needs-technical-after':
      return {actor: 'agent', steps: [step(['verify', ...run(directory), '--phase', 'after', '--repo', 'WORKTREE'], {
        WORKTREE: 'isolated worktree of the same repository with the intended fix committed'
      })]};
    case 'technical-verified':
      return {actor: null, steps: []};

    case 'needs-baseline':
      return {actor: 'agent', steps: [step(['capture', ...run(directory), '--phase', 'before', '--plan', capturePlan, '--repo', repo, '--bind-evidence', 'true'], {CAPTURE_PLAN: 'Capture Plan JSON covering the task states (schema: capture-state.schema.json)'})]};
    case 'needs-experience-audit': {
      const surface = configuredExperienceSurface(manifest);
      const surfaceNeed = surface ? {} : {SURFACE: 'public-page for websites and landing pages, app-screen for working interfaces'};
      const context = ['experience', ...run(directory), '--phase', 'context'];
      const contextStep = name => step([...context, '--step', name, '--surface', surface || 'SURFACE'], surfaceNeed);
      return {actor: 'agent', before: 'Inspect the originals first. For targeted guidance, add --topic TOPIC to the method step using one topic from inspect that fits the evidence. If you already have the relevant method citation, go directly to record.', steps: [
        contextStep('inspect'),
        contextStep('method'),
        contextStep('record'),
        step(['experience', ...run(directory), '--phase', 'audit', '--input', 'AUDIT_JSON'], {AUDIT_JSON: 'audit written against the schema returned by the record step'})
      ]};
    }
    case 'needs-diagnosis':
      return {actor: 'agent', steps: modelSteps('model-diagnose'), alternatives: [step(['diagnose', ...run(directory)])]};
    case 'needs-diagnosis-report':
      return {actor:'agent', before:state.reason, steps:[step(['report', ...run(directory)])]};
    case 'diagnosis-needs-evidence':
      return {actor:'agent', before:state.reason, steps:[], alternatives:[...modelSteps('model-diagnose'), step(['report', ...run(directory)])]};
    case 'awaiting-confirmation': {
      const pending=authorizedFinding?(authorizedFinding.assessmentRequired?[authorizedFinding]:[]):state.assessmentCandidates??manifest.diagnosisState?.assessmentCandidates??[];
      if(pending.length)return {actor:'agent',before:'Authorization does not establish a defect. Reproduce these candidates against the existing baseline, check counterevidence and record defect, needs-evidence or not-issue. Do not rerun diagnosis to force agreement.',steps:pending.map(item=>({...step(['finding-assess',...run(directory),'--finding',item.id,'--verdict','VERDICT','--note','NOTE','--evidence',item.evidenceId||'EVIDENCE_ID'],{VERDICT:'defect only with actual defect proof; otherwise needs-evidence or not-issue',NOTE:'observed behavior, task impact and checked normal design alternatives',...(!item.evidenceId?{EVIDENCE_ID:'actual diagnosis evidence belonging to this candidate'}:{})}),findingId:item.id}))};
      if (authorizedFinding) return {actor: 'agent', steps: [
        step(['repair-scope', ...run(directory), '--finding', authorizedFinding.id, '--diagnosis-hash', authorizedFinding.diagnosisHash,
          ...((manifest.quickReview || manifest.experienceAudit?.goal?.kind === 'review') ? ['--authorization','AUTHORIZATION'] : [])],
          (manifest.quickReview || manifest.experienceAudit?.goal?.kind === 'review') ? {AUTHORIZATION:'The user’s explicit repair scope for this finding.'} : {})
      ]};
      return {actor: 'user', before:'Assess model and measurement candidates with finding-assess before repair. needs-evidence and not-issue candidates cannot enter the repair scope. Explicit authored requests retain their own path.',ask: 'Show the user the assessed candidates and ask which to repair. Record only what they authorise.', steps: [
        step(['repair-scope', ...run(directory), '--finding', 'FINDING_ID'], {FINDING_ID: 'assessed candidate the user chose; --all true includes only qualified candidates and rejects unresolved model candidates'}),
        step(['confirm', ...run(directory), '--finding', 'FINDING_ID', '--verdict', 'supported', '--note', 'NOTE'], {FINDING_ID: 'reproduced finding', NOTE: 'what you observed in the current page'})
      ], chooseOne: true};
    }
    case 'needs-design-decision':
      return {actor: 'agent', steps: [
        step(['experience', ...run(directory), '--phase', 'context']),
        step(['experience', ...run(directory), '--phase', 'decision', '--input', 'DECISION_JSON'], {DECISION_JSON: 'decision written using the current reading plan and decision schema'})
      ]};
    case 'needs-plan':
      return {actor: 'agent', steps: [step(['plan', ...run(directory), '--finding', finding])]};
    case 'needs-first-render-plan':
      return {actor: 'agent', steps: [step(['plan', ...run(directory)])]};
    case 'needs-execution':
      if (pendingSelf) return {actor: 'agent', before: `Finish editing ${manifest.execution?.worktree || 'the run worktree'} as the brief in execution-prompt.txt describes. Optionally run zero-token L1 self-checks (check --run ${directory} --url PREVIEW_URL --fast true) before locking execution.`, steps: [step(['execute-finish', ...run(directory)])]};
      return {actor: 'agent', steps: [step(['execute', ...run(directory), '--repo', repo, '--agent', 'AGENT'], {AGENT: 'self to make the edit yourself in the prepared worktree, or a CLI adapter the user chose; `agents` lists them'})]};
    case 'needs-after-capture':
      return {actor: 'agent', before: `Start the preview of ${worktree} with the project's own dev command and wait until it serves.`, steps: [
        step(['capture', ...run(directory), '--phase', 'after', '--url', 'AFTER_URL', '--plan', 'AFTER_PLAN', '--repo', worktree, '--bind-evidence', 'true'], {AFTER_URL: 'preview URL of the worktree', AFTER_PLAN: 'the baseline Capture Plan with start URLs pointed at AFTER_URL'})
      ]};
    case 'needs-structural-evaluation':
      return {actor: 'agent', steps: [step(['evaluate', ...run(directory)])]};
    case 'needs-specialist-verification': {
      const config=manifest.onboarding?.config;
      const checkout=manifest.execution?.worktree;
      if(config?.start && config.configPath)return {actor:'agent',steps:[step(['verify',...run(directory),'--managed','true'])]};
      return {actor:'agent',steps:[step(['verify',...run(directory),'--config',config?.configPath||'PROJECT_CONFIG',...(checkout?['--repo',checkout]:[])],config?.configPath?{}:{PROJECT_CONFIG:'the project config used for start/onboard'})]};
    }
    case 'specialist-verification-failed':
    case 'verification-invalid':
      return {actor: 'agent', before:'Inspect the failed check first: distinguish a product defect, missing evidence and a check/harness fault. With unchanged captured source, rerun only the affected verification using the existing config and retain prior results. A new diagnosis is not recovery for a failed check. If product source must change after capture, use a continuation; otherwise report the unresolved limitation.',steps: [], alternatives: [step(['report', ...run(directory)])]};
    case 'visual-qa-needs-evidence':
      return {actor:'agent',before:'Identify the exact missing evidence. Keep the same candidate and completed diagnosis when source-bound supplemental evidence can resolve it; use the supported counter-evidence review, retaining the previous failure. Missing immutable primary captures or a product source correction require a continuation. Do not reroll diagnosis or reimplement unchanged code.',steps:[],alternatives:[step(['report',...run(directory)])]};
    case 'needs-visual-qa': {
      const steps = modelSteps('model-review');
      return {actor: 'agent', steps, alternatives: [step(['attest', ...run(directory), '--input', 'VISUAL_QA_JSON'], {VISUAL_QA_JSON: 'independent review in visual-review.schema.json format'})]};
    }
    case 'awaiting-judgment':
    case 'visual-qa-failed':
      return {actor: 'user', ask: 'Present the before/after originals (compare), checks and open items. Record the decision the user gives you; never decide yourself.', steps: [
        step(['judge', ...run(directory), '--decision', 'DECISION', '--reason', 'REASON'], {DECISION: state.stage === 'visual-qa-failed' ? 'reject (a failed review cannot be accepted)' : 'accept or reject, as the user said', REASON: "the user's reason"})
      ]};
    case 'needs-absent-baseline':
      return {actor: 'agent', steps: [step(['baseline', ...run(directory), '--reason', 'REASON'], {REASON: 'why no baseline can exist'})]};
    case 'needs-foundation-approval':
      return {actor: 'user', ask: 'A person must approve the Design Foundation.', steps: [step(['foundation-approve', ...run(directory), '--input', 'APPROVAL_JSON'], {APPROVAL_JSON: 'the approval the user reviewed'})]};
    case 'complete':
      return {actor: null, steps: [], ...(state.completionKind === 'diagnosis' ? {alternatives:[step(['report', ...run(directory)])]} : {})};
    default:
      return {actor: 'user', ask: state.reason || 'The run is blocked; show the user the reason.', steps: []};
  }
}

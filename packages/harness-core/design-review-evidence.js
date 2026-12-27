import {componentCoverage} from '../skill-core/component-coverage.js';
import {captureEntries, captureKey, captureOriginals} from './capture-state.js';
import {matchedCriterionStates} from './criterion-evidence.js';

const key = entry => captureKey(entry.stateId, entry.configurationId);
const citedStates = (manifest, row) => new Set(matchedCriterionStates(manifest, row.screenshotRefs).map(item => item.state));
const normalize = text => text.trim().replace(/\s+/gu, ' ').toLowerCase();

// Only graph-resolved imports can associate a style delta with a component.
// A change to an unrelated theme or an unexplained file is not that evidence.
function changedStyleImporters(design, changes) {
  const graphs = [design.before?.moduleGraph,design.after?.moduleGraph].filter(graph=>Array.isArray(graph?.files));
  const [before,after] = graphs.map(graph => new Map(graph.files.map(file => [file.path,file.hash])));
  const importers = new Set();
  for (const graph of graphs) for (const edge of graph.edges || []) {
    if (/\.s?css$/i.test(edge.target) && (changes.has(edge.target) || (after && before.get(edge.target) !== after.get(edge.target)))) importers.add(edge.file);
  }
  return importers;
}

// A static consumer is a lead. Require an independently inspected, source-bound
// root at that consumer, with the same task context as its baseline.
function checkConsumers(manifest, assessment, decision, design, changes) {
  const current = new Map((design.after?.components || []).map(component => [component.source, component]));
  const prior = new Map((design.before?.components || []).map(component => [component.source, component]));
  const affected = new Map();
  for (const row of decision.components) {
    if (row.consumers.length > 1) {
      affected.set(row.source, new Set([...(affected.get(row.source) || []), ...row.consumers]));
    }
  }
  // A local label cannot narrow a change to an observed shared implementation.
  const styles = changedStyleImporters(design, changes);
  for (const source of new Set([...prior.keys(),...current.keys()])) {
    const before = prior.get(source), after = current.get(source);
    const files = new Set([...(before?.consumers || []),...(after?.consumers || [])]);
    const usageChanged = files.size !== before?.consumers.length || files.size !== after?.consumers.length;
    // A skipped extraction does not mean all prior components were removed.
    const observedChange = design.before && design.after && (usageChanged || before?.sourceHash !== after?.sourceHash);
    if (files.size > 1 && (observedChange || changes.has(source) || styles.has(source))) {
      affected.set(source,new Set([...(affected.get(source) || []),...files]));
    }
  }
  if (!affected.size) return;
  if (assessment.verdict !== 'pass') throw Error('Shared changes require an independent design-system assessment.');
  const matched = citedStates(manifest, assessment);
  const after = captureEntries(manifest.captures.after);
  for (const [source, consumers] of affected) {
    const implementation = current.get(source);
    if (!implementation || design.after.source?.binding !== 'capture-scan-match') {
      throw Error('Missing capture-bound shared component source: '+source+'. Record needs-evidence.');
    }
    const covered = new Set();
    const instances = componentCoverage(implementation, manifest.captures.after).references.filter(row => row.instance);
    const rendered = new Set(instances.map(row => row.screenshot));
    for (const entry of after) {
      if (!rendered.has(entry.screenshot) || !matched.has(key(entry))) continue;
      const files = (entry.plannedState?.sourceEntries || []).filter(path => implementation.consumers.includes(path));
      if (files.length === 1) covered.add(files[0]);
    }
    const missing = [...consumers].filter(file => !covered.has(file));
    if (missing.length) throw Error('Missing matched shared consumer instance evidence for '+source+': '+missing.join(', ')+'. Record needs-evidence.');
  }
}

// assertCriterionFiles has already verified each changed path against the
// captured repositories. Correlate at least one of those changes with actual
// evidence for an audited state, not just an unrelated regression control.
function checkImprovement(manifest, review, targetKeys) {
  const before = new Map(captureEntries(manifest.captures.before).map(entry=>[key(entry),entry]));
  const after = new Map(captureEntries(manifest.captures.after).map(entry=>[key(entry),entry]));
  let linked = false;
  for (const criterion of review.criterionAssessments) {
    if (!criterion.changedFiles?.length || criterion.verdict !== 'pass') continue;
    for (const state of citedStates(manifest,criterion)) {
      if (!targetKeys.has(state)) continue;
      linked = true;
      const a = before.get(state), b = after.get(state);
      const oldHash = manifest.captures.before.verificationOriginalHashes?.[a.screenshot];
      const newHash = manifest.captures.after.verificationOriginalHashes?.[b.screenshot];
      if ([oldHash,newHash].every(hash=>/^[a-f0-9]{64}$/.test(hash)) && oldHash !== newHash) return;
      // A corrected keyboard or error recovery path may end in the same frame.
      if (manifest.verificationRecords?.some(record => record.stage === 'normal-interaction' &&
          record.status === 'pass' && record.stateIds.includes(b.stateId) &&
          criterion.verificationRefs.includes(record.id) && review.verificationRefs?.includes(record.id))) return;
    }
  }
  if (!linked) throw Error('Improvement requires a captured file change cited by a criterion for the audited task.');
  throw Error('Improvement requires changed capture-bound target originals or a verified interaction for that state. Report preservation or needs-evidence.');
}

// Use the existing audit, decisions and assessments. No extra score or approval
// is inferred from passing this consistency check.
export function assertDesignReviewEvidence(manifest, review, {audit, decision}, design, changes=new Set()) {
  const rows = new Map(review.experienceAssessments.map(row => [row.dimension, row]));
  const full = ['improvement','mixed'].includes(audit.task.goal.kind) || decision.repairImpact === 'broad' ||
    decision.components.some(row => row.consumers.length > 1);
  const comparison = review.designComparison;
  if (full && !comparison) throw Error('Complete design review requires comparison with the original task.');
  const system = rows.get('design-system');
  const verifyBasis = comparison?.verdict === 'improved' && audit.designBasis.sources.length > 0;
  const assertions = [...review.criterionAssessments, ...review.experienceAssessments, ...(comparison ? [comparison] : [])];
  const planning = new Set([
    ...[...audit.methods,...decision.methods].flatMap(row => [row.path,row.quote,row.application]),
    ...audit.designBasis.sources.flatMap(row => verifyBasis ? [row.section,row.adopt,row.preserve,row.avoid] : [row.section]),
    ...decision.referenceApplications.flatMap(row => [row.application,row.verification]),
    decision.chosen, decision.whyBetterForTask, decision.tradeoffs
  ].map(normalize));
  if (assertions.some(row => planning.has(normalize(row.reason)))) {
    throw Error('A method citation or planning statement alone cannot support independent review. Explain the observed result.');
  }
  const targetKeys = new Set();
  if (comparison) {
    // Even a skipped design suggestion has a visible alternative. Check that
    // choice on the task being improved, without requiring adoption.
    if (verifyBasis && system?.verdict !== 'pass') {
      throw Error('An improvement with a design basis requires an independent design-system assessment of the result.');
    }
    const basisStates = verifyBasis ? citedStates(manifest,system) : null;
    const compared = citedStates(manifest,comparison);
    const task = citedStates(manifest,rows.get('task'));
    const hierarchy = citedStates(manifest,rows.get('hierarchy'));
    const relevant = captureEntries(manifest.captures.before).filter(entry =>
      compared.has(key(entry)) && task.has(key(entry)) && hierarchy.has(key(entry)) && (!basisStates || basisStates.has(key(entry))));
    const cited = new Set(captureOriginals({states:relevant}));
    const missing = audit.issues.filter(issue => decision.problemIds.includes(issue.id) && !issue.screenshotRefs.some(ref => cited.has(ref)));
    if (missing.length) {
      const evidence = verifyBasis ? 'task, hierarchy, design-system and comparison' : 'task, hierarchy and design';
      throw Error('Compare the audited task in matched '+evidence+' evidence for '+missing.map(row=>row.id).join(', ')+'. An unrelated state cannot establish the outcome.');
    }
    const anchors = new Set(audit.issues.filter(issue=>decision.problemIds.includes(issue.id)).flatMap(issue=>issue.screenshotRefs));
    for (const entry of relevant) {
      if (captureOriginals({states:[entry]}).some(ref=>anchors.has(ref))) targetKeys.add(key(entry));
    }
  }
  checkConsumers(manifest,system,decision,design,changes);
  if (comparison?.verdict === 'improved') checkImprovement(manifest,review,targetKeys);
}

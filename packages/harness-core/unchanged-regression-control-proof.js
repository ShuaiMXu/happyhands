import {captureEntries,captureKey} from './capture-state.js';
import {scopeReviewCaptures} from './review-capture-scope.js';
import {unchangedControlEntries} from './unchanged-regression-controls.js';
import {readVerificationFile,verificationHash} from './verification.js';

function scopeKeys(run,review){
  // A historical artifact keeps its own evidence scope. A new retry's inputs
  // cannot retroactively invalidate a parent's unchanged-control proof.
  const evidenceIds=review?.attempt?.evidenceIds||[];
  const evidenceSources=new Set((run.manifest.reviewAttachments||[]).filter(item=>evidenceIds.includes(item.id)).map(item=>item.screenshot));
  const counterCaptures=['before','after'].flatMap(phase=>captureEntries(run.manifest.captures?.[phase]).filter(entry=>evidenceSources.has(entry.screenshot)).map(entry=>({phase,entry})));
  return new Set([...scopeReviewCaptures(run),...counterCaptures].map(({entry})=>captureKey(entry.stateId,entry.configurationId)));
}

export async function assertUnchangedRegressionControls(run,review){
  if(!review.unchangedRegressionControls?.length)return;
  // Coverage exemptions always need current proof, including metadata reads
  // that otherwise omit ordinary original/context binding verification.
  const excluded=scopeKeys(run,review),seen=new Set();
  for(const control of review.unchangedRegressionControls){
    unchangedControlEntries(run.manifest,control);
    const key=captureKey(control.stateId,control.configurationId);
    if(seen.has(key))throw Error('Unchanged regression controls must identify distinct state and configuration pairs.');
    seen.add(key);
    if(excluded.has(key))throw Error('Unchanged regression controls cannot replace confirmed-task or counter-evidence originals.');
    for(const reference of [control.before,control.after]){
      const actual=verificationHash(await readVerificationFile(run.directory,reference,24*1024*1024));
      if(actual!==control.sha256)throw Error('Unchanged regression control SHA-256 does not match both current originals.');
    }
  }
}

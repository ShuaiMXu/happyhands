import {captureEntries,captureKey} from './capture-state.js';

// Resolve the confirmed scope through explicit evidence/state IDs and verified source
// mappings, never by guessing a region from the finding title. Include both phases.
export function scopeReviewCaptures(run) {
  const finding=run.manifest.confirmation?.verdict==='supported'?run.spec.findings.find(item=>item.id===run.manifest.confirmation.findingId):null;
  if(!finding)return [];
  const evidence=run.spec.evidence.filter(item=>(finding.evidenceIds||[]).includes(item.id));
  const states=new Set(evidence.map(item=>item.state?.toLowerCase()).filter(Boolean)),references=new Set();
  for(const item of evidence)try{
    const observation=JSON.parse(item.observation);
    const value=observation?.type==='skill-evidence'?observation.value:observation;
    if(typeof value?.state==='string')states.add(value.state.toLowerCase());
    if(typeof value?.screenshot==='string')references.add(value.screenshot);
    const source=observation?.value?.source||observation?.source;if(typeof source==='string')references.add(source);
  }catch{}
  const captures=['before','after'].flatMap(phase=>captureEntries(run.manifest.captures[phase]).map(entry=>({phase,entry})));
  const matched=captures.filter(({entry,phase})=>states.has(entry.stateId?.toLowerCase())||states.has(captureKey(entry.stateId,entry.configurationId).toLowerCase())||states.has(entry.screenshot?.toLowerCase())||references.has(entry.screenshot));
  const sources=new Set(matched.filter(({entry})=>entry.region?.verification==='unique-visible-selector-and-shared-source-anchor').map(({entry})=>entry.region.source?.file).filter(Boolean));
  const related=captures.filter(({entry})=>matched.some(item=>item.entry===entry)||entry.region?.verification==='unique-visible-selector-and-shared-source-anchor'&&sources.has(entry.region.source?.file));
  const context=entry=>{try{const url=new URL(entry.start?.url);return JSON.stringify([entry.configurationId,url.origin,url.pathname,url.search]);}catch{return null;}};
  const scopes=related.filter(({entry})=>entry.region?.verification==='unique-visible-selector-and-shared-source-anchor'&&entry.region.selector&&context(entry)).map(({entry})=>({selector:entry.region.selector,context:context(entry)}));
  const scoped=captures.filter(({entry})=>scopes.some(scope=>scope.context===context(entry)&&(entry.actions||[]).some(action=>action.scope===scope.selector)));
  const keys=new Set([...related,...scoped].map(({entry})=>JSON.stringify([entry.stateId,entry.configurationId])));
  return captures.filter(({entry})=>keys.has(JSON.stringify([entry.stateId,entry.configurationId])));
}


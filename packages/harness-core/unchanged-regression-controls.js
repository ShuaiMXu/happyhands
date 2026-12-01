import {captureEntries,captureKey,capturedTaskContext} from './capture-state.js';

// Captures are JSON; key order does not change their DOM or task context.
const stableJson=value=>JSON.stringify(value,(_key,member)=>member&&typeof member==='object'&&!Array.isArray(member)?Object.fromEntries(Object.keys(member).sort().map(key=>[key,member[key]])):member);

const eligible=entry=>entry.screenshot&&entry.reached!==false&&(entry.captureMode||'viewport')==='viewport'&&!entry.pageSurfaces&&!entry.interactionParts?.length;

function sameContext(before,after){
  try{
    return stableJson(before.dom||null)===stableJson(after.dom||null)&&stableJson(capturedTaskContext(before))===stableJson(capturedTaskContext(after));
  }catch{return false;}
}

// These references can satisfy coverage without being claimed as inspected
// images only when they identify one unchanged, reached viewport context.
export function unchangedControlEntries(manifest,control){
  const entries=phase=>captureEntries(manifest.captures?.[phase]).filter(entry=>entry.stateId===control.stateId&&entry.configurationId===control.configurationId);
  const before=entries('before'),after=entries('after');
  if(before.length!==1||after.length!==1||before[0].screenshot!==control.before||after[0].screenshot!==control.after||!control.before.startsWith('before/')||!control.after.startsWith('after/'))throw Error('Unchanged regression control requires its actual matched state and configuration originals.');
  if(!eligible(before[0])||!eligible(after[0])||!sameContext(before[0],after[0]))throw Error('Unchanged regression control requires equal captured DOM and task context in reached viewport originals.');
  return {before:before[0],after:after[0]};
}

export function detectUnchangedControlPairs(run,inputHashes,taskScope){
  const excluded=new Set(taskScope.map(({entry})=>captureKey(entry.stateId,entry.configurationId)));
  const controls=[];
  for(const before of captureEntries(run.manifest.captures?.before)){
    if(!eligible(before))continue;
    const key=captureKey(before.stateId,before.configurationId);
    if(excluded.has(key))continue;
    const after=captureEntries(run.manifest.captures?.after).find(entry=>entry.stateId===before.stateId&&entry.configurationId===before.configurationId);
    if(!after)continue;
    const sha256=inputHashes[before.screenshot];
    // A single SHA-256 claim binds both files. Pixel equality alone cannot
    // establish that claim for two differently encoded PNG originals.
    if(!sha256||sha256!==inputHashes[after.screenshot])continue;
    const control={key,stateId:before.stateId,configurationId:before.configurationId,before:before.screenshot,after:after.screenshot,sha256};
    try{unchangedControlEntries(run.manifest,control);}catch{continue;}
    controls.push(control);
  }
  return controls;
}


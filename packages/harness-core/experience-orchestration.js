import { COMPONENT_LINEAGE_CRITERION } from '../experience-core/component-lineage.js';
import {AUDIT_READING_TOPICS, buildAuditStepReadingPlan, buildGuidanceReadingPlan} from '../skill-core/guidance-reading-plan.js';
import {reviewGoalSchema} from './review-goal.js';
import {requestEvidence} from './quickstart.js';
import {auditReadingMethods, METHOD_POLICY} from '../skill-core/method-policy.js';
import {EXPERIENCE_POLICY,CURRENT_EXPERIENCE_POLICY,supportedExperiencePolicy,REVIEW_DIMENSIONS,experienceRequired,configuredExperienceSurface} from './experience-contract.js';
export {EXPERIENCE_POLICY,CURRENT_EXPERIENCE_POLICY,supportedExperiencePolicy,REVIEW_DIMENSIONS,experienceRequired,assertExperienceAssessments} from './experience-contract.js';
import {createHash} from 'node:crypto';
import {mkdir,writeFile,realpath,readFile,mkdtemp,rename,rm} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {filesUnder} from '../../skills/happyhands/lib/integrity.mjs';
import Ajv from 'ajv/dist/2020.js';
import {loadRun,withRunLock,writeJson} from './store.js';
import {captureOriginals} from './capture-state.js';
import {readVerificationFile} from './verification.js';
import {designSourceContext} from './design-sources.js';
import {stageDesignGuidance} from '../skill-core/design-guidance.js';

const hash=value=>createHash('sha256').update(value).digest('hex');
const digest=value=>hash(JSON.stringify(value));
const text={type:'string',minLength:1,maxLength:12000,pattern:'\\S'};
const list=items=>({type:'array',minItems:1,maxItems:100,items});
const object=properties=>({type:'object',additionalProperties:false,required:Object.keys(properties),properties});
const strings=list(text);
const evidence=list(text);
export const AUDIT_DIMENSIONS = AUDIT_READING_TOPICS;
export const EXPERIENCE_GATES = Object.freeze(['foundation', 'brand', 'component-lineage', 'remediation', 'design-sources']);
const check=object({dimension:{enum:AUDIT_DIMENSIONS},status:{enum:['observed','inferred','needs-evidence','not-applicable']},observation:text,screenshotRefs:{type:'array',maxItems:100,items:text},reason:text});
const source=object({source:text,sha256:{type:'string',pattern:'^[a-f0-9]{64}$'},authority:{enum:['project-rule','observed','reference']},section:text,problem:text,adopt:text,preserve:text,avoid:text});
const sourceInput={type:'object',additionalProperties:false,required:['source','authority','problem','adopt','preserve','avoid'],properties:{...source.properties}};
const method=object({path:text,quote:text,application:text});
const methodInput={type:'object',additionalProperties:false,required:['path','application'],properties:{...method.properties}};
const auditSchema=object({
 version:{enum:[EXPERIENCE_POLICY,CURRENT_EXPERIENCE_POLICY]},surface:{enum:['public-page','app-screen']},
 task:object({originalRequest:text,user:text,scenario:text,outcome:text,constraints:{type:'array',maxItems:100,items:text},operatorProposals:{type:'array',maxItems:100,items:text},assumptions:{type:'array',maxItems:100,items:text},scope:text,outOfScope:text}),
 journey:list(object({step:text,userQuestion:text,action:text,observation:text,screenshotRefs:evidence,unknowns:{type:'array',maxItems:100,items:text}})),
 issues:{type:'array',maxItems:100,items:object({id:text,kind:{enum:['defect','hypothesis','user-request']},problem:text,impact:text,rootCause:text,priority:{enum:['high','medium','low']},screenshotRefs:evidence})},
 checks:list(check),designBasis:object({sources:{type:'array',maxItems:128,items:source},missingSourcesReason:text}),methods:list(method)
});
auditSchema.properties.issues.items.properties.topic = {
 type: 'string', enum: AUDIT_DIMENSIONS,
 description: 'Optional primary audit topic for this issue. Choose the topic that helps investigate the recorded evidence.'
};
const decisionSchema=object({
 version:{enum:[EXPERIENCE_POLICY,CURRENT_EXPERIENCE_POLICY]},findingId:text,problemIds:strings,readingOrder:strings,grouping:text,primaryAction:text,
 content:object({show:strings,merge:{type:'array',maxItems:100,items:text},defer:{type:'array',maxItems:100,items:text},reason:text}),
 layout:text,components:list(object({source:text,consumers:strings,states:strings,decision:text})),
 alternatives:list(object({kind:{enum:['preserve','lighter','other']},description:text,benefit:text,cost:text})),
 chosen:text,whyBetterForTask:text,tradeoffs:text,referenceApplications:{type:'array',maxItems:128,items:object({source:text,application:text,verification:text})},
 verification:list(object({criterion:text,method:text,expectedEvidence:text})),methods:list(method)
});
decisionSchema.properties.repairImpact={
 type:'string',enum:['local','broad'],
 description:'Use local only for a confirmed repair confined to one identified component instance or usage. Use broad for shared implementation, page-level or cross-route effects. Omit when the impact is unknown.'
};
decisionSchema.properties.risk={
 type:'string',enum:['shared','cross-page','write','conflict','unknown'],
 description:'Flag shared implementation, cross-page impact, data writes, conflicting evidence or unresolved impact. Each requires full verification.'
};
decisionSchema.properties.targetedChange={
 ...object({kind:{enum:['copy','link']},from:text,to:text}),
 description:'For one local change only. Supply exact visible copy or raw href before and after the change. No automatic edits.'
};
auditSchema.properties.task.properties.goal=reviewGoalSchema;
auditSchema.allOf=[{if:{properties:{version:{const:CURRENT_EXPERIENCE_POLICY}}},then:{properties:{task:{type:'object',required:['goal']}}}}];

const kernelAuditInputSchema = structuredClone(auditSchema);
kernelAuditInputSchema.required = kernelAuditInputSchema.required.filter(key => !['checks', 'designBasis'].includes(key));
kernelAuditInputSchema.properties.checks = { type: 'array', maxItems: 100, items: check };
kernelAuditInputSchema.properties.designBasis = {
 type: 'object', additionalProperties: false, required: ['sources'],
 properties: { sources: { type: 'array', maxItems: 128, items: sourceInput }, missingSourcesReason: text }
};
kernelAuditInputSchema.properties.methods = list(methodInput);

const kernelDecisionInputSchema = structuredClone(decisionSchema);
kernelDecisionInputSchema.required = kernelDecisionInputSchema.required.filter(key => key !== 'referenceApplications');
kernelDecisionInputSchema.properties.methods = list(methodInput);

const ajv=new Ajv({allErrors:true});
const validators={
 audit:ajv.compile(auditSchema),
 decision:ajv.compile(decisionSchema),
 auditInput:ajv.compile(kernelAuditInputSchema),
 decisionInput:ajv.compile(kernelDecisionInputSchema)
};
function validate(phase,input,{allowKernelShorthand=false}={}){
 const key = allowKernelShorthand && input?.version === CURRENT_EXPERIENCE_POLICY ? phase + 'Input' : phase;
 if(!validators[key](input))throw Error('Invalid experience '+phase+': '+ajv.errorsText(validators[key].errors));
 if(Buffer.byteLength(JSON.stringify(input))>256*1024)throw Error('Experience record exceeds 256 KiB. Narrow the scope; no content was truncated.');
}

export function resolveExperienceGates(run, auditData, decisionData = null) {
 const gates = [];
 if (run.spec?.designFoundation || run.manifest?.foundationApproval) gates.push('foundation');
 if (run.spec?.designFoundation?.brand || auditData?.surface === 'public-page') gates.push('brand');
 if ((decisionData?.components || []).some(row => (row.consumers?.length || 0) > 1) || decisionData?.repairImpact === 'broad' || decisionData?.risk === 'shared') {
  gates.push('component-lineage');
 }
 if (run.manifest?.onboarding?.config?.designGuidance?.remediation || run.manifest?.plan?.remediation) gates.push('remediation');
 if ((auditData?.designBasis?.sources?.length || 0) > 0) gates.push('design-sources');
 return gates;
}
export function experienceGuidanceProfile(run){
 const configured=run.manifest.onboarding?.config?.designGuidance||{};
 const surface=run.manifest.experienceAudit?.surface;
 return surface?{...configured,taste:surface,dials:undefined}:configured;
}
export function confirmedRepairImpact(run, experience){
 const {confirmation}=run.manifest;
 const decision=experience?.decision;
 if(experience?.audit.task.goal?.kind!=='repair'||confirmation?.verdict!=='supported'||
    confirmation.authority==='user-delegated'||!decision||decision.findingId!==confirmation.findingId)return 'unknown';
 const {repairImpact,problemIds,components}=decision;
 if(decision.risk||repairImpact==='broad'||problemIds.length>1||components.length>1||components[0].consumers.length>1)return 'broad';
 return repairImpact==='local'?'local':'unknown';
}
async function binding(run){
 const originals=[];
 // Hash one original at a time: a large capture plan must not load every PNG into memory together.
 for(const path of captureOriginals(run.manifest.captures.before))originals.push({path,sha256:hash(await readVerificationFile(run.directory,path,24*1024*1024))});
 const sources=await designSourceContext(run);
 return {hash:digest({project:run.spec.project,foundation:run.spec.designFoundation||null,before:run.manifest.captures.before,repository:run.manifest.onboarding?.repository||null,originals,sources:sources.map(({content,...ref})=>ref)}),sources,originals};
}

// Preserve full local method directories, including referenced rules. No handlers execute here.
const localMethods=['review-product','experience-remediation',...['information-architecture-reviewer','interaction-reviewer','error-recovery-reviewer','visual-hierarchy-reviewer','content-design-reviewer','foundation-extractor','brand-foundation-extractor','component-inventory','fix-planner','component-reuse-planner','component-state-auditor','consistency-auditor','accessibility-reviewer','responsive-reviewer','visual-qa-evaluator','judgment-distiller','regression-case-author'].map(id=>'product-design/'+id)];
export async function stageLocalMethods(directory){
 const root=fileURLToPath(new URL('../../skills/',import.meta.url)),documents=[];
 for(const method of localMethods)for(const path of await filesUnder(join(root,method))){const content=await readFile(join(root,method,path));documents.push({path:method+'/'+path,content,sha256:hash(content)});}
 const sharedWorkflow=await readFile(join(root,'happyhands/references/workflow.md'));
 documents.push({path:'happyhands/references/workflow.md',content:sharedWorkflow,sha256:hash(sharedWorkflow)});
 const files=documents.map(({path,sha256})=>({path,sha256})),sha256=digest(files),reference='experience-methods/v1/'+sha256,destination=join(directory,reference);
 await mkdir(dirname(destination),{recursive:true});
 try{await realpath(destination);}catch(error){
  if(error.code!=='ENOENT')throw error;
  const temporary=await mkdtemp(join(dirname(destination),'.pending-'));
  try{
   for(const doc of documents){const path=join(temporary,doc.path);await mkdir(dirname(path),{recursive:true});await writeFile(path,doc.content,{flag:'wx'});}
   try{await rename(temporary,destination);}catch(error){if(!['EEXIST','ENOTEMPTY','EPERM','EACCES'].includes(error.code))throw error;}
  }finally{await rm(temporary,{recursive:true,force:true});}
 }
 for(const doc of documents)if(hash(await readVerificationFile(directory,reference+'/'+doc.path,2*1024*1024))!==doc.sha256)throw Error('Local experience method snapshot changed.');
 return {reference,sha256,files,methodPolicy:METHOD_POLICY,readFirst:auditReadingMethods().map(path=>reference+'/'+path+'/SKILL.md'),availability:'Complete methods available; not proof of execution.'};
}

async function resolveAndVerifyMethods(run,methods,surface,{autoBackfill=false}={}){
 const bindings=[];
 const design=await stageDesignGuidance(run.directory,'review',{...run.manifest.onboarding?.config?.designGuidance,taste:surface,dials:undefined});
 const local=await stageLocalMethods(run.directory);
 const prefixes=[design.metadata.reference+'/',local.reference+'/'];
 const candidatePaths=[
  ...design.packs.flatMap(pack=>pack.documents.filter(doc=>doc.path.endsWith('.md')).map(doc=>`${design.metadata.reference}/${pack.metadata.id}/${doc.path}`)),
  ...local.files.filter(file=>file.path.endsWith('.md')).map(file=>`${local.reference}/${file.path}`)
 ];
 for(const row of methods){
  const suppliedPath=row.path;
  if(autoBackfill&&!prefixes.some(prefix=>row.path.startsWith(prefix))){
   const normalized=row.path.replace(/^\/+/,'');
   const matches=candidatePaths.filter(candidate=>prefixes.some(prefix=>candidate===prefix+normalized));
   if(matches.length===1)row.path=matches[0];
  }
  if(!prefixes.some(prefix=>row.path.startsWith(prefix)))throw Error('Method application must cite a staged complete method, not an authored summary.');
  const content=(await readVerificationFile(run.directory,row.path,2*1024*1024)).toString('utf8');
  if(autoBackfill&&row.quote===undefined){
   const body=content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/,'');
   const anchor=body.split(/\r?\n/).map(line=>line.trim()).find(line=>line.length>=8&&!line.startsWith('---'));
   if(!anchor)throw Error('Staged method snapshot has no quotable anchor line: '+row.path);
   row.quote=anchor;
  }
  if(!row.path.endsWith('.md')||!row.quote||!content.includes(row.quote))throw Error('Method quote does not match its Markdown snapshot.');
  if(autoBackfill&&[row.quote,row.path,suppliedPath].some(value=>value.trim()===row.application.trim()))throw Error('Explain how this method affected the task decision. A path or quotation alone is not an application.');
  bindings.push({path:row.path,sha256:hash(content)});
 }
 if(surface==='public-page'&&!methods.some(row=>row.path.includes('/web-taste/')))throw Error('Public websites require an applied web-taste method.');
 return bindings;
}

function backfillAuditMechanicalFields(audit, sources) {
 const refs = new Map(sources.map(ref => [ref.id || ref.path, ref]));
 audit.designBasis ||= { sources: [], missingSourcesReason: sources.length ? 'See bound designBasis.sources.' : 'No external or local design source files were configured for this Run.' };
 if (!audit.designBasis.missingSourcesReason) {
  audit.designBasis.missingSourcesReason = audit.designBasis.sources.length
   ? 'All configured design sources are accounted for in designBasis.sources.'
   : 'No external or local design source files were configured for this Run.';
 }
 for (const row of audit.designBasis.sources) {
  const ref = refs.get(row.source);
  if (!ref) continue;
  if (row.sha256 === undefined) row.sha256 = ref.sha256;
  if (row.section === undefined) {
   const heading = ref.content.split(/\r?\n/).find(line => line.trim().length > 0);
   if (heading) row.section = heading;
  }
 }
 if (!Array.isArray(audit.checks) || audit.checks.length < AUDIT_DIMENSIONS.length) {
  const provided = new Map((audit.checks || []).map(item => [item.dimension, item]));
  if (provided.size !== (audit.checks || []).length) throw Error('Duplicate audit dimension checks.');
  audit.checks = AUDIT_DIMENSIONS.map(dimension => provided.get(dimension) || {
   dimension,
   status: 'needs-evidence',
   observation: 'Omitted from focused kernel submission; dimension was not asserted in pre-audit.',
   screenshotRefs: [],
   reason: 'Runtime auto-backfill preserves explicit unknown status rather than implying a pass.'
  });
 }
}

function backfillDecisionMechanicalFields(decision, auditData) {
 const auditSources = auditData.designBasis?.sources || [];
 if (new Set(decision.referenceApplications?.map(row => row.source)).size !== (decision.referenceApplications?.length ?? 0)) throw Error('Duplicate design reference applications.');
 if (decision.referenceApplications === undefined) {
  decision.referenceApplications = auditSources.map(row => ({
   source: row.source,
   application: `Adopt: ${row.adopt}; Preserve: ${row.preserve}; Avoid: ${row.avoid}`,
   verification: 'Verify against matched before/after captures and the frozen design basis.'
  }));
 } else if (decision.referenceApplications.length < auditSources.length) {
  const existing = new Map(decision.referenceApplications.map(row => [row.source, row]));
  if ([...existing.keys()].every(sourceId => auditSources.some(row => row.source === sourceId))) {
   decision.referenceApplications = auditSources.map(row => existing.get(row.source) || {
    source: row.source,
    application: `Retained audit disposition (${row.adopt}) without additional overrides.`,
    verification: 'Verify preserved constraints against baseline.'
   });
  }
 }
}

// Preserve provenance outside the author-supplied schema. The immutable record
// hashes these indexes together with the resolved data they identify.
function generatedFields(raw, resolved, phase) {
 const indexes = (rows, missing) => rows.flatMap((row, i) => missing(row) ? [i] : []);
 const methodQuotes = indexes(raw.methods, row => row.quote === undefined);
 if (phase === 'audit') return {
  methodQuotes,
  sourceSections: indexes(raw.designBasis?.sources || [], row => row.section === undefined),
  uninspected: AUDIT_DIMENSIONS.filter(topic => !raw.checks?.some(row => row.dimension === topic))
 };
 return {
  methodQuotes,
  referenceApplications: indexes(resolved.referenceApplications, row => !raw.referenceApplications?.some(item => item.source === row.source))
 };
}
function assertReferences(audit,sources){
 const refs=new Map(sources.map(ref=>[ref.id||ref.path,ref]));
 if(refs.size!==sources.length)throw Error('Duplicate selected design source identities.');
 const used=new Set();
 for(const row of audit.designBasis.sources){
  const ref=refs.get(row.source);
  if(!ref||ref.sha256!==row.sha256||used.has(row.source))throw Error('Design basis must match a unique actual selected source and hash.');
  used.add(row.source);
  // Selecting a public reference never establishes a target project requirement.
  if(ref.id&&row.authority!=='reference')throw Error('Selected external sources are references, not approved project rules.');
  if(row.authority==='project-rule'&&runObserved(ref))throw Error('Observed extraction cannot become a project rule.');
  if(!ref.content.includes(row.section))throw Error('Design basis section is absent from the selected source.');
 }
 if(used.size!==refs.size)throw Error('Explain adaptation or rejection of every selected design source.');
}
const runObserved=ref=>ref.origin==='observed'||ref.status==='observed';
export async function experienceContext(directory, surface, {step, topic} = {}) {
 const run = await loadRun(directory);
 const audit = run.manifest.experienceAudit ? await readExperienceRecord(run, 'audit') : null;
 surface ??= audit?.data.surface ?? configuredExperienceSurface(run.manifest) ?? 'app-screen';
 if (!['app-screen', 'public-page'].includes(surface)) throw Error('Choose public-page or app-screen.');
 if (audit && surface !== audit.data.surface) throw Error('The experience surface is frozen by the audit. Choose a new Run to change it.');
 if (audit && (step !== undefined || topic !== undefined)) throw Error('Pre-audit steps are available only before the audit is saved.');
 const policy = run.manifest.experiencePolicy || CURRENT_EXPERIENCE_POLICY;
 const auditStep = step ?? 'inspect';
 if (!audit) {
  if (!['inspect', 'method', 'record'].includes(auditStep)) throw Error('Choose an audit step: inspect, method or record.');
  if (topic !== undefined && (auditStep !== 'method' || !AUDIT_DIMENSIONS.includes(topic))) throw Error('Choose one audit dimension as --topic with --step method.');
  if (auditStep !== 'method') {
   const readingPlan = buildAuditStepReadingPlan({stage: 'audit', surface, groups: []}, auditStep);
   if (auditStep === 'record') {
    const scopedAuditSchema = structuredClone(policy === CURRENT_EXPERIENCE_POLICY ? kernelAuditInputSchema : auditSchema);
    scopedAuditSchema.properties.version = {const: policy};
    scopedAuditSchema.properties.task.properties.goal.description = 'For a read-only investigation use kind review without allowedChanges. Describe the investigation in scope and outOfScope. Any later repair requires separate approval.';
    return {step: auditStep, surface, policy, readingPlan, auditSchema: scopedAuditSchema,
     instructions: 'Trace the task from entry through decision, action, feedback and recovery where relevant. Name the observation that changed your choice in each method application. In task-design-review@2, omit uninspected dimensions to record needs-evidence. Omitted quotes and source sections are automatic locators only. For each issue with a clear primary topic, set issues[].topic to help route baseline diagnosis. Leave it out when uncertain. Submit with experience --phase audit --input FILE.'};
   }
   const {originals, sources} = await binding(run);
   const designSources = sources.map(({id, path, sha256}) => ({
    ...(id ? {id} : {}), path, sha256, relativeTo: id ? 'run' : 'project'
   }));
   const requestedChange = requestEvidence(run.spec).map(row => row.observation).join('\n');
   return {step: auditStep, surface, policy, project: run.spec.project, sourceSpec: 'experience.json',
    ...(requestedChange ? {requestedChange} : {}), originals, designSources,
    ...(designSources.some(source => source.relativeTo === 'project') ? {projectRoot: run.manifest.onboarding.config.repo} : {}),
    readingPlan, topics: AUDIT_DIMENSIONS,
    instructions: 'Start with the user’s task and the original captures. Identify where the user can proceed, gets stuck, or needs more evidence. Consult a relevant project rule by its path. Use --step method for the primary method, optionally with --topic for one observed question. Once ready, use --step record for the audit format.'};
  }
 }
 const design = await stageDesignGuidance(directory, 'review', {...run.manifest.onboarding?.config?.designGuidance, taste: surface, dials: undefined});
 const local = await stageLocalMethods(directory);
 const plan = buildGuidanceReadingPlan({design, local, stage: audit ? 'decision' : 'audit', goal: audit?.data.task.goal});
 const readingPlan = audit ? plan : buildAuditStepReadingPlan(plan, 'method', topic);
 if (!audit) {
  return {step: 'method', surface, policy, readingPlan,
   instructions: 'Use the listed method to assess the observation. Paths are relative to the run. Read readOnce guidance on first use and reuse documents with the same path and hash. Keep project rules authoritative and ground observations in evidence. Open another topic only for another question. Use --step record when ready.'};
 }
 const embeddedAdapters = readingPlan.groups.filter(group => group.embedded.length).map(group => ({
  ...group.embedded[0], text: design.packs.find(pack => pack.metadata.id === group.id).adapter
 }));
 const bound = await binding(run);
 const scopedDecisionSchema = structuredClone(policy === CURRENT_EXPERIENCE_POLICY ? kernelDecisionInputSchema : decisionSchema);
 scopedDecisionSchema.properties.version = {const: policy};
 return {readingPlan, embeddedAdapters, localMethods: local, policy, project: run.spec.project, surface,
  originals: bound.originals, designSources: bound.sources, designGuidance: design.metadata, decisionSchema: scopedDecisionSchema,
  instructions: 'Follow readingPlan for this stage. Read all mustRead documents and the frozen audit. Open onDemand references when relevant. Write the decision against decisionSchema for the current diagnosed and confirmed scope. Compare a lighter alternative or preservation. Describe how each method or selected Design.md changed the layout, interaction or preservation decision. In task-design-review@2, omitted referenceApplications retain the audit position only. For shared changes name the implementation and affected consumer files by repository-relative path. Plan matched region.instance captures with sourceEntries for each affected consumer. Record repairImpact only when known. A shared component or page-level change has broad impact.'};
}
export async function saveExperienceRecord(directory,phase,rawInput){
 if(!['audit','decision'].includes(phase))throw Error('Choose audit or decision.');
 validate(phase,rawInput,{allowKernelShorthand:true});
 const input=structuredClone(rawInput);
 const autoBackfill=input.version===CURRENT_EXPERIENCE_POLICY;
 return withRunLock(directory,async()=>{
  const run=await loadRun(directory),key=phase==='audit'?'experienceAudit':'designDecision';
  if(run.manifest.experiencePolicy===CURRENT_EXPERIENCE_POLICY&&input.version!==CURRENT_EXPERIENCE_POLICY)throw Error('A new goal-bound run cannot downgrade to the legacy experience policy.');
  if(run.manifest.mode!=='review'||run.manifest[key]||run.manifest.plan||run.manifest.execution||run.manifest.captures.after||run.manifest.judgment)throw Error('Experience records are immutable review inputs; continue in a fresh run.');
  if(!run.manifest.captures.before)throw Error('Capture before evidence first.');
  if(phase==='audit'&&(run.manifest.diagnosis||run.manifest.confirmation))throw Error('Audit and reference adaptation precede formal diagnosis. Continue in a fresh run.');
  const bound=await binding(run);
  if(!bound.originals.length)throw Error('Experience audit requires original before screenshots.');
  let audit,methodBindings;
  if(phase==='audit'){
   if(autoBackfill)backfillAuditMechanicalFields(input,bound.sources);
   if(input.task.goal&&!input.task.originalRequest.includes(input.task.goal.requestQuote))throw Error('Design goal must quote the original user request, not an operator proposal.');
   const ids=input.issues.map(row=>row.id);if(new Set(ids).size!==ids.length)throw Error('Duplicate audit problem IDs.');
   if(!Array.isArray(input.checks)||input.checks.length!==AUDIT_DIMENSIONS.length||AUDIT_DIMENSIONS.some(dimension=>!input.checks.some(row=>row.dimension===dimension)))throw Error('Audit must cover each task/detail dimension exactly once, including unknowns.');
   const refs=new Set(bound.originals.map(row=>row.path));
   for(const row of [...input.journey,...input.issues,...input.checks]){
    if(row.screenshotRefs.some(ref=>!refs.has(ref)))throw Error('Audit cites an unavailable before original.');
    if(row.status==='observed'&&!row.screenshotRefs.length)throw Error('Observed checks require a screenshot anchor; runtime claims additionally require real action records.');
   }
   assertReferences(input,bound.sources);
   methodBindings=await resolveAndVerifyMethods(run,input.methods,input.surface,{autoBackfill});
   validate('audit',input);
  }else{
   audit=await readExperienceRecord(run,'audit');
   if(input.version!==audit.version)throw Error('Decision and audit policy versions must match.');
   if(!run.manifest.diagnosis||run.manifest.confirmation?.verdict!=='supported'||input.findingId!==run.manifest.confirmation.findingId)throw Error('Decision requires the current diagnosed and confirmed repair scope.');
   if(input.problemIds.some(id=>!audit.data.issues.some(row=>row.id===id)))throw Error('Decision must trace to audited problems.');
   if(!input.alternatives.some(row=>['preserve','lighter'].includes(row.kind)))throw Error('Compare a lighter alternative or preservation before adding structure.');
   if(autoBackfill)backfillDecisionMechanicalFields(input,audit.data);
   const sources=audit.data.designBasis.sources.map(row=>row.source);
   if(input.referenceApplications.length!==sources.length||new Set(input.referenceApplications.map(row=>row.source)).size!==sources.length||input.referenceApplications.some(row=>!sources.includes(row.source)))throw Error('Decision must explain application or rejection and verification of each design basis.');
   methodBindings=await resolveAndVerifyMethods(run,input.methods,audit.data.surface,{autoBackfill});
   validate('decision',input);
  }
  const traceCriteria=!!audit&&input.version===CURRENT_EXPERIENCE_POLICY;
  const gates=resolveExperienceGates(run,phase==='audit'?input:audit.data,phase==='decision'?input:null);
  const record={version:input.version,phase,runId:run.manifest.id,gates,methodBindings,baseline:bound.hash,...(audit?{auditHash:run.manifest.experienceAudit.sha256,scopeHash:digest(run.manifest.confirmation),diagnosisHash:hash(await readVerificationFile(directory,run.manifest.diagnosis.path,2*1024*1024))}:{}),...(traceCriteria?{traceCriteria:true}:{}),data:input};
  if(autoBackfill)record.generated=generatedFields(rawInput,input,phase);
  if(traceCriteria)record.traceDesign=true;
  const bytes=JSON.stringify(record,null,2)+'\n',sha256=hash(bytes),path=`experience/${phase}-${sha256}.json`;
  await mkdir(join(directory,'experience'),{recursive:true});if(await realpath(join(directory,'experience'))!==join(await realpath(directory),'experience'))throw Error('Experience storage cannot use symlinks.');await writeFile(join(directory,path),bytes,{flag:'wx'});
  run.manifest.experiencePolicy=input.version;run.manifest[key]={path,sha256,...(phase==='audit'?{surface:input.surface,...(input.task.goal?{goal:input.task.goal}:{})}:{}),...(traceCriteria?{traceCriteria:true,traceDesign:true}:{})};
  await writeJson(join(directory,'run.json'),run.manifest);return run.manifest[key];
 });
}
export async function readExperienceRecord(run,phase){
 const ref=run.manifest[phase==='audit'?'experienceAudit':'designDecision'];
 if(!ref||ref.path!==`experience/${phase}-${ref.sha256}.json`||!/^[a-f0-9]{64}$/.test(ref.sha256))throw Error('Missing or invalid experience '+phase+'; record it before continuing.');
 const bytes=await readVerificationFile(run.directory,ref.path,512*1024);
 if(hash(bytes)!==ref.sha256)throw Error('Experience '+phase+' changed.');
 const record=JSON.parse(bytes);validate(phase,record.data);
 if(record.runId!==run.manifest.id||record.phase!==phase||!supportedExperiencePolicy(record.version)||record.version!==record.data.version||record.version!==run.manifest.experiencePolicy||record.baseline!==(await binding(run)).hash)throw Error('Experience evidence or task changed; continue in a fresh run.');
 if(phase==='audit'){
  if(JSON.stringify(ref.goal||null)!==JSON.stringify(record.data.task.goal||null))throw Error('Design goal reference changed.');
  if(record.data.task.goal&&!record.data.task.originalRequest.includes(record.data.task.goal.requestQuote))throw Error('Design goal no longer matches its request.');
  if(ref.surface!==record.data.surface)throw Error('Experience surface changed.');
  assertReferences(record.data,await designSourceContext(run));
 }else{
  if(record.traceCriteria!==ref.traceCriteria||record.traceDesign!==ref.traceDesign)throw Error('Design decision evidence requirements changed.');
  await readExperienceRecord(run,'audit');
  if(record.auditHash!==run.manifest.experienceAudit.sha256||record.scopeHash!==digest(run.manifest.confirmation)||record.diagnosisHash!==hash(await readVerificationFile(run.directory,run.manifest.diagnosis.path,2*1024*1024)))throw Error('Design decision scope changed.');
 }
 if(!Array.isArray(record.methodBindings)||record.methodBindings.length!==record.data.methods.length)throw Error('Method bindings missing.');
 for(const [index,row] of record.data.methods.entries()){const ref=record.methodBindings[index];if(ref.path!==row.path||hash(await readVerificationFile(run.directory,row.path,2*1024*1024))!==ref.sha256)throw Error('Applied method snapshot changed.');}
 return record;
}
export async function experienceFor(run,phase='audit'){
 if(!experienceRequired(run))return null;
 const audit=await readExperienceRecord(run,'audit');
 const decision=phase==='decision'?await readExperienceRecord(run,'decision'):null;
 return {methodRoot:run.directory,policy:run.manifest.experiencePolicy,audit:audit.data,
  ...(audit.generated?{generatedAuditFields:audit.generated}:{}),
  ...(decision?.generated?{generatedDecisionFields:decision.generated}:{}),
  ...(decision?{decision:decision.data}:{}),auditHash:run.manifest.experienceAudit.sha256,
  ...(decision?{decisionHash:run.manifest.designDecision.sha256}:{})};
}
export const EXPERIENCE_INSTRUCTIONS=[
 'Start from the original user task and baseline, then inspect the candidate; only then read the operator decision and verification counts.',
 'Follow entry, decision, action, feedback and recovery where applicable. Operator proposals and hypotheses are not user requirements or defects.',
 'Challenge a compliant solution that worsens hierarchy, grouping, density, reading distance, action clarity or content burden. Compare the lighter/preserve alternative. Tables and labels can be appropriate for comparison tasks; do not ban a format or count fields.',
 'Identify which method or Design.md choice affected the result and its cost to the user. A quotation or implementation proposal alone cannot establish a benefit. generatedAuditFields and generatedDecisionFields list automatic locators or inherited text by zero-based index. Omitted dimensions remain uninspected.',
 'For complete review, cite inspected matched states for task and hierarchy. Compare the targeted originals in designComparison. Cite each affected shared consumer instance in the design-system assessment. Missing evidence is not a pass.',
 'When claiming improvement with selected design sources, cite the same target pairs in the design-system assessment. Explain how applying or declining the reference affected the task on screen.',
 'For improved, link a passing criterion to the changed source and the affected task originals. If frames are identical, cite the verified normal interaction in both the criterion and review. Explain the user benefit independently of pixel changes.',
 'Current normal-page task/detail checks precede responsive regressions.', COMPONENT_LINEAGE_CRITERION
].join(' ');

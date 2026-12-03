import {readVerificationFile,verificationHash} from './verification.js';

export const findingDiagnosisHash=diagnosis=>verificationHash(JSON.stringify(diagnosis));
// Scheduling metadata must not reopen an already rejected candidate. Keep the
// full diagnosis hash for scope authorization, and bind judgments to its facts.
export function findingAssessmentContextHash(diagnosis){
 const {generatedAt,priorityOverrides,findings,...context}=diagnosis;
 return verificationHash(JSON.stringify({...context,findings:findings.map(({priority,humanPriority,authoredPriority,...finding})=>finding).sort((a,b)=>a.id.localeCompare(b.id))}));
}
export const assessmentVerdicts=['defect','needs-evidence','not-issue'];

// Operator judgments remain separate from original model output and human acceptance.
export async function readFindingAssessments(run,diagnosis){
 const ref=run.manifest.findingAssessments;
 if(!ref)return [];
 if(!/^[a-f0-9]{64}$/.test(ref.hash)||ref.path!==`finding-assessments/${ref.hash}.json`)throw Error('Invalid finding assessment reference.');
 const bytes=await readVerificationFile(run.directory,ref.path,512*1024);
 if(verificationHash(bytes)!==ref.hash)throw Error('Finding assessment record changed.');
 const record=JSON.parse(bytes);
 if(record.version!=='finding-assessments@1'||record.runId!==run.manifest.id||!Array.isArray(record.assessments)||record.assessments.length>200)throw Error('Invalid finding assessment record.');
 if(record.contextHash!==undefined&&!/^[a-f0-9]{64}$/.test(record.contextHash))throw Error('Invalid finding assessment context.');
 if(record.contextHash?record.contextHash!==findingAssessmentContextHash(diagnosis):record.diagnosisHash!==findingDiagnosisHash(diagnosis))return [];
 const ids=new Set();
 for(const item of record.assessments){
  const finding=diagnosis.findings.find(f=>f.id===item.findingId);
  if(!finding||ids.has(item.findingId)||!assessmentVerdicts.includes(item.verdict)||item.authority!=='operator'||typeof item.note!=='string'||item.note.trim().length<5||item.note.length>2000||!Array.isArray(item.evidenceRefs)||!item.evidenceRefs.length||new Set(item.evidenceRefs).size!==item.evidenceRefs.length||item.evidenceRefs.some(id=>!finding.evidenceRefs?.includes(id)||!diagnosis.evidence.some(e=>e.id===id))||!Number.isFinite(Date.parse(item.assessedAt)))throw Error('Invalid finding assessment judgment or evidence.');
  ids.add(item.findingId);
 }
 return record.assessments;
}

export function requiresFindingAssessment(finding,diagnosis){
 if(finding.verificationStatus==='supported')return false;
 const requested=(finding.sources||[]).some(source=>source.type==='experience-spec')&&finding.evidenceRefs?.some(id=>diagnosis?.evidence.some(item=>item.id===id&&item.type==='authored-observation'&&item.source==='authored-sample'));
 return !requested;
}

export function findingIsExcluded(finding,assessments){
 return assessments.some(item=>item.findingId===finding.id&&item.verdict!=='defect');
}

export function findingIsAssessedDefect(finding,assessments){
 return assessments.some(item=>item.findingId===finding.id&&item.verdict==='defect');
}

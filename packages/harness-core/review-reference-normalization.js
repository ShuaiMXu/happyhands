import {assertVisualReview} from './visual-review.js';
import {verificationHash} from './verification.js';
// Only exact, unique IDs can be converted. Semantic content is never edited.
export function normalizeReviewReferences(original,manifest){
 const normalized=mapReviewReferences(original,manifest);
 assertVisualReview(normalized.review,manifest);
 return normalized;
}

// A native model response is not yet a full visual-review record. Its envelope,
// coverage, citations and verdict are validated by the calling review session.
export function mapReviewReferences(original,manifest){
 const result=structuredClone(original),records=manifest.verificationRecords||[],changes=[];
 for(const key of ['verificationRefs','attachmentRefs']){
  if(result[key]!==undefined && (!Array.isArray(result[key]) || result[key].some(id=>typeof id!=='string'||!id)))
    throw Error(key+' must be an array of reference IDs.');
 }
 const byId=new Map(records.map(record=>[record.id,record]));
 const byArtifact=new Map();for(const record of records){
  if(!record.artifactId)continue;
  if(byId.has(record.artifactId)||manifest.reviewAttachments?.some(attachment=>attachment.id===record.artifactId))
    throw Error('Verification artifact and review reference IDs must be unique across namespaces.');
  const rows=byArtifact.get(record.artifactId)||[];rows.push(record);byArtifact.set(record.artifactId,rows);
 }
 if(result.verificationRefs){result.verificationRefs=result.verificationRefs.map(value=>{if(byId.has(value))return value;const candidates=byArtifact.get(value);if(candidates?.length!==1)throw Error('Verification reference has no unique exact mapping.');changes.push({field:'verificationRefs',from:value,to:candidates[0].id});return candidates[0].id;});}
 if(result.attachmentRefs){result.attachmentRefs=result.attachmentRefs.filter(value=>{
  if(manifest.reviewAttachments?.some(item=>item.id===value))return true;
  const candidates=byArtifact.get(value);if(candidates?.length!==1)throw Error('Attachment reference is unknown or ambiguous.');
  const record=candidates[0];if(!result.verificationRefs?.includes(record.id)||!record.images?.length||record.images.some(image=>!result.screenshotRefs?.includes(image.path)))throw Error('Removing a verification UUID requires its inspected originals and verification record citation.');
  changes.push({field:'attachmentRefs',from:value,to:null});return false;
 });}
 if(changes.length && (!Array.isArray(result.screenshotRefs) ||
     (result.verificationDigest!==undefined && result.verificationDigest!==manifest.verificationEvidence?.digest)))
   throw Error('Metadata conversion must preserve the original screenshot list and verification digest.');
 return {review:result,provenance:{version:'review-reference-normalization@1',originalHash:verificationHash(original),normalizedHash:verificationHash(result),changes,limitation:'Exact reference conversion only; does not prove reviewer inspection or human acceptance.'}};
}

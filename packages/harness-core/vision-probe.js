import {mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {assertVisualInput} from './api-models.js';
import {pngDimensions} from './whole-page.js';
import {readVerificationFile,verificationHash} from './verification.js';
import {reserveReviewCall,settleReviewCall,reviewUsageCollector,detectBase64ImageInText} from './review-costs.js';

export async function runVisionTransportProbe(directory, options, probePath, probeHash, {phase = 'review', verificationRecord, attachmentId} = {}) {
  options.signal?.throwIfAborted();
  await mkdir(options.cwd, { recursive: true });
  const probeDir = await mkdtemp(join(options.cwd, 'vision-probe-'));
  const subDir = probePath.split('/')[0];
  await mkdir(join(probeDir, subDir), { recursive: true });
  const bytes = await readVerificationFile(directory, probePath, 24 * 1024 * 1024);
  if (verificationHash(bytes) !== probeHash) throw Error('Vision probe input changed after planning.');
  const dims = pngDimensions(bytes);
  const localImg = join(probeDir, probePath);
  await writeFile(localImg, bytes);
  const resultPath = join(probeDir, 'probe-result.json');
  const args = ['exec', '-C', probeDir, '--skip-git-repo-check', '--ephemeral', '-s', 'read-only', '-c', 'project_doc_max_bytes=0', '--json', '-o', resultPath, '-i', localImg, '--', '-'];
  const sample = verificationRecord ? {recordId:verificationRecord.id, artifactId:verificationRecord.artifactId, attachmentId:attachmentId || null} : null;
  const prompt = `Check the single attached PNG via native image input. Return only JSON with inspected (boolean), reference (${JSON.stringify(probePath)}), width and height (original pixel dimensions as integers). If unavailable, set inspected to false. Do not guess, use tools or emit image bytes.\n` +
    (sample ? `For the metadata routing exercise ${JSON.stringify(sample)}, also return verificationRefs (recordId only) and attachmentRefs (attachmentId only if present). Never cite the artifactId in either list.\n` : '');
  const command = process.env.WORKBENCH_CODEX || 'codex';
  if (!options.generate.prepare && options.generate.visualCapability) assertVisualInput(await options.generate.visualCapability(undefined, probeDir));
  const invoke = options.generate.prepare ? await options.generate.prepare(command, args) : launchOpts => options.generate(command, args, launchOpts);
  options.signal?.throwIfAborted();
  const modelIdentity = invoke.model ? {...options.modelIdentity, model: invoke.model} : options.modelIdentity || null;
  const probeKey = verificationHash({ kind: 'vision-probe@2', phase, probePath, probeHash, modelIdentity, sample });
  const callId = await reserveReviewCall(directory, { key: probeKey, stage: phase + ':vision-probe', policy: options.costPolicy, modelIdentity, retryReason: options.retryReason, imageCount:1 });
  const usage = reviewUsageCollector();
  let events = '', failure = null, returned = false;
  try {
    await invoke({
      cwd: probeDir,
      input: prompt,
      signal: options.signal,
      onOutput: (chunk, stream) => {
        if (stream !== 'stderr') usage.push(chunk);
        events = (events + chunk).slice(-1024 * 1024);
      }
    });
    returned = true;
    const raw = await readVerificationFile(probeDir, 'probe-result.json', 16 * 1024);
    if (usage.hasBase64TextLeak() || detectBase64ImageInText(raw)) {
      throw Error('Vision probe detected base64-encoded PNG bytes in plain text output; fix the image input adapter before running full visual review.');
    }
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.inspected !== true || parsed.reference !== probePath ||
        parsed.width !== dims.width || parsed.height !== dims.height) {
      throw Error('Vision probe could not confirm the attached PNG reference and exact pixel dimensions.');
    }
    if (sample && (JSON.stringify(parsed.verificationRefs) !== JSON.stringify([sample.recordId]) ||
        JSON.stringify(parsed.attachmentRefs) !== JSON.stringify(sample.attachmentId ? [sample.attachmentId] : []))) {
      throw Error('Vision probe mixed verification record IDs, artifact UUIDs or attachment references.');
    }
    if ([await readVerificationFile(probeDir,probePath,24*1024*1024),await readVerificationFile(directory,probePath,24*1024*1024)]
      .some(current => verificationHash(current) !== probeHash)) throw Error('Vision probe original changed during inspection.');
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    const measured = usage.finish();
    await settleReviewCall(directory, callId, { usage: measured, outcome: failure && !returned ? (measured ? 'failed' : 'uncertain') : 'completed', error: failure ? String(failure.message).slice(0, 2000) : null });
    await writeFile(join(probeDir, 'probe-events.jsonl'), events);
  }
  return { status: 'vision-probe-passed', scope: 'attachment-metadata-only', visual: 'not-reviewed',
    assurance: 'The response matched the PNG reference and dimensions. This does not prove that the model saw or reviewed the image.',
    referenceRouting: sample ? 'checked' : 'no-verification-sample',
    probedOriginal: probePath, sha256: probeHash, dimensions: dims, callId, usage: usage.finish() };
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile,symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import sample from '../examples/happyclaw-site/experience.json' with {type:'json'};
import {createRun,loadRun} from '../packages/harness-core/store.js';
import {configureReviewCosts,reserveReviewCall,settleReviewCall,reviewCostReport,readReviewCosts,reviewUsageCollector,reconcileReviewCall} from '../packages/harness-core/review-costs.js';
const key='1'.repeat(64),measured={input_tokens:100,cached_input_tokens:80,output_tokens:10};
test('short PNG payloads split across chunks are detected even inside discarded log lines',()=>{
 const collector=reviewUsageCollector();
 collector.push('{"type":"item.completed","text":"'+'x'.repeat(300000));
 collector.push('iVBOR');
 collector.push('w0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1sAAAAASUVORK5CYII="}\n');
 collector.push(JSON.stringify({type:'turn.completed',usage:measured})+'\n');
 assert.equal(collector.hasBase64TextLeak(),true);
 assert.deepEqual(collector.finish(),measured);
});
async function fixture(t){const root=await mkdtemp(join(tmpdir(),'hh-review-cost-'));t.after(()=>rm(root,{recursive:true,force:true}));return createRun({spec:structuredClone(sample),url:'http://localhost',outputRoot:root});}
test('usage parsing handles split JSON, identical duplicates, cache counts and ambiguous/oversized output',()=>{
 const c=reviewUsageCollector(),line=JSON.stringify({type:'turn.completed',usage:measured});c.push(line.slice(0,10));c.push(line.slice(10)+'\n'+line+'\n');assert.deepEqual(c.finish(),measured);
 const ambiguous=reviewUsageCollector();ambiguous.push(line+'\n'+JSON.stringify({type:'turn.completed',usage:{...measured,input_tokens:101}}));assert.equal(ambiguous.finish(),null);
 const oversized=reviewUsageCollector();oversized.push('x'.repeat(300000));oversized.push('\n'+line);assert.equal(oversized.finish(),null);
 assert.equal(reviewUsageCollector().finish(),null);
});
test('large item events do not hide usage or turn conflicting receipts into a measured call',()=>{
  const item = JSON.stringify({type:'item.completed',item:{type:'command_execution',aggregated_output:'x'.repeat(400_000)}});
  const receipt = JSON.stringify({type:'turn.completed',usage:measured});
  const collector = reviewUsageCollector();
  collector.push(item.slice(0, 200_000));
  collector.push(item.slice(200_000));
  collector.push('\n'+receipt);
  assert.deepEqual(collector.finish(), measured);

  const conflicting = reviewUsageCollector();
  conflicting.push(receipt+'\n'+item+'\n');
  conflicting.push(JSON.stringify({type:'turn.completed',usage:{...measured,output_tokens:11}}));
  assert.equal(conflicting.finish(), null);
});
test('concurrent reservations cannot overspend a one-call policy; policy changes preserve all costs',async t=>{
 const {directory}=await fixture(t);await configureReviewCosts(directory,{maxCalls:1},'One measured call');
 const results=await Promise.allSettled([reserveReviewCall(directory,{key,stage:'regional'}),reserveReviewCall(directory,{key,stage:'regional'})]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 const id=results.find(r=>r.status==='fulfilled').value;await settleReviewCall(directory,id,{usage:measured});
 await assert.rejects(reserveReviewCall(directory,{key:'2'.repeat(64),stage:'cross'}),/budget exhausted/);
 await configureReviewCosts(directory,{maxCalls:2},'Explicitly allow a second call');const report=await reviewCostReport(directory);assert.equal(report.totals.calls,1);assert.equal(report.totals.uncachedInputTokens,20);assert.equal(report.policyChanges.length,2);
});
test('unknown usage and exhausted token thresholds block the next call instead of counting as zero',async t=>{
 const a=await fixture(t);await configureReviewCosts(a.directory,{maxInputTokens:100},'Measured limit');const id=await reserveReviewCall(a.directory,{key,stage:'regional'});await settleReviewCall(a.directory,id);await assert.rejects(reserveReviewCall(a.directory,{key:'2'.repeat(64),stage:'cross'}),/unknown/);
 const b=await fixture(t);await configureReviewCosts(b.directory,{maxInputTokens:100},'Measured limit');const other=await reserveReviewCall(b.directory,{key,stage:'regional'});await settleReviewCall(b.directory,other,{usage:measured});await assert.rejects(reserveReviewCall(b.directory,{key:'2'.repeat(64),stage:'cross'}),/token budget/);
});

test('Claude Code execution distinguishes missing counts from measured zero and includes cache writes', () => {
  const parse = usage => {
    const collector = reviewUsageCollector();
    collector.push(JSON.stringify({type: 'result', subtype: 'success', usage}));
    return collector.finish();
  };
  for (const usage of [undefined, {}, {input_tokens: 1}, {output_tokens: 0}, {input_tokens: 0, output_tokens: null},
    {input_tokens: 2, output_tokens: 0, cache_creation_input_tokens: -1}, {input_tokens: '0', output_tokens: 2}]) {
    assert.equal(parse(usage), null);
  }
  assert.deepEqual(parse({input_tokens: 0, output_tokens: 0}), {input_tokens: 0, cached_input_tokens: 0, output_tokens: 0});
  assert.deepEqual(parse({input_tokens: 16, output_tokens: 10, cache_read_input_tokens: 80, cache_creation_input_tokens: 4}), measured);
});

test('unknown receipt exposes a reconcilable ID, and only a completed receipt restores a completed call', async t => {
  const {directory} = await fixture(t);
  const id = await reserveReviewCall(directory, {key, stage: 'diagnosis', policy: {maxOutputTokens: 1}});
  await settleReviewCall(directory, id);
  assert.deepEqual((await reviewCostReport(directory)).unmeasured, [{id, stage: 'diagnosis'}]);
  const next = () => reserveReviewCall(directory, {key: '2'.repeat(64), stage: 'cross'});
  await assert.rejects(next(), /usage is unknown/);
  const usage = {input_tokens: 0, cached_input_tokens: 0, output_tokens: 0};
  const reconcile = async execution => {
    const evidencePath = 'receipt.json';
    await writeFile(join(directory, evidencePath), JSON.stringify({callId: id, execution, usage, providerReceipt: 'Synthetic receipt'}));
    return reconcileReviewCall(directory, id, {reason: 'Test reconciliation', evidencePath});
  };
  await assert.rejects(reconcile('not-started'), /completed provider receipt/);
  await reconcile('completed');
  const report = await reviewCostReport(directory);
  assert.equal(report.status, 'measured');
  assert.equal(report.totals.unknownUsage, 0);
  assert.deepEqual(report.unmeasured, []);
  const nextId = await next();
  await settleReviewCall(directory, nextId, {usage});
  assert.equal((await reviewCostReport(directory)).totals.calls, 2);
});
test('uncertain execution requires a bound receipt, preserves the original record and rejects receipt tampering',async t=>{
 const {directory}=await fixture(t);const id=await reserveReviewCall(directory,{key,stage:'regional'});await settleReviewCall(directory,id,{outcome:'uncertain'});await assert.rejects(reserveReviewCall(directory,{key,stage:'regional',retryReason:'Retry'}),/uncertain/);
 const receipt={callId:id,execution:'not-started',usage:{input_tokens:0,cached_input_tokens:0,output_tokens:0},providerReceipt:'Synthetic test receipt; not actual provider execution evidence'};await writeFile(join(directory,'receipt.json'),JSON.stringify(receipt));
 await reconcileReviewCall(directory,id,{reason:'Synthetic reconciliation',evidencePath:'receipt.json'});const record=await readReviewCosts(directory);assert.equal(record.calls[0].outcome,'uncertain');assert.equal(record.calls[0].reconciliation.execution,'not-started');
 await assert.rejects(reserveReviewCall(directory,{key,stage:'regional'}),/retry reason/);await reserveReviewCall(directory,{key,stage:'regional',retryReason:'Provider receipt confirms this attempt never started'});
 await writeFile(join(directory,'receipt.json'),'{}');await assert.rejects(readReviewCosts(directory),/receipt changed/);
});
test('ledger tampering cannot release reservations or erase costs',async t=>{
 const {directory}=await fixture(t);await reserveReviewCall(directory,{key,stage:'regional'});const run=await loadRun(directory),path=join(directory,run.manifest.reviewCosts.path);await writeFile(path,'{}');await assert.rejects(readReviewCosts(directory),/ledger changed/);
});

test('removing an earlier cost snapshot cannot erase the reservation history',async t=>{
 const {directory}=await fixture(t);const id=await reserveReviewCall(directory,{key,stage:'regional'});await settleReviewCall(directory,id,{usage:measured});const record=await readReviewCosts(directory);assert.ok(record.previous);await rm(join(directory,record.previous.path));await assert.rejects(readReviewCosts(directory),/ENOENT/);
});

test('a still-live pending call cannot be reconciled as not-started to free spending',async t=>{
 const {directory}=await fixture(t);const id=await reserveReviewCall(directory,{key,stage:'regional'});
 await writeFile(join(directory,'live-receipt.json'),JSON.stringify({callId:id,execution:'not-started',usage:{input_tokens:0,cached_input_tokens:0,output_tokens:0},providerReceipt:'Synthetic receipt must not override a live local owner'}));
 await assert.rejects(reconcileReviewCall(directory,id,{reason:'Attempted premature reconciliation',evidencePath:'live-receipt.json'}),/still active/);
 await assert.rejects(reserveReviewCall(directory,{key:'2'.repeat(64),stage:'cross'}),/pending/);
});

test('identical completed requests cannot silently start another paid review without recovery or reason',async t=>{
 const {directory}=await fixture(t);const id=await reserveReviewCall(directory,{key,stage:'regional'});await settleReviewCall(directory,id,{usage:measured});
 await assert.rejects(reserveReviewCall(directory,{key,stage:'regional'}),/identical model request already completed/);
 await assert.rejects(reserveReviewCall(directory,{key,stage:'regional',deduplicate:true}),/reusable result is missing/);
});

test('policy edits cannot consume settlement headroom while a model is pending',async t=>{
 const {directory}=await fixture(t);const id=await reserveReviewCall(directory,{key,stage:'synthetic-pending'});const before=await readFile(join(directory,'run.json'));
 await assert.rejects(configureReviewCosts(directory,{maxCalls:10},'Cannot revise during pending execution'),/pending/);assert.deepEqual(await readFile(join(directory,'run.json')),before);await settleReviewCall(directory,id,{usage:measured});
});

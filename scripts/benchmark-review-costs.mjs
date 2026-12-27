// Controlled recovery comparison. The fixture is generated locally. No product
// screenshots, configuration values or source content are sent to the reviewer.
import {execFileSync} from 'node:child_process';
import {mkdir, mkdtemp, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {performance} from 'node:perf_hooks';
import {chromium} from 'playwright-core';
import spec from '../examples/happyclaw-site/experience.json' with {type:'json'};
import {createRun} from '../packages/harness-core/store.js';
import {verificationHash as hash, readVerificationFile} from '../packages/harness-core/verification.js';
import {reviewBatchKey} from '../packages/harness-core/review-batch-key.js';
import {readReviewBatch,saveReviewBatch} from '../packages/harness-core/review-batch-cache.js';
import {runVisionTransportProbe} from '../packages/harness-core/vision-probe.js';
import {configureReviewCosts, readReviewCosts, reserveReviewCall, settleReviewCall, reviewUsageCollector, summarizeCostsByStage, reviewCostReport, detectBase64ImageInText} from '../packages/harness-core/review-costs.js';
import {runLocal} from '../packages/harness-core/jobs.js';

const [mode, model, ...extra] = process.argv.slice(2);
const live = mode === '--live-codex';
if (extra.length || (live ? !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(model||'') : mode!=='--offline' || model)) {
  throw Error('Use --offline or explicitly opt in with --live-codex MODEL. Live mode makes up to nine ChatGPT-authenticated Codex calls.');
}
if (live) {
  // Force ChatGPT login with native Codex, never API keys or a custom provider.
  for (const key of Object.keys(process.env)) if (/^(?:OPENAI_|CODEX_API_KEY|WORKBENCH_CODEX|HAPPYHANDS_API_)/i.test(key)) delete process.env[key];
  const auth = await runLocal('codex',['login','status'],{timeoutMs:10000});
  if (!/Logged in using ChatGPT/.test(auth)) throw Error('This benchmark requires a ChatGPT login.');
}
const identity = live ? {adapter:'codex-exec',model,effort:'low',version:execFileSync('codex',['--version'],{encoding:'utf8',windowsHide:true}).trim()} : {adapter:'offline-fixture',model:'none'};
const outputRoot = await mkdtemp(join(tmpdir(),'happyhands-review-costs-'));
const {directory} = await createRun({spec:structuredClone(spec),url:'http://localhost',outputRoot,id:'comparison'});
console.error('Evidence:',directory);
await configureReviewCosts(directory,{maxCalls:9},'One attachment probe and at most eight measured batch calls for the isolated comparison.');
const width=384, height=256;
const frames=[];
const browser = await chromium.launch({channel:'chrome',headless:true});
try {
  const page = await browser.newPage({viewport:{width,height}});
  for(const phase of ['before','after','checks']) await mkdir(join(directory,phase));
  for(let index=0;index<36;index++) {
    const number=String(index+1).padStart(2,'0');
    const phases=index%9<2 ? ['before','after','checks'] : ['before','after'];
    for(const phase of phases) {
      const action = phase==='before'?'Continue':phase==='after'?'Confirm date':'Saved';
      const ref=phase+'/date-'+number+'.png';
      const code=hash(ref).slice(0,5).toUpperCase();
      await page.setContent(`<!doctype html><html lang="en"><style>
        body{font:16px Arial;margin:22px;color:#20242d;background:#f7f8fa}
        header{display:flex;justify-content:space-between;color:#474b56;font:600 18px monospace}
        h2{font-size:24px;margin:26px 0 12px}p{margin:0 0 26px}
        button{font:600 16px Arial;color:white;background:#265540;border:0;padding:12px 20px;border-radius:5px}
        </style><header><span>BOOKING ${number}</span><span>${code}</span></header>
        <h2>Choose a pickup time</h2><p>May ${(index%28)+1}, 2027 at ${index%10+8}:00</p>
        <button>${action}</button></html>`);
      const bytes=await page.screenshot({path:join(directory,ref)});
      frames.push({ref,code,action,sha256:hash(bytes),state:number});
    }
  }
} finally {await browser.close();}
if(frames.length!==80||new Set(frames.map(f=>f.sha256)).size!==80) throw Error('Incomplete or duplicate benchmark frames.');
await writeFile(join(directory,'frames.json'),JSON.stringify(frames,null,2));
const sourceHash=hash(frames);
const launch=async (command,args,options)=>{
  if(!live) throw Error('Offline mode cannot start a model.');
  if(command!=='codex') throw Error('Unexpected CLI override.');
  return runLocal('codex',['exec','--ignore-user-config','--no-subagents','--no-read-memories','--web-search','disabled','--effort','low','-m',model,...args.slice(1)],options);
};
const probe=live ? await runVisionTransportProbe(directory,{cwd:directory,generate:launch,modelIdentity:identity},frames[0].ref,frames[0].sha256) : null;
console.error(live?'Probe recorded.':'Offline mode. All model responses simulated.');
const prompt='Inspect these 20 original PNG screenshots in order. For each read the top right alphanumeric code and the bottom button label. Output only one JSON object containing "rows" as 20 arrays [code,label] in order. When uncertain use "?". No markdown, tools, image bytes, or commentary. Do not access files or start other agents.';
const batches=Array.from({length:4},(_,i)=>frames.slice(i*20,i*20+20));
const runs={};
async function measure(stage,indices,recover) {
  const started=performance.now(), used=[], reused=[], inspected=[];
  for(const i of indices) {
    const originals=batches[i], session=await mkdtemp(join(directory,stage+'-'));
    const key=reviewBatchKey({prompt,identity,originals:originals.map(({ref,sha256})=>({ref,sha256}))},session);
    for(const frame of originals){
      const bytes=await readVerificationFile(directory,frame.ref,2*1024*1024);
      if(hash(bytes)!==frame.sha256)throw Error('Source original changed.');
    }
    const cached=recover ? await readReviewBatch(directory,key) : null;
    let raw=cached?.rawResult;
    if(cached)reused.push(cached.callId);
    else {
      const args=['exec','-C',session,'--skip-git-repo-check','--ephemeral','-s','read-only','-c','project_doc_max_bytes=0','--json','-o',join(session,'result.json')];
      for(const frame of originals)args.push('-i',join(directory,frame.ref));
      const callId=await reserveReviewCall(directory,{key,stage:stage+':batch-'+(i+1),imageCount:originals.length,modelIdentity:identity,
        retryReason:stage==='restart'?'Controlled full restart after the shared interruption':stage==='resume'?'Independent recovery arm, excluding full-restart outputs':undefined});
      const collector=reviewUsageCollector();
      let failure=null,events='';
      try{
        if(live){
          await launch('codex',[...args,'--','-'],{cwd:session,input:prompt,timeoutMs:180000,onOutput:(chunk,stream)=>{
            if(stream!=='stderr')collector.push(chunk);
            events=(events+chunk).slice(-1024*1024);
          }});
          raw=(await readVerificationFile(session,'result.json',32768)).toString('utf8');
          if(collector.hasBase64TextLeak()||detectBase64ImageInText(raw))throw Error('Unexpected image bytes in text.');
        }else{
          raw=JSON.stringify({rows:originals.map(({code,action})=>[code,action])});
          await writeFile(join(session,'result.json'),raw);
        }
      }catch(e){failure=e;throw e;}
      finally{
        await settleReviewCall(directory,callId,{usage:collector.finish(),outcome:failure?'failed':'completed',error:failure?.message.slice(0,1000)||null});
        await writeFile(join(session,'events.jsonl'),events);
      }
      used.push(callId);
      if(stage==='initial')await saveReviewBatch(directory,key,raw,callId);
    }
    const {rows}=JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/g,''));
    if(!Array.isArray(rows)||rows.length!==20)throw Error('Incomplete review sample.');
    inspected.push(...originals.map(({ref,code,action},n)=>({ref,codeMatch:rows[n]?.[0]===code,actionMatch:rows[n]?.[1]===action})));
    console.error(stage,'batch',i+1,cached?'recovered':'completed');
  }
  const {calls}=await readReviewCosts(directory);
  const measured=summarizeCostsByStage({calls:calls.filter(c=>used.includes(c.id))})[stage];
  runs[stage]={...measured,wallMs:Math.round(performance.now()-started),callIds:used,reusedCallIds:reused,
    frames:inspected.length,exactCodes:inspected.filter(x=>x.codeMatch).length,exactLabels:inspected.filter(x=>x.actionMatch).length};
  await writeFile(join(directory,stage+'-results.json'),JSON.stringify(inspected,null,2));
}
// Stop at the same completed third batch. The restarted path deliberately
// bypasses the stored results, while recovery validates and reuses them.
await measure('initial',[0,1,2],false);
await measure('restart',[0,1,2,3],false);
await measure('resume',[0,1,2,3],true);
const report={version:'review-recovery-comparison@1',mode:live?'live-codex':'offline-simulation',platform:process.platform,identity,
  task:'Independent browser fixture. Read frame codes and action labels. No product quality judgment.',
  states:36,matchedOriginals:72,checkImages:8,sourceHash,probe,runs,
  accounting:await reviewCostReport(directory),externalCalls:0,billedAmount:null,humanJudgment:null,
  limitations:['Both retry paths share the same initial three batches. A controlled interruption is not a provider failure.',
    'Results cover this fixed fixture only. Reading labels does not establish design quality or original incident savings.',
    'Provider charges are unknown. Token totals exclude missing receipts. The offline mode does not invoke a model.']};
await writeFile(join(directory,'comparison.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));

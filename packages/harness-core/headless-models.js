import {reviewRuntimeIdentity} from './review-runtime-identity.js';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {loadRun} from './store.js';
import {diagnoseProduct} from './diagnose-product.js';
import {runAiVisualReview} from './ai-review.js';
import {runLocal} from './jobs.js';
import {adaptModelLauncher,defaultModelAgent} from './model-adapters.js';
import {withIsolatedModelSession} from './isolated-session.js';

export async function headlessModel({directory,phase,model,language='zh',generate=runLocal,agent=defaultModelAgent(),inspectCodex,maxModelCalls,resumeReview=false,costPolicy,retryReason,preflightOnly=false,probeVision=false,prescreenUnchanged=false}){
 if(!['diagnosis','review'].includes(phase)||!['zh','en'].includes(language)||model!==undefined&&!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(model))throw Error('Invalid headless model options.');
 if(maxModelCalls!==undefined&&(!Number.isSafeInteger(maxModelCalls)||maxModelCalls<0))throw Error('Invalid model call budget.');
 if(phase!=='review'&&(resumeReview||prescreenUnchanged))throw Error('Review recovery and pixel prescreening apply to the review phase only.');
 if(preflightOnly&&probeVision)throw Error('--preflight-only and --probe-vision are mutually exclusive. A vision probe consumes one model call.');
 const run=await loadRun(directory),archiveDir=join(run.directory,'model-attempts',phase+'-'+randomUUID());
 const launch=adaptModelLauncher(generate,agent,{inspectCodex});
 const modelArgs=args=>model?[...args.slice(0,args.indexOf('--')<0?args.length:args.indexOf('--')),'-m',model,...(args.includes('--')?args.slice(args.indexOf('--')):[])]:args;
 const invoke=(command,args,options)=>launch(command,modelArgs(args),{...options,timeoutMs:20*60*1000});
 invoke.prepare=async(command,args)=>{
  const call=await launch.prepare(command,modelArgs(args));
  return Object.assign(options=>call({...options,timeoutMs:20*60*1000}),{model:call.model});
 };
 if(generate===runLocal)invoke.runtimeIdentity=resolved=>reviewRuntimeIdentity(resolved,directory,agent);
 invoke.visualCapability=(_model,cwd)=>launch.visualCapability(model,cwd);
 const modelIdentity={adapter:agent==='codex'?'codex-exec':agent,model:model||'CLI-default-unresolved'};
 const resumeIdentity=resumeReview?await reviewRuntimeIdentity(model,directory,agent):null;
 return withIsolatedModelSession(archiveDir, cwd => {
  if(phase==='review'){
   return runAiVisualReview(directory,{cwd,generate:invoke,signal:new AbortController().signal,language,maxModelCalls,resumeIdentity,modelIdentity,costPolicy,retryReason,preflightOnly,probeVision,prescreenUnchanged});
  }
  return diagnoseProduct(directory,{strategy:'recorded',cwd,generate:invoke,language,modelFailure:'throw',costPolicy,maxModelCalls,preflightOnly,probeVision,trackCosts:true,modelIdentity,retryReason});
 });
}

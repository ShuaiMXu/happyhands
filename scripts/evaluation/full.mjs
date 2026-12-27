// Run the exact same fixture through the production CLI and model adapters.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {save,json,serve,evaluate,digest} from './experiment.mjs';
import {headlessModel} from '../../packages/harness-core/headless-models.js';
import {runLocal} from '../../packages/harness-core/jobs.js';
import {runVerificationChecks} from '../../packages/harness-core/run-verification.js';
import {experienceContext,saveExperienceRecord} from '../../packages/harness-core/experience-orchestration.js';
import {buildQuickstartInputs} from '../../packages/harness-core/quickstart.js';

const version='task-design-review@2';
function audit(id,input,refs){
  const repair=id==='date';
  const observation='Isolated Chrome baseline: '+JSON.stringify(input.checks);
  return {version,surface:'app-screen',
    task:{originalRequest:input.task,user:'Fixture operator',scenario:repair?'Set an October reminder':'Run preview',
      outcome:input.task,constraints:input.criteria,operatorProposals:[],assumptions:[],scope:'index.html',outOfScope:'Any other source or page',
      goal:{version:'design-goal@1',kind:repair?'repair':'review',requestQuote:input.task,criteria:input.criteria,
        ...(repair?{preserve:['Keyboard date selection and storage key'],allowedChanges:['Date validation and feedback in index.html']}:{})}},
    journey:[{step:'Open the page',userQuestion:input.task,action:repair?'Type 196-10-17 and press Save':'Tab to the command and scroll right',
      observation,screenshotRefs:refs,unknowns:['Static captures alone cannot establish the persisted date or keyboard behavior.']}],
    issues:repair?[{id:'reminder',kind:'user-request',problem:input.task,impact:'An unrelated date is persisted',rootCause:'Submit reads a previous value',priority:'high',screenshotRefs:refs}]:[],
    methods:[{path:'review-product/SKILL.md',quote:'Use this when a developer has a working app',
      application:repair?'Trace persistence after a bad year and verify a corrected value, including keyboard entry.':'Test local scrolling and document overflow separately before proposing a style change.'}]};
}
function decision(input){
  return {version,findingId:'AUTOMATIC_REPAIR',problemIds:['reminder'],readingOrder:['Date','Day choice','Save','Feedback'],
    grouping:'Keep the field and feedback in their existing form.',primaryAction:'Save a valid date',
    content:{show:['Current input error and recovery'],merge:[],defer:[],reason:'Make the failed save visible without losing the typed value.'},
    layout:'Keep existing widths and the live region.',components:[{source:'index.html',consumers:['Reminder form'],states:['invalid','corrected','keyboard'],decision:'Reuse the text field, status and day button.'}],
    alternatives:[{kind:'preserve',description:'Retain the existing submission behavior.',benefit:'Zero changes',cost:'Invalid text submits the previous date.'}],
    chosen:'Validate the current input at submit time.',whyBetterForTask:'Prevents persistence of a stale date and permits correction.',tradeoffs:'Error feedback can occupy another line.',
    verification:input.criteria.map(criterion=>({criterion,method:'Chrome keyboard replay and localStorage check',expectedEvidence:'Recorded input, output and storage assertions'})),
    methods:[{path:'experience-remediation/SKILL.md',quote:'The task, adopted project rules and approved Foundation take precedence over generic examples.',
      application:'Retain the current controls. Only alter submit behavior and the existing feedback region.'}]};
}
export async function start({dir,repo,plan,id,input,root,preflightOnly=false}){
  let server=await serve(repo);
  const close=()=>server.close();
  const cli=async(...args)=>(await promisify(execFile)(process.execPath,[join(root,'scripts/harness.mjs'),...args],{
    cwd:root,windowsHide:true,maxBuffer:16*1024*1024,timeout:120000})).stdout.trim();
  try {
    const inputs=dir;
    const {spec,config,capturePlan}=buildQuickstartInputs({repo,url:server.url,task:input.task,request:id==='date'?input.task:null});
    const state=(id,actions)=>({id,start:{url:server.url},actions});
    const submit={type:'click-selector',selector:'button[type=submit]'};
    const enter=value=>({type:'fill-selector',selector:'#date',value});
    const bad=[enter('196-10-17'),submit];
    capturePlan.states.push(...(id==='date' ? [
      state('invalid',bad),
      state('corrected',[...bad,enter('2028-02-29'),submit]),
      state('keyboard',[{type:'press-key',selector:'#day',key:'Enter'},submit])
    ] : [state('local-scroll',[{type:'press-key',selector:'pre',key:'ArrowRight'}])]));
    await save(join(dir,'experience.json'),spec);
    await save(join(dir,'capture-plan.json'),capturePlan);
    await save(join(dir,'project.json'),config);
    const run=(await cli('start','--config',join(dir,'project.json'),'--out',join(dir,'runs'))).split(/\r?\n/).pop();
    await cli('capture','--run',run,'--phase','before','--plan',join(dir,'capture-plan.json'),'--repo',repo,'--bind-evidence','true');
    await save(join(dir,'location.json'),{run,inputs});
    const invoke=(command,...args)=>cli(command,'--run',run,...args);
    const inspect=await experienceContext(run,'app-screen',{step:'inspect'});
    await saveExperienceRecord(run,'audit',audit(id,input,inspect.originals.map(item=>item.path)));
    const model=reviewer(run,plan,input);
    const preflight=await model('diagnosis',true);
    await save(join(dir,'diagnosis-plan.json'),preflight);
    if(preflightOnly){close();return {run,stop:'preflight'};}
    const diagnosis=await model('diagnosis');
    await save(join(dir,'diagnosis.json'),diagnosis);
    if(id==='scroll'||diagnosis.modelDiagnosis?.status!=='complete'){
      await invoke('report','--out',join(dir,'report.html'));
      close();
      return {run,stop:diagnosis.modelDiagnosis?.status!=='complete'?'needs-evidence':diagnosis.findings.length?'candidate-requires-review':'no-change-report'};
    }
    await invoke('repair-scope','--finding','REQUEST');
    await saveExperienceRecord(run,'decision',decision(input));
    await invoke('plan','--finding','AUTOMATIC_REPAIR');
    await invoke('execute','--repo',repo,'--agent','self');
    const worktree=join(run,'worktree');
    const brief=await readFile(join(run,'execution-prompt.txt'),'utf8');
    return {run,brief,worktree,close,async finish(report){
      await invoke('execute-finish');
      close();server=await serve(worktree);
      for(const item of capturePlan.states)item.start.url=server.url;
      await save(join(dir,'candidate-plan.json'),capturePlan);
      await invoke('capture','--phase','after','--repo',worktree,'--bind-evidence','true','--plan',join(dir,'candidate-plan.json'));
      await runVerificationChecks({directory:run,repo:worktree,url:server.url,checks:[{
        id:'date-replay',command:'node',args:[fileURLToPath(import.meta.url),'verify','{out}'],stage:'normal-interaction',
        stateIds:['page','invalid','corrected','keyboard'],method:'Replay invalid entry, correction, and keyboard day selection on the isolated candidate.',
        limitations:['Synthetic reminder and browser storage only'],screenshots:['invalid.png','final.png']}]});
      await invoke('evaluate');
      await invoke('compare','--state','page','--configuration','phone');
      await save(join(dir,'review-plan.json'),await model('review',true));
      const review=await model('review',false,plan.budget.independentReview);
      await save(join(dir,'independent.json'),review);
      await invoke('report','--out',join(dir,'report.html'));
      if(!report.passed)return 'checks-failed';
      return review.verdict==='pass'?'pending-human':'review-'+(review.verdict||'unverified');
    }};
  } catch(error) {close();throw error;}
}
if(process.argv[1]===fileURLToPath(import.meta.url)&&process.argv[2]==='verify'){
  const out=process.argv[3], checks=await evaluate(process.cwd(),'date',out);
  await save(join(out,'result.json'),{status:Object.values(checks).every(Boolean)?'pass':'fail',checks});
}

export function reviewer(run,plan,input){
    const generate=async(command,args,opts)=>{
      if(command!=='codex'||process.env.OPENAI_API_KEY||process.env.CODEX_API_KEY)throw Error('Only the signed-in Codex CLI is supported.');
      // Expose only the methods selected by the Harness, never arbitrary project files.
      const name=args.some(arg=>arg.endsWith('review-result.json'))?'review-context.json':'context.json';
      const context=await json(join(opts.cwd,name));
      const docs={[name]:context,baselineBrowserChecks:input.checks};
      for(const group of context.readingPlan?.groups||[])for(const item of [...(group.mustRead||[]),...(group.readOnce||[])]){
        if(!/^(experience-methods|design-guidance)\/[\w./-]+\.md$/.test(item.path)||item.path.includes('..'))throw Error('Unexpected method location');
        const body=await readFile(join(opts.cwd,item.path),'utf8');
        if(digest(body)!==item.sha256)throw Error('Staged method changed');
        docs[item.path]=body;
      }
      const prompt=opts.input+'\nRead the staged input below directly. This CLI session has no file tools. Only claim checks supported by the attached originals and these records.\n'+JSON.stringify(docs);
      await writeFile(join(opts.cwd,'attached-prompt.txt'),prompt);
      return runLocal(command,[args[0],'--ignore-user-config','--effort',plan.effort,'--web-search','disabled','--no-subagents',...args.slice(1)],{...opts,input:prompt,timeoutMs:plan.budget.timeoutMs});
    };
    return (phase,preview=false,limit=1)=>headlessModel({directory:run,phase,agent:'codex',language:'en',model:plan.model,
      maxModelCalls:preview?0:limit,generate,preflightOnly:preview});
}

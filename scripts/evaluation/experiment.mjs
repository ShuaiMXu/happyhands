import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {cases,inspect} from './cases.mjs';

const exec=promisify(execFile);
export const digest=text=>createHash('sha256').update(text).digest('hex');
export const json=async path=>JSON.parse(await readFile(path,'utf8'));
export const save=(path,data)=>writeFile(path,JSON.stringify(data,null,2)+'\n',{flag:'wx'});
const html='index.html', root=fileURLToPath(new URL('../../',import.meta.url));
const options={windowsHide:true,maxBuffer:16*1024*1024,timeout:240000};
const schema={type:'object',additionalProperties:false,required:['diagnosis','edits'],properties:{
  diagnosis:{type:'string'},edits:{type:'array',items:{type:'object',additionalProperties:false,required:['from','to'],properties:{from:{type:'string'},to:{type:'string'}}}}
}};
export const arms=['direct','light','full'];
export const schedule=()=>[0,1,2].flatMap(round=>Object.keys(cases).flatMap(id=>arms.map((_,i)=>({round:round+1,id,arm:arms[(round+i)%3]}))));
const git=(cwd,...args)=>exec('git',args,{cwd,...options}).then(r=>r.stdout.trim());
const common='You are testing an isolated offline HTML fixture. Do not use tools, external resources or network. Return a diagnosis and a minimal list of exact unique string replacements in index.html. Return [] for no change. No new dependencies or files.';
export function patch(source,edits) {
  for(const {from,to} of edits) {
    if(!from || source.split(from).length!==2) throw Error('Non-unique or missing edit anchor');
    const offset=source.indexOf(from);
    source=source.slice(0,offset)+to+source.slice(offset+from.length);
  }
  return source;
}
export async function serve(dir) {
  const server=createServer(async(req,res)=>{
    if(req.url!=='/' && req.url!=='/index.html'){res.writeHead(404);res.end();return;}
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
      'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'; base-uri 'none'"});
    try{res.end(await readFile(join(dir,html)));}catch{res.destroy();}
  });
  await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok);});
  return {url:'http://127.0.0.1:'+server.address().port+'/',close:()=>server.close()};
}
export async function evaluate(dir,id,out){
  const server=await serve(dir);
  let browser;
  try {
    browser=await chromium.launch({channel:'chrome'});
    const page=await browser.newPage({viewport:{width:390,height:844},locale:'en-US',reducedMotion:'reduce'});
    await page.route('**/*',route=>route.request().url()===server.url?route.continue():route.abort());
    page.setDefaultTimeout(3000);
    await page.goto(server.url);
    await page.screenshot({path:join(out,'original.png')});
    if(id==='date'){
      await page.locator('#date').fill('196-10-17');
      await page.getByRole('button',{name:'Save',exact:true}).click();
      await page.screenshot({path:join(out,'invalid.png')});
      await page.evaluate(()=>localStorage.clear());
      await page.reload();
    }
    const checks=await inspect(page,id);
    await page.screenshot({path:join(out,'final.png')});
    await save(join(out,'checks.json'),checks);
    return checks;
  } finally {await browser?.close();server.close();}
}
async function repository(dir,source){
  await mkdir(dir);
  await git(dir,'init','-q');
  await git(dir,'config','core.autocrlf','false');
  await writeFile(join(dir,html),source);
  await git(dir,'add',html);
  const env={...process.env,GIT_AUTHOR_DATE:'2026-01-01T00:00:00Z',GIT_COMMITTER_DATE:'2026-01-01T00:00:00Z'};
  await exec('git',['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','Fixed test input'],{cwd:dir,env,...options});
  return git(dir,'rev-parse','HEAD');
}
export async function prepare(output,model){
  if(!/^[a-z0-9._-]+$/i.test(model||''))throw Error('Specify the available subscription model ID');
  await mkdir(output);
  const inputs={};
  for(const [id,{source,task,criteria}] of Object.entries(cases)){
    const dir=join(output,id);
    await mkdir(dir);
    const commit=await repository(join(dir,'source'),source);
    const checks=await evaluate(join(dir,'source'),id,dir);
    const images={};
    for(const file of (await readdir(dir)).filter(f=>f.endsWith('.png')))images[file]=digest(await readFile(join(dir,file)));
    inputs[id]={commit,sha256:digest(source),task,criteria,checks,images};
  }
  const plan={version:1,model,effort:'low',fixtures:'independent synthetic',created:new Date().toISOString(),
    executor:'codex exec (ChatGPT subscription only)',cli:(await exec('codex',['--version'],options)).stdout.trim(),
    permissions:'read-only, no web, no subagents, edit requests restricted to exact replacements in index.html',
    budget:{implementation:1,diagnosis:1,independentReview:2,timeoutMs:options.timeout},inputs,
    rules:['record missed critical defects, unnecessary or unauthorized changes and unsupported claims first','then rework, elapsed time and measured usage','ties favor the lighter path','never score missing results as successes'],
    schema,common,sequence:schedule(),checksHash:digest(await readFile(new URL('./cases.mjs',import.meta.url)))};
  await save(join(output,'plan.json'),plan);
  return digest(JSON.stringify(plan));
}
export async function subscription(){
  const r=await exec('codex',['login','status'],options);
  if(!/logged in using chatgpt/i.test(r.stdout+r.stderr))throw Error('ChatGPT subscription login required');
  if(Object.keys(process.env).some(k=>/^(OPENAI_API_KEY|CODEX_API_KEY|HAPPYHANDS_API_.+)$/i.test(k)))throw Error('API configuration present, no calls made');
}
async function propose({dir,output,id,plan,extra}) {
  const prompt=[plan.common,plan.inputs[id].task,'Acceptance: '+plan.inputs[id].criteria.join('. '),cases[id].source,extra].filter(Boolean).join('\n');
  await writeFile(join(dir,'prompt.txt'),prompt);
  await save(join(dir,'response.schema.json'),plan.schema);
  const args=['exec','--ephemeral','--ignore-user-config','--no-subagents','--web-search','disabled','--skip-git-repo-check','--json','--sandbox','read-only','--effort',plan.effort,'--model',plan.model,'--output-schema','response.schema.json','-o','response.json'];
  for(const image of Object.keys(plan.inputs[id].images))args.push('-i',join(output,id,image));
  args.push('-');
  const begin=Date.now();
  const result=await new Promise(resolve=>{
    const child=execFile('codex',args,{...options,cwd:dir},(error,stdout,stderr)=>resolve({error,stdout,stderr}));
    child.stdin.on('error',()=>{});child.stdin.end(prompt);
  });
  await writeFile(join(dir,'events.jsonl'),result.stdout);
  await writeFile(join(dir,'stderr.txt'),result.stderr);
  const events=result.stdout.trim().split('\n').flatMap(line=>{try{return [JSON.parse(line)];}catch{return [];}});
  const usages=events.filter(e=>e.type==='turn.completed').map(e=>e.usage);
  await save(join(dir,'implementation.json'),{ms:Date.now()-begin,exit:result.error?.code??(result.error?'error':0),usage:usages.length===1?usages[0]:null,providerCost:null,modelConfirmed:false});
  if(result.error)throw Error('Model execution failed. See local events and stderr. '+(result.error.code||'timeout'));
  if(events.some(e=>['command_execution','mcp_tool_call','web_search','file_change'].includes(e.item?.type)))throw Error('Unexpected model tool use');
  return json(join(dir,'response.json'));
}
export async function trial(output,n){
  const plan=await json(join(output,'plan.json'));
  const row=plan.sequence[n-1];
  if(!row||!Number.isSafeInteger(n))throw Error('Invalid trial');
  const {id,arm}=row, input=plan.inputs[id],source=cases[id].source;
  if(plan.checksHash!==digest(await readFile(new URL('./cases.mjs',import.meta.url)))||input.sha256!==digest(source)||plan.common!==common)throw Error('Fixture changed');
  for(const [image,hash] of Object.entries(input.images))if(hash!==digest(await readFile(join(output,id,image))))throw Error('Baseline changed');
  await subscription();
  const dir=join(output,'trial-'+String(n).padStart(2,'0'));
  await mkdir(dir);
  const begin=Date.now();
  const report={...row,planHash:digest(JSON.stringify(plan)),started:new Date().toISOString(),human:null,blindId:randomUUID(),status:'failed'};
  let pipeline;
  try {
    const repo=join(dir,'source');
    if(await repository(repo,source)!==input.commit)throw Error('Checkout drift');
    let extra='',target=repo;
    if(arm==='light')extra='Browser evidence for supplied input: '+JSON.stringify(input.checks)+'\nVerify the failure against source and preserve passing behaviors.';
    if(arm==='full'){
      const {start}=await import('./full.mjs');
      pipeline=await start({dir,repo,plan,id,input,root});
      report.run=pipeline.run;
      if(pipeline.stop){report.status=pipeline.stop;return report;}
      extra=pipeline.brief;
      target=pipeline.worktree;
    }
    const response=await propose({dir,output,id,plan,extra});
    const updated=patch(source,response.edits);
    if(await readFile(join(target,html),'utf8')!==source)throw Error('Input drift');
    if(updated!==source)await writeFile(join(target,html),updated);
    report.changed=updated!==source;
    report.diff=await git(target,'diff','--',html);
    report.scope=await git(target,'status','--porcelain','-uall');
    if(report.scope && report.scope!=='M index.html')throw Error('Out-of-scope change');
    report.checks=await evaluate(target,id,dir);
    report.passed=Object.values(report.checks).every(Boolean)&&!(id==='scroll'&&report.changed);
    report.status=report.passed?'checks-passed':'checks-failed';
    if(pipeline)report.status=await pipeline.finish(report);
    return report;
  } catch(error) {
    report.error=error.message.slice(-1600);
    report.status=report.checks?'incomplete-after-checks':'failed';
    return report;
  } finally {
    pipeline?.close?.();
    await save(join(dir,'result.json'),{...report,ms:Date.now()-begin});
  }
}

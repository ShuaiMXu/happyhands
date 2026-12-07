// Protocol fixtures exercise the real shared action controller, not design acceptance.
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createServer} from 'vite';
import {chromium} from 'playwright-core';
import {createWorkbench} from '../packages/workbench/service.js';
import {createRun,saveCapture,saveDiagnosis,saveFindingAssessment,saveOnboarding,loadRun} from '../packages/harness-core/store.js';
import {readFindingAssessments} from '../packages/harness-core/finding-assessments.js';

const repo=resolve('.'),root=await mkdtemp(join(tmpdir(),'candidate-assessment-browser-'));
let server,browser,service,advanceCalls=0,executeCalls=0;const errors=[];
try{
 await mkdir(join(root,'.harness/runs'),{recursive:true});
 const spec=JSON.parse(await readFile(join(repo,'examples/happyclaw-site/experience.json')));spec.findings=[];spec.evidence=[];
 const run=await createRun({spec,url:'http://127.0.0.1:4321',outputRoot:join(root,'.harness/runs'),id:'assessment-browser'});
 await mkdir(join(run.directory,'before'));await writeFile(join(run.directory,'before/desktop.png'),Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1sAAAAASUVORK5CYII=','base64'));
 await saveCapture(run.directory,'before',{viewports:{desktop:{screenshot:'before/desktop.png',width:1,height:1,status:200,dom:{controls:[],actions:[],horizontalOverflow:false}}}});
 await saveDiagnosis(run.directory,{schemaVersion:'0.1',evaluatorVersion:'fixture@1',experienceScore:{status:'insufficient-evidence'},findings:['FIRST','SECOND','THIRD'].map(id=>({id,title:id,evidenceRefs:['E'],impact:3,confidence:4,effort:1,priority:12,verificationStatus:'authored-candidate',sources:[{type:'experience-spec',id}],proposal:'Synthetic scoped change'})),evidence:[{id:'E',source:'source-code',type:'authored-observation',observation:'Synthetic observation, not an explicit user request.'}]});
 await writeFile(join(root,'experience.json'),JSON.stringify(spec));const configPath=join(root,'project.json');await writeFile(configPath,JSON.stringify({version:'0.1',spec:'experience.json',repo:root,url:'http://127.0.0.1:4321',mode:'review',start:{command:'node',args:[]}}));
 service=createWorkbench(root,{inspectRepository:async()=>({root,commit:'a'.repeat(40),dirty:false}),previewReachable:async()=>false,execute:async()=>{executeCalls++;throw Error('Fixture reached isolated execution');}});
 await service.bind(run.manifest.id,configPath);await saveOnboarding(run.directory,{repository:{root,commit:'a'.repeat(40),dirty:false}});
 const initial=await loadRun(run.directory);
 server=await createServer({root:repo,configFile:false,cacheDir:join(root,'vite-cache'),resolve:{dedupe:['react','react-dom']},optimizeDeps:{noDiscovery:true,include:['react','react/jsx-runtime','react/jsx-dev-runtime','react-dom','react-dom/client','@radix-ui/react-select','@radix-ui/react-dialog','ajv/dist/2020.js']},server:{host:'127.0.0.1',port:0,fs:{allow:[repo,root]}},plugins:[{name:'candidate-assessment-fixture',configureServer(s){
  s.middlewares.use('/assessment-fixture',(_req,res)=>{
   res.setHeader('Content-Type','text/html');res.end(`<!doctype html><link rel="stylesheet" href="/apps/designer/workbench-base.css"><link rel="stylesheet" href="/apps/designer/workbench-system.css"><link rel="stylesheet" href="/apps/designer/site-theme.css"><body class="workspace-page"><main id="action"></main><script type="module">import{mountReviewAction}from'/apps/designer/review-action.js';import{setLanguage}from'/apps/designer/i18n.js';setLanguage(new URL(location.href).searchParams.get('lang'));window.controller=mountReviewAction(document.querySelector('#action'),${JSON.stringify({...initial,diagnosis:{findings:[{id:'FIRST',verificationStatus:'authored-candidate'}]}})},{onChanged:()=>{}});await window.controller.refresh();</script>`);
  });
  s.middlewares.use('/api/workbench/',async(req,res)=>{
   res.setHeader('Content-Type','application/json');
   try{
    const path=req.url.replace(/^\//,'');
    if(path.startsWith('state?'))return res.end(JSON.stringify(await service.state(run.manifest.id)));
    if(path==='advance'){
     advanceCalls++;let body='';for await(const b of req)body+=b;
     return res.end(JSON.stringify(await service.advance(JSON.parse(body))));
    }
    if(path.startsWith('job?'))return res.end(JSON.stringify(await service.jobs.get(new URLSearchParams(path.split('?')[1]).get('id'))));
    throw Error('Unexpected fixture request: '+req.url);
   }catch(error){res.statusCode=400;res.end(JSON.stringify({error:error.message}));}
  });
 }}]});
 await server.listen();browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'chrome',headless:true});
 const page=await browser.newPage();page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));
 const base='http://127.0.0.1:'+server.httpServer.address().port;
 for(const [width,language,label,dialogLabel]of [[1280,'zh','核实候选问题','本轮继续命令'],[390,'en','Assess candidates','Commands for this review']]){
  await page.setViewportSize({width,height:850});await page.goto(base+'/assessment-fixture?lang='+language);
  const primary=page.locator('[data-review-primary]');await primary.getByText(label,{exact:true}).waitFor();await primary.click();
  assert.equal(await page.locator('#action strong').innerText(),label);
  const dialog=page.getByRole('dialog');await dialog.waitFor();const commands=await dialog.getByRole('textbox',{name:dialogLabel}).inputValue();
  assert.match(commands,/finding-assess/);assert.match(commands,/FIRST/);assert.match(commands,/SECOND/);assert.match(commands,/THIRD/);assert.doesNotMatch(commands,/repair-scope/);
  const box=await dialog.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width);
  await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});
  await page.evaluate(()=>window.controller.open('FIRST'));
  const scoped=page.getByRole('dialog');await scoped.waitFor();
  const selectedCommands=await scoped.getByRole('textbox',{name:dialogLabel}).inputValue();
  assert.match(selectedCommands,/FIRST/);assert.doesNotMatch(selectedCommands,/SECOND|THIRD/);
  await page.keyboard.press('Escape');await scoped.waitFor({state:'detached'});
  assert.equal(advanceCalls,0);assert.equal(executeCalls,0);
 }
 // The page retains its initial manifest; only THIRD remains unassessed after refresh.
 for(const [findingId,verdict]of [['FIRST','not-issue'],['SECOND','defect']])await saveFindingAssessment(run.directory,{findingId,verdict,note:'Synthetic observed behavior with alternatives checked',evidenceRefs:['E']});
 await page.evaluate(()=>window.controller.refresh());
 await page.locator('[data-review-primary]').getByText('Assess candidates',{exact:true}).waitFor();
 await page.locator('[data-review-primary]').click();
 const remaining=page.getByRole('dialog');await remaining.waitFor();
 const remainingCommands=await remaining.getByRole('textbox',{name:'Commands for this review'}).inputValue();
 assert.match(remainingCommands,/THIRD/);assert.doesNotMatch(remainingCommands,/FIRST|SECOND/);
 await page.keyboard.press('Escape');await remaining.waitFor({state:'detached'});
 assert.equal(advanceCalls,0);
 // Repairing the assessed SECOND must not require assessing unrelated THIRD.
 await page.evaluate(()=>window.controller.open('SECOND'));
 await page.waitForFunction(()=>document.querySelector('[role=status]')?.textContent.includes('Fixture reached isolated execution'));
 assert.equal(advanceCalls,1);assert.equal(executeCalls,1);
 const current=await loadRun(run.directory);assert.deepEqual(current.manifest.repair.findingIds,['SECOND']);assert.deepEqual((await readFindingAssessments(current,JSON.parse(await readFile(join(run.directory,'diagnosis.json'))))).map(item=>item.findingId),['FIRST','SECOND']);assert.equal(current.manifest.judgment,null);assert.deepEqual(errors,[]);
 console.log('PASS: desktop/mobile scoped assessment commands, Chinese/English copy, fresh-state individual repair, excluded/unselected candidates retained.');
}catch(error){const page=browser?.contexts()[0]?.pages()[0];console.error(JSON.stringify({errors,body:page?(await page.locator('body').innerText()).slice(-2400):'',advanceCalls,executeCalls}));throw error;}
finally{await browser?.close();await server?.close();await service?.close();await rm(root,{recursive:true,force:true});}

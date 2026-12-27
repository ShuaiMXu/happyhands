// An isolated, synthetic renewal exercise. No production source, accounts, or billing.
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,relative,resolve} from 'node:path';
import {parseArgs,promisify} from 'node:util';
import {chromium} from 'playwright-core';
import {captureBrowserPlan} from '../../packages/harness-core/browser.js';
import {captureWithDesignSystem} from '../../packages/harness-core/design-system.js';
import {designSystemContext} from '../../packages/skill-core/design-system.js';
import {createRun,loadRun,saveDiagnosis,confirmFinding,savePlan,saveEvaluation} from '../../packages/harness-core/store.js';
import {CURRENT_EXPERIENCE_POLICY,saveExperienceRecord,experienceContext} from '../../packages/harness-core/experience-orchestration.js';
import {selectResource} from '../../packages/harness-core/reference-resources.js';
import {evaluateCaptures} from '../../packages/harness-core/evaluate.js';
import {diagnoseRun} from '../../packages/harness-core/diagnosis.js';
import {exportComparison} from '../../packages/harness-core/comparison.js';

const {values} = parseArgs({options:{out:{type:'string'},reference:{type:'string'}}});
if (!values.out) throw Error('Use --out FRESH_DIRECTORY [--reference CACHED_DESIGN_MD].');
const root=resolve(values.out), repo=join(root,'fixture');
const local=path=>relative(root,path).replaceAll('\\','/');
const save=(path,value)=>writeFile(join(root,path),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
const channel=process.env.BROWSER_CHANNEL||'chrome';
const git=async(...args)=>(await promisify(execFile)('git',args,{cwd:repo,windowsHide:true,
  env:{...process.env,GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_CONFIG_NOSYSTEM:'1'}})).stdout.trim();
const external='design-md:designmd-library-comparative-analysis-dashboard';
const expectedHash='6786d787a3770ec19b0741e383528534482700e69f1817c1f7a196cd2242c995';
const pages=['queue.html','compare.html'];
const source='Renewal.js';
const task='找到最近到期的域名，比较同一周期的续费成本，选择下一步。';
const spec={version:'0.1',project:{name:'松针 · 隔离续费样例',goal:task,audience:'管理多个域名的人',task,source:'Controlled synthetic renewal fixture'},
  evidence:[{id:'request',state:'queue',observation:task,origin:'user-request'}],
  findings:[{id:'F1',title:'比较相同周期的续费选项',evidenceIds:['request'],impact:4,confidence:5,effort:2,proposal:task}],
  review:{status:'needs-evidence',before:'等权字段',after:'待复核',judgment:'pending',reason:''}};

const markup=`<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>松针 · 续费清单</title><link rel="stylesheet" href="layout.css">
<header><span><i>✳</i> 松针</span><small>测试空间　/　2026 年 12 月 28 日</small></header>
<main></main><script src="Renewal.js"></script></html>`;
const css=`
*{box-sizing:border-box}body{margin:0;background:#f3f5ef;color:#153b32;font:16px/1.55 "Segoe UI","Microsoft YaHei",system-ui,sans-serif}
main,header{margin:auto;width:min(840px,90vw)}header{display:flex;justify-content:space-between;align-items:center;padding:22px 0;border-bottom:1px solid #c8d2c7}
header span{font-size:20px;font-weight:700}i{font-style:normal;color:#24705a}small,dt,p,aside{color:#456359;font-size:14px}
h1{margin:32px 0 18px;font-size:28px;line-height:1.25}h2{margin:0;font-size:27px;letter-spacing:-.6px}
section{background:white;border:1px solid #dbe2d8;padding:32px;border-radius:14px}
dl{margin:20px 0}dl>div,aside,.date{display:flex;justify-content:space-between;align-items:center;gap:10px}
dl>div{padding:10px 0;border-top:1px solid #e0e6df}dd{margin:0;text-align:right}dt,dd{font-size:15px}
a,button{display:inline-block;background:#15533f;color:white;border-radius:7px;border:none;font:inherit;font-weight:600;text-decoration:none;cursor:pointer;padding:11px 20px;transition:background .2s}
a:hover,button:hover{background:#143a31}a:focus-visible,button:focus-visible{outline:3px solid #ab500e;outline-offset:4px}
section a+a,button+a,aside a,.back{background:transparent;color:#1c5848;text-decoration:underline;text-underline-offset:4px}
section a+a:hover,button+a:hover,aside a:hover,.back:hover{background:#e6eee9}aside{padding:18px 0}
.date small{font-weight:650;color:#8c460c}p{margin:8px 0 20px}
.prices{display:grid;grid-template-columns:1fr 1fr;border-block:1px solid #dce6df;padding:18px 0;max-width:450px}
.prices div{display:grid;grid-template-columns:1fr;gap:4px;border:0;padding:0}
.prices dd{font:600 29px/1.25 "Segoe UI",system-ui,sans-serif;font-variant-numeric:tabular-nums;text-align:left}
.prices dd small{font-weight:400;font-size:13px}strong{color:#145842}output{display:block;font-size:17px}
@media(max-width:580px){header{padding:16px 0}header small{font-size:12px}h1{font-size:24px;margin:24px 0 16px}h2{font-size:23px}
section{padding:18px}.date{align-items:start;flex-direction:column;gap:2px}a,button{padding-inline:12px;font-size:15px}
.prices dd{font-size:24px}aside{flex-wrap:wrap}aside a{padding-left:0}}
@media(prefers-reduced-motion:reduce){a,button{transition:none}}`;

// Both versions share the exact records, sorting, controls and branching logic.
function render(paired) {
  const domains=[
    {name:'reed.example',due:'2027-01-18',year:240,month:18},
    {name:'pine.example',due:'2027-01-03',year:180,month:12}
  ].sort((a,b)=>a.due.localeCompare(b.due));
  const blank=location.search==='?empty';
  const details=location.pathname.endsWith('compare.html');
  const next=domains[0];
  const annual=next.month*12, difference=next.year-annual;
  const heading=details?'比较续费方案':'近期续费';
  const main=document.querySelector('main');
  main.innerHTML=`<h1>${heading}</h1>`;
  if(blank) {
    main.insertAdjacentHTML('beforeend','<section><h2>近期没有到期的域名</h2><p>本次筛选没有匹配项。</p><a href="queue.html">查看全部域名</a></section>');
    return;
  }
  const date=`${next.due} 到期`;
  const amounts=paired?`<div class="date"><h2>${next.name}</h2><small>${date}</small></div>
    <p>松林注册局　·　按 12 个月计算</p>
    <dl class="prices"><div><dt>当前续费</dt><dd>¥${next.year}<small> / 年</small></dd></div>
    <div><dt>备选方案</dt><dd>¥${annual}<small> / 年</small></dd></div></dl>
    <p>备选每月 ¥${next.month} × 12，<strong>一年少付 ¥${difference}</strong>。</p>`:
    `<h2>${next.name}</h2><dl>
    <div><dt>到期时间</dt><dd>${date}</dd></div>
    <div><dt>注册商</dt><dd>松林注册局</dd></div>
    <div><dt>当前续费</dt><dd>¥${next.year} / 年</dd></div>
    <div><dt>备选方案</dt><dd>¥${next.month} × 12 = ¥${annual} / 年</dd></div>
    <div><dt>一年少付</dt><dd>¥${difference}</dd></div></dl>`;
  const action=details?'<button id="choose">标记备选方案</button><a href="queue.html">返回清单</a>':
    '<a id="open" href="compare.html">比较方案 →</a>';
  main.insertAdjacentHTML('beforeend',`<section data-ui="renewal">${amounts}<div id="actions">${action}</div></section>`);
  if(details) {
    document.querySelector('#choose').onclick=()=>{
      document.querySelector('#actions').innerHTML=`<output tabindex="-1">已标记 ${next.name} 的备选方案，未扣款。</output><a href="queue.html" class="back">返回清单</a>`;
      document.querySelector('output').focus();
    };
  } else {
    main.insertAdjacentHTML('beforeend',`<aside><span>下一项　${domains[1].name}　·　${domains[1].due}</span><a href="queue.html?empty">只看今天到期</a></aside>`);
  }
}
const component=paired=>`(${render.toString()})(${paired});\n`;
const anchor='data-ui="renewal"';
const region={selector:'[data-ui="renewal"]',source:{file:source,component:'Renewal',line:component(false).split('\n').findIndex(line=>line.includes(anchor))+1,anchor},instance:{id:'renewal',variants:[]}};
const server=createServer(async(req,res)=>{
  const file=req.url.split('?')[0].slice(1);
  if(![...pages,source,'layout.css'].includes(file))return res.writeHead(404).end();
  const type=file.endsWith('js')?'text/javascript':file.endsWith('css')?'text/css':'text/html';
  res.writeHead(200,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store'});
  try{res.end(await readFile(join(repo,file)));}catch{res.destroy();}
});
function capturePlan(base) {
  const state=(id,file,actions=[],empty=false)=>({id,start:{url:base+file},sourceEntries:[file.split('?')[0]],actions,...(empty?{}:{region})});
  const focus=selector=>[{type:'focus-selector',selector},{type:'assert-state',selector,state:'focused'}];
  return {schemaVersion:'0.1',adapter:'web',
    configurations:[{id:'desktop',viewport:{width:1180,height:820}},{id:'mobile',viewport:{width:390,height:844}}],
    states:[state('queue',pages[0]),state('focus',pages[0],focus('#open')),state('compare',pages[1],focus('#choose')),
      state('chosen',pages[1],[{type:'press-key',selector:'#choose',key:'Enter'},{type:'assert-state',selector:'output',state:'focused'}]),
      state('empty','queue.html?empty',[{type:'assert-state',selector:'.back,section a',state:'visible'}],true)]};
}
async function replay(browser,base,config,preference) {
  const page=await browser.newPage({viewport:config.viewport,reducedMotion:preference});
  try {
    await page.goto(base+pages[0]);
    assert.equal(await page.locator('h2').innerText(),'pine.example');
    const body=await page.locator('section').innerText();
    for(const value of ['2027-01-03','¥180','¥144','¥12','¥36'])assert.ok(body.includes(value),value);
    assert.ok((await page.locator('aside').innerText()).includes('2027-01-18'));
    const metrics=await page.evaluate(()=>{
      const rect=el=>el.getBoundingClientRect();
      const [current,alternative]=[...document.querySelectorAll('dd')].filter(el=>/180|144/.test(el.textContent)).map(rect);
      const buttons=document.querySelector('#open');
      return {sameRow:Math.abs(current.top-alternative.top)<2,buttonBottom:Math.round(rect(buttons).bottom),
        overflow:document.documentElement.scrollWidth>innerWidth,reduced:matchMedia('(prefers-reduced-motion: reduce)').matches,
        duration:getComputedStyle(buttons).transitionDuration};
    });
    assert.equal(metrics.overflow,false);
    assert.equal(metrics.reduced,preference==='reduce');
    if(metrics.reduced)assert.equal(metrics.duration,'0s');
    assert.ok(metrics.buttonBottom<=config.viewport.height);
    await page.keyboard.press('Tab');
    assert.equal(await page.locator('#open:focus').count(),1);
    await page.keyboard.press('Enter');
    await page.waitForURL(base+pages[1]);
    await page.keyboard.press('Tab');
    assert.equal(await page.locator('#choose:focus').count(),1);
    await page.keyboard.press('Enter');
    assert.match(await page.locator('output:focus').innerText(),/pine\.example.*未扣款/);
    await page.getByText('返回清单').click();
    await page.getByText('只看今天到期').click();
    await page.getByText('近期没有到期的域名').waitFor();
    await page.getByText('查看全部域名').click();
    assert.equal(await page.locator('h2').innerText(),'pine.example');
    return {configuration:config.id,preference,metrics,keyboard:'pass',sameTerm:'pass',emptyRecovery:'pass'};
  } finally {await page.close();}
}

async function prepareDecision(directory,reference) {
  const version=CURRENT_EXPERIENCE_POLICY;
  await experienceContext(directory,'app-screen',{step:'method',topic:'hierarchy-content'});
  const method={path:'review-product/SKILL.md',application:'Check whether the cost and deadline can be compared before choosing an action.'};
  // Use an exact, reviewed section from the staged application method.
  method.quote='The decision must explain reading order, grouping, action, content burden, component relationships and a lighter/preserve alternative.';
  const before=name=>['desktop','mobile'].map(id=>'before/'+name+'--'+id+'.png');
  const audit={version,surface:'app-screen',
    task:{originalRequest:task,user:'域名管理员',scenario:'12 月 28 日检查下一笔费用',outcome:task,
      scope:'隔离的续费清单和比较页',outOfScope:'真实账户、下单和线上产品',constraints:['同样的日期、费率、域名和交互流程'],
      assumptions:['示例月价固定 12 个月'],operatorProposals:['尝试并排展示年度总额'],
      goal:{version:'design-goal@1',kind:'improvement',requestQuote:task,
        criteria:['找出最近到期项','核对同周期总额与差额','选择下一步并能从空状态返回'],
        preserve:['注册商、日期、键盘操作和原有配色'],allowedChanges:['两个样例页面共用的续费摘要']}},
    journey:[
      ['queue','先看哪个域名','按日期查找','pine.example 排在前面'],
      ['compare','同周期要付多少','核对年价','两个价格分上下两行显示'],
      ['chosen','选中后发生什么','键盘标记备选','显示标记结果，没有扣款'],
      ['empty','没有到期项怎么办','回到清单','能从空状态重新查看所有域名']
    ].map(([step,userQuestion,action,observation])=>({step,userQuestion,action,observation,screenshotRefs:before(step),unknowns:[]})),
    issues:[{id:'R1',kind:'user-request',topic:'hierarchy-content',problem:task,impact:'相隔较远的价格需要来回核对',rootCause:'当前年价和折算结果分开排列',priority:'high',screenshotRefs:before('queue')}],
    designBasis:{sources:[{source:reference.id,sha256:reference.sha256,section:'## Overview',authority:'reference',problem:'跨期费率比较',adopt:'同周期金额并排对齐',preserve:'现有品牌、注册商、期限和键盘操作',avoid:'排名、统计图和推断用户偏好'}]},
    methods:[method]};
  await saveExperienceRecord(directory,'audit',audit);
  await saveDiagnosis(directory,diagnoseRun({run:await loadRun(directory)}));
  await confirmFinding(directory,'F1','supported','Isolated renewal comparison only. Original product remains paused.');
  await saveExperienceRecord(directory,'decision',{version,findingId:'F1',problemIds:['R1'],repairImpact:'broad',
    readingOrder:['域名和到期日','同周期费用','差额与下一步'],grouping:'两个年价放在同一行，保留原始月价和换算',primaryAction:'比较方案，随后标记备选',
    content:{show:['日期、域名、注册商和费用明细'],merge:['年度总额与单位'],defer:[],reason:'保留决策所需信息'},
    layout:'在现有容器内按两列展示年度费用，手机端让日期自然换行。',
    components:[{source,consumers:pages,states:['queue','focus','compare','chosen'],decision:'两个页面复用 Renewal.js 和原有按钮状态'}],
    alternatives:[{kind:'preserve',description:'保留原始五行信息',benefit:'无需改变读法',cost:'需在相隔的两行之间比较'}],
    chosen:'保留日期和注册商，展示相邻年价',whyBetterForTask:'可以直接对照同周期费用',tradeoffs:'年价更突出，原始月价成为次要信息',
    referenceApplications:[{source:reference.id,application:'借鉴并排比较方式，不套用仪表盘的图表和样式',verification:'核对两端金额对齐及键盘流程'}],
    verification:[{criterion:'年价、选中反馈和返回完整',method:'浏览器键盘操作与同态截图',expectedEvidence:'对照图和动作记录'}],
    methods:[{...method,application:'保留原版作为对照，检查年价对齐是否使原始报价更难找到。'}]});
  await savePlan(directory,'F1');
}

await mkdir(root);
await mkdir(join(root,'runs'));
await mkdir(repo);
await git('init','-q');
for(const page of pages)await writeFile(join(repo,page),markup);
await writeFile(join(repo,'layout.css'),css);
await writeFile(join(repo,source),component(false));
await git('add','.');
await git('-c','user.name=Renewal fixture','-c','user.email=fixture@example.invalid','commit','-qm','Controlled baseline');
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
try {
  const base='http://127.0.0.1:'+server.address().port+'/';
  const plan=capturePlan(base);
  await save('capture-plan.json',plan);
  const {directory}=await createRun({spec,url:base+pages[0],outputRoot:join(root,'runs'),experiencePolicy:CURRENT_EXPERIENCE_POLICY});
  const reference=await selectResource({directory,...(values.reference?{file:values.reference}:{id:external})});
  assert.equal(reference.sha256,expectedHash,'The design reference changed. Review the new edition before running.');
  const checks=[];
  const captured={};
  for(const phase of ['before','after']) {
    if(phase==='after')await writeFile(join(repo,source),component(true));
    const browser=await chromium.launch({channel,headless:true});
    try {
      for(const config of plan.configurations)for(const motion of ['reduce','no-preference']) {
        const replayed=await replay(browser,base,config,motion);
        assert.equal(replayed.metrics.sameRow,phase==='after');
        checks.push({phase,...replayed});
      }
    } finally {await browser.close();}
    captured[phase]=await captureWithDesignSystem({directory,repo,phase,bindVerificationSource:true,verificationUrl:base+pages[0],
      capture:()=>captureBrowserPlan({plan,directory,phase,sourceRoot:repo,channel})});
    for(const entry of captured[phase].states){
      assert.equal(entry.reached,true,entry.error);
      assert.equal(entry.dom.horizontalOverflow,false);
      if(entry.stateId!=='empty')assert.equal(entry.componentInstance.verification,'declared-root-instance-stable-at-screenshot-boundary');
    }
    if(phase==='before')await prepareDecision(directory,reference);
  }
  await saveEvaluation(directory,evaluateCaptures(captured.before,captured.after));
  const run=await loadRun(directory);
  const design=await designSystemContext(run);
  const shared=design.after.components.find(component=>component.source===source);
  assert.deepEqual([...shared.consumers].sort(),[...pages].sort());
  assert.equal(shared.renderedCoverage.capturedInstances,8);
  const pairs=[];
  for(const state of plan.states)for(const config of plan.configurations) {
    const comparison=await exportComparison({directory,state:state.id,configuration:config.id,outputRoot:join(root,'pairs')});
    pairs.push({state:state.id,configuration:config.id,image:local(comparison.image),proof:local(comparison.provenance)});
  }
  const summary={task,kind:'isolated-synthetic',run:local(directory),browser:channel,checks,pairs,
    reference:{id:external,path:local(join(directory,reference.path)),sha256:reference.sha256},
    shared:{source,consumers:shared.consumers,renderedInstances:shared.renderedCoverage.capturedInstances},
    evaluation:run.manifest.evaluation,independentReviews:run.manifest.visualReviews,humanDecision:run.manifest.judgment};
  await save('evidence.json',summary);
  await writeFile(join(root,'candidate.diff'),await git('diff','--',source));
  const labels={queue:'找到最近到期项',focus:'键盘焦点',compare:'核对年价',chosen:'标记方案',empty:'空状态'};
  const html=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>续费任务 · 前后对照</title><style>body{font:16px/1.6 system-ui;color:#18352d;max-width:1280px;margin:auto;padding:20px}h1{font-size:26px}
  img{width:100%;display:block;border:1px solid #ccd8d4;margin:auto}.mobile{max-width:804px}a{color:#125944}h2{font-size:18px;margin-top:38px}
  small{font-size:14px;font-weight:normal}nav{display:flex;gap:18px;flex-wrap:wrap;margin:32px 0}figure{margin:0}</style>
  <h1>续费任务 · 前后对照</h1><p>${task}</p>
  <p>左侧是原版，右侧是候选版。隔离样例使用固定数据，不涉及实际扣款。请比较哪一版更容易找到费用和下一步，也可以保留原版。</p>
  <nav>${Object.entries(labels).map(([id,name])=>`<a href="#${id}">${name}</a>`).join('')}</nav>
  ${pairs.map(row=>`<figure><h2 ${row.configuration==='desktop'?'id="'+row.state+'"':''}>${labels[row.state]} · ${row.configuration==='desktop'?'桌面':'手机'}　<small><a href="${row.proof}">证据记录</a></small></h2>
  <a href="${row.image}"><img class="${row.configuration}" src="${row.image}" alt="${labels[row.state]}，左侧原版，右侧候选版"></a></figure>`).join('')}
  <h2>验证范围</h2><p>两版分别通过桌面及手机视口的键盘操作、同周期金额核对、空状态恢复和减少动态效果检查。浏览器模拟环境不能代表真机或新用户表现。未在此记录独立设计结论或人工验收。</p>
  <p>参考 Comparative Analysis Dashboard 的并排对照思路，保留原有配色、可见字段和操作。两个页面复用 Renewal.js。年价更突出，月价退居次要位置。</p>
  <nav><a href="evidence.json">测试明细</a><a href="candidate.diff">代码改动</a><a href="${summary.reference.path}">选定的 Design.md</a><a href="fixture/queue.html">打开候选版</a></nav></html>`;
  await writeFile(join(root,'index.html'),html);
  console.log(JSON.stringify({dir:directory,checks:checks.length,pairs:pairs.length,shared:summary.shared,humanDecision:summary.humanDecision}));
} finally {await new Promise(resolve=>server.close(resolve));}

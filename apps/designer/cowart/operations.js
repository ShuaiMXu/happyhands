import {createControl} from '../../../packages/ui/controls.js';
import {designIntentOptions} from '../../../packages/skill-core/design-intents.js';
import {editedDesignProfile} from './design-profile.js';
import { createReviewForm } from './review-form.js';
import {judgmentWithdrawalView} from '../judgment-withdrawal-view.js';
import { t, getLanguage } from '../i18n.js';
export async function workbenchApi(path, input) {
  const response = await fetch(`/api/workbench/${path}`, input === undefined ? {cache:'no-store'} : { method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input) });
  const data = await response.json(); if(!response.ok)throw new Error(data.error || `HTTP ${response.status}`); return data;
}
export function reviewLink(id, view='canvas') { return `?case=${encodeURIComponent('run:' + id)}&view=${view}&lang=${getLanguage()}`; }
export function jobBelongsToRun(job, runId) { return !runId || [job.runId, job.resultRunId, job.originRunId, job.result?.runId].includes(runId); }
const terminalJobStatuses=new Set(['succeeded','failed','cancelled','interrupted']);
function validTime(value){const time=Date.parse(value);return Number.isFinite(time)?time:null;}
export function reviewErrorIsHistorical(job,state,runId){
  if(!job?.result?.reviewError||!state||!runId||!terminalJobStatuses.has(job.status))return false;
  const identities=[job.runId,job.resultRunId,job.result?.runId].filter(Boolean);
  if(!identities.length||identities.some(id=>id!==runId))return false;
  if(!['awaiting-judgment','complete'].includes(state.workflow?.stage))return false;
  const review=state.reviews?.find(item=>item.skillId==='visual-qa-evaluator'&&item.verdict==='pass');
  const reviewedAt=validTime(review?.reviewedAt),jobTimes=[job.finishedAt,job.updatedAt].filter(Boolean).map(validTime);
  if(reviewedAt===null||!jobTimes.length||jobTimes.includes(null))return false;
  return reviewedAt>Math.max(...jobTimes);
}
export async function loadOperationsData(api,runId){
  const jobs=await api('jobs');
  if(!runId)return {jobs,state:null};
  try{return {jobs,state:await api('state?run='+encodeURIComponent(runId))};}
  catch{return {jobs,state:null};}
}
export function jobLabel(job) {
  const parts=[t(job.kind),t(job.status),t(job.stage || '')];
  if(job.stage==='model-diagnosis'&&Number.isInteger(job.batchIndex)&&Number.isInteger(job.batchCount))parts.push(`${t('原图批次')} ${job.batchIndex}/${job.batchCount}`);
  return parts.filter(Boolean).join(' / ');
}
export function onboardingRecovery(job) {
  const failed = job.kind === 'onboard' && ['failed','cancelled','interrupted'].includes(job.status);
  return { reconnect: failed, configPath: failed ? job.configPath || '' : '', openReview: !failed || job.reviewAvailable === true };
}
export function openOperations(run, selection = {}) {
  document.getElementById('workbench-operations')?.close();
  const dialog=createControl('dialog');dialog.id='workbench-operations';dialog.className='wb-dialog workbench-operations';
  const heading=createControl('h2');heading.textContent=t('项目与任务');
  const close=createControl('button');close.textContent=t('关闭');close.className='operations-close';close.onclick=()=>dialog.close();
  const status=createControl('p');status.setAttribute('role','status');
  const content=createControl('div'),jobList=createControl('div');jobList.className='operations-jobs';
  const header=createControl('header');header.className='operations-dialog-header';header.append(heading,close);dialog.append(header,status,content,jobList);
  let closed=false,timer,refreshing=false,pendingId=null,setupVersion=0,renderedJobs=null;
  let connectionRunId=run?.manifest.id;
  let connectionReady=Promise.resolve();
  const submittedJobs=new Set();
  function label(title,node){const wrap=createControl('label');wrap.textContent=t(title);node.setAttribute('aria-label',t(title));wrap.append(node);return wrap;}
  function field(title,multiline=false){const input=createControl(multiline?'textarea':'input');content.append(label(title,input));return input;}
  function button(title,fn){const el=createControl('button');el.type='button';el.textContent=t(title);el.onclick=async()=>{el.disabled=true;status.textContent=t('正在执行…');try{await fn();await refresh();}catch(error){status.textContent=t('操作失败')+': '+error.message;}finally{el.disabled=Boolean(pendingId);}};content.append(el);return el;}
  const setup=createControl('details');setup.dataset.projectSetup='true';
  const setupTitle=createControl('summary');setupTitle.textContent=t('连接项目');setup.append(setupTitle);setup.open=!run||selection.connectionOnly;content.append(setup);
  const intro=createControl('p');intro.textContent=t('选择项目，说明想检查的任务。连接后会采集页面并整理问题；修改代码前会先请你确认计划。');setup.append(intro);
  const repo=field('项目仓库目录'),task=field('关键任务');task.placeholder=t('例如：手机用户打开菜单并找到快速开始');
  const designSources=field('设计规范来源（仓库相对路径，每行一项）',true);
  designSources.placeholder='DESIGN.md\nsrc/styles/tokens.css\nsrc/components';
  if(selection.siteHandoff){
    repo.value=selection.siteHandoff.repo;task.value=selection.siteHandoff.task;designSources.value=selection.siteHandoff.designSources.join('\n');
    repo.readOnly=true;task.readOnly=true;designSources.readOnly=true;
    intro.textContent=t('已收到官网携带的项目与设计来源。确认后才会读取源码和开始采集；不会自动批准设计规范或修改代码。');
  }else designSources.value=(run?.manifest.onboarding?.config?.designSourcePaths||[]).join('\n');
  if(selection.resumeJobId){pendingId=selection.resumeJobId;submittedJobs.add(pendingId);setup.open=false;}
  const connection=createControl('p');connection.setAttribute('role','status');content.append(connection);
  const advanced=createControl('details'),advancedTitle=createControl('summary');advancedTitle.textContent=t('高级：预览与项目信息');advanced.append(advancedTitle);content.append(advanced);
  const preview=field('预览地址'),command=field('预览启动程序'),args=field('启动参数 JSON');
  preview.placeholder='http://127.0.0.1:3000';command.placeholder='npm';args.placeholder='["run","dev","--","--port","3000"]';
  const name=field('项目名称'),goal=field('产品目标'),audience=field('目标用户');
  for(const node of [preview,command,args,name,goal,audience])advanced.append(node.parentElement);
  const designSettings=createControl('details'),designTitle=createControl('summary');designTitle.textContent=t('设计方法与审美设置');designSettings.append(designTitle);advanced.append(designSettings);
  const note=createControl('p');note.textContent=t('参考方法用于诊断和自动修复，最终结果由你审阅。');designSettings.append(note);
  function designSelect(title,values){const select=createControl('select');for(const [value,text] of values){const option=createControl('option');option.value=value;option.textContent=t(text);select.append(option);}designSettings.append(label(title,select));return select;}
  const designTaste=designSelect('Taste 使用方式',[['existing','保留现有产品风格'],['app-screen','应用界面与报告'],['public-page','公开网站艺术方向'],['dials-v1','布局、动效与密度参数']]);
  const designIntent=designSelect('本轮设计重点',designIntentOptions);
  const dialFields={},dialGroup=createControl('div');designSettings.append(dialGroup);
  for(const [key,title] of [['DESIGN_VARIANCE','布局变化（1–10）'],['MOTION_INTENSITY','动效强度（1–10）'],['VISUAL_DENSITY','页面密度（1–10）']]){const input=createControl('input');input.type='number';input.min='1';input.max='10';input.placeholder=t('留空保留原技能默认值');dialFields[key]=input;dialGroup.append(label(title,input));}
  const initialDesign=run?.manifest.onboarding?.config?.designGuidance;
  // Explicit legacy profiles remain selectable when editing an existing run.
  if(initialDesign?.taste==='legacy-v2'){const option=createControl('option');option.value='legacy-v2';option.textContent=t('旧版 Taste v2（兼容）');designTaste.append(option);}
  if(initialDesign){designTaste.value=initialDesign.taste;designIntent.value=initialDesign.intent;for(const [key,input] of Object.entries(dialFields))input.value=initialDesign.dials?.[key]??'';}
  designTaste.onchange=()=>{dialGroup.hidden=designTaste.value!=='dials-v1';};designTaste.onchange();
  const designProfile=()=>editedDesignProfile(initialDesign,designTaste.value,designIntent.value,Object.fromEntries(Object.entries(dialFields).filter(([,input])=>input.value!=='').map(([key,input])=>[key,Number(input.value)])));
  const project=selection.project||run?.spec.project;
  if(project){task.value=project.task||'';name.value=project.name||'';goal.value=project.goal||'';audience.value=project.audience||'';}
  let detectedRepository='',manualPreview=false;
  for(const node of [preview,command,args])node.addEventListener('input',()=>{manualPreview=true;});
  async function inspectSetup(){
    const directory=repo.value.trim();if(!directory||directory===detectedRepository)return;
    const version=++setupVersion;connection.textContent=t('正在读取项目配置…');
    try{
      const result=await workbenchApi('inspect-project',{repo:directory});
      if(closed||version!==setupVersion||repo.value.trim()!==directory)return;
      detectedRepository=directory;
      if(!name.value.trim())name.value=result.name;
      if(result.detected){
        if(!manualPreview){preview.value=result.url;command.value=result.start.command;args.value=JSON.stringify(result.start.args);}
        connection.textContent=t`已识别 ${result.framework} 项目，将使用项目的 dev 脚本启动本地预览。`;
        if(!result.dependenciesInstalled)connection.textContent+=' '+t('项目依赖尚未安装，请先安装依赖再开始审阅。');
      }else{advanced.open=true;connection.textContent=t('未能自动识别预览方式，请在高级设置中填写。');}
    }catch(error){if(!closed&&version===setupVersion){advanced.open=true;connection.textContent=t('无法读取项目配置')+': '+error.message;}}
  }
  repo.addEventListener('change',()=>{manualPreview=false;detectedRepository='';inspectSetup();});
  // Await discovery before collecting values; typing a different path cannot reuse old settings.
  async function started(job){
    submittedJobs.add(job.id);
    pendingId=job.id;status.textContent=t('正在采集页面并整理问题，请稍候。');
    for(const input of setup.querySelectorAll('input,textarea,select,button'))input.disabled=true;
    if(selection.onStarted){await selection.onStarted(job);dialog.close();}
  }
  const start=button('连接并开始审阅',async()=>{
    await connectionReady;
    const directory=repo.value.trim();
    await inspectSetup();
    if(repo.value.trim()!==directory)throw new Error(t('项目目录已变化，请重新读取配置后继续。'));
    const result=await workbenchApi('configure',{runId:connectionRunId,...(selection.siteHandoff?{siteHandoff:selection.siteHandoff}:{}),designSourcePaths:designSources.value.split(/\r?\n/).map(path=>path.trim()).filter(Boolean),designGuidance:designProfile(),repo:repo.value,task:task.value,name:name.value,goal:goal.value,audience:audience.value,url:preview.value,...(command.value.trim()?{start:{command:command.value.trim(),args:JSON.parse(args.value||'[]')}}:{})});
    if(connectionRunId){await started(await workbenchApi('onboard',{configPath:result.configPath,originRunId:connectionRunId}));}
    else await started(result);
  });
  start.className='button primary project-start';
  const configSection=createControl('details'),configTitle=createControl('summary');configTitle.textContent=t('已有配置文件');configSection.append(configTitle);content.append(configSection);
  const config=field('项目配置文件');config.placeholder='C:/projects/my-app/project.json';configSection.append(config.parentElement);
  configSection.append(button('使用配置文件开始审阅',async()=>started(await workbenchApi('onboard',{configPath:config.value,...(task.value.trim()?{task:task.value.trim()}:{}),...(run?{originRunId:run.manifest.id}:{})}))));
  if(selection.configPath){config.value=selection.configPath;configSection.open=true;}
  for(const node of [repo.parentElement,task.parentElement,designSources.parentElement,connection,advanced,start,configSection])setup.append(node);
  if(run){
    connectionReady=workbenchApi('state?run='+encodeURIComponent(run.manifest.id)).then(state=>{
      if(closed||repo.value.trim())return;
      if(state.project){repo.value=state.project.repository.root;preview.value=state.project.preview.url||'';manualPreview=true;detectedRepository=repo.value;}
      else connection.textContent=t('尚未关联本地源码');
    }).catch(()=>{connectionRunId=undefined;if(!closed)connection.textContent=t('历史证据没有本地运行记录，连接后会从当前源码开始新的审阅。');});
  }
  if(run&&!selection.connectionOnly){
    const withdrawal=judgmentWithdrawalView(run,input=>workbenchApi('withdraw-judgment',input));if(withdrawal)content.append(withdrawal);
    const hint=createControl('p');hint.textContent=t('范围确认、计划执行和最终决定统一在当前审阅顶部完成。');content.append(hint);
    button('返回当前审阅',()=>{dialog.close();location.href=reviewLink(run.manifest.id,'canvas');});
    button('设计基础与版本治理',()=>{dialog.close();location.href=reviewLink(run.manifest.id)+'#foundation-title';});
    workbenchApi('history?run='+encodeURIComponent(run.manifest.id)).then(items=>{if(closed)return;const history=createControl('details'),title=createControl('summary');title.textContent=t('项目历史');history.append(title);for(const item of items){const link=createControl('a');link.href=reviewLink(item.id,'canvas');link.textContent=item.createdAt.slice(0,10)+' / '+item.id+' / '+(item.judgmentWithdrawal?t('本轮决定已撤回'):item.judgment?t(item.judgment.decision):t('尚未审阅'));const row=createControl('p');row.append(link);history.append(row);}content.append(history);}).catch(()=>{});
    const manual=createControl('details'),manualTitle=createControl('summary');manualTitle.textContent=t('高级：人工复核与补充记录');manual.append(manualTitle);content.append(manual);
    const selectedAttachments=new Set();
    const reviewForm=createReviewForm(run,selectedAttachments);content.append(reviewForm.element);
    const submitReview=button('提交独立复核',()=>workbenchApi('action',{runId:run.manifest.id,action:'attest',review:reviewForm.read()}));submitReview.className='button primary';
    const importSection=createControl('details'),importTitle=createControl('summary');importTitle.textContent=t('高级：导入复核 JSON');importSection.append(importTitle);content.append(importSection);
    const review=field('独立视觉复核 JSON',true);review.placeholder=t('粘贴独立复核者提供的完整记录');importSection.append(review.parentElement);
    const attachments=createControl('fieldset'),legend=createControl('legend'),attachmentList=createControl('div');attachments.className='review-attachments';attachmentList.className='review-attachment-list';legend.textContent=t('引用画布批注');attachments.append(legend,attachmentList);content.append(attachments);
    workbenchApi('state?run='+encodeURIComponent(run.manifest.id)).then(state=>{
      for(const item of state.reviewAttachments || []) {
        const checkbox=createControl('input');checkbox.type='checkbox';checkbox.onchange=()=>checkbox.checked?selectedAttachments.add(item.id):selectedAttachments.delete(item.id);
        const row=createControl('div'),choice=createControl('label'),notes=createControl('span'),link=createControl('a');row.className='review-attachment-row';notes.textContent=item.notes;choice.append(checkbox,notes);link.textContent=t('查看批注图');link.href=`/runs/${encodeURIComponent(run.manifest.id)}/${item.path}`;link.target='_blank';link.rel='noopener';row.append(choice,link);attachmentList.append(row);
      }
      if(!state.reviewAttachments?.length){const empty=createControl('p');empty.textContent=t('在画布中保存批注后，可在这里引用。');attachmentList.append(empty);}
    }).catch(error=>{status.textContent=error.message;});
    button('导入视觉复核',()=>{const record=JSON.parse(review.value);record.attachmentRefs=[...new Set([...(record.attachmentRefs||[]),...selectedAttachments])];return workbenchApi('action',{runId:run.manifest.id,action:'attest',review:record});});
    importSection.append(content.lastElementChild);
    for(let node=manual.nextElementSibling;node;){const next=node.nextElementSibling;manual.append(node);node=next;}
    const memorySection=createControl('details'),memoryTitle=createControl('summary');memoryTitle.textContent=t('项目经验候选');memorySection.append(memoryTitle);content.append(memorySection);
    const principle=field('建议保留的原则',true),context=field('适用范围',true),exceptions=field('不适用的情况（可选，每行一项）',true),memoryReason=field('经验记录理由',true);
    memorySection.append(principle.parentElement,context.parentElement,exceptions.parentElement,memoryReason.parentElement);
    const memoryList=createControl('div');memorySection.append(memoryList);
    async function refreshMemory(){
      try{
        const items=await workbenchApi('memory?run='+encodeURIComponent(run.manifest.id));memoryList.replaceChildren();
        for(const item of items){
          const row=createControl('article'),body=createControl('p');
          body.textContent=item.principle+' / '+t(item.status)+' / '+item.source.runId;row.append(body);
          const scope=createControl('p');scope.textContent=t('适用范围')+'：'+item.context;row.append(scope);
          for(const exception of item.exceptions||[]){const note=createControl('p');note.textContent=t('不适用的情况')+'：'+exception;row.append(note);}
          if(item.retirement){const note=createControl('p');note.textContent=item.retirement.reason;row.append(note);}
          if(item.sourceWithdrawal){const note=createControl('p');note.textContent=t('来源决定已撤回')+'：'+item.sourceWithdrawal.reason;row.append(note);}
          if(item.runException){const note=createControl('p');note.textContent=t(item.runException.decision==='exclude'?'仅本轮不适用':'本轮已恢复使用')+'：'+item.runException.reason;row.append(note);}
          const choices=item.status==='candidate'?['approve','reject','retire']:item.status==='approved'?['retire']:[];
          if(item.status==='approved'&&!run.manifest.executionContext&&!run.manifest.execution&&!run.manifest.captures.after&&!run.manifest.judgment)choices.push('exception');
          for(const verdict of choices){
            const control=createControl('button');
            control.textContent=t(verdict==='exception'?(item.runException?.decision==='exclude'?'恢复本轮使用':'仅本轮不适用'):verdict==='approve'?'批准原则':verdict==='reject'?'拒绝原则':item.status==='candidate'?'撤回候选':'停用原则');
            control.onclick=async()=>{control.disabled=true;try{await workbenchApi('memory',{runId:run.manifest.id,id:item.id,principleHash:item.contentHash,action:verdict==='exception'?'exception':verdict==='retire'?'retire':'decide',decision:verdict==='exception'?(item.runException?.decision==='exclude'?'apply':'exclude'):verdict,reason:memoryReason.value});if(verdict==='exception')status.textContent=t('本轮例外已记录，请重新生成计划。');await refreshMemory();}catch(error){status.textContent=t(error.message);}finally{control.disabled=false;}};
            row.append(control);
          }
          memoryList.append(row);
        }
      }catch(error){memoryList.textContent=error.message;}
    }
    memorySection.append(button('提出经验候选',async()=>{await workbenchApi('memory',{runId:run.manifest.id,action:'propose',principle:principle.value,context:context.value,exceptions:exceptions.value.split(/\r?\n/).map(value=>value.trim()).filter(Boolean),reason:memoryReason.value});await refreshMemory();}));
    if(run.manifest.judgment&&!run.manifest.judgmentWithdrawal){
      memorySection.append(button('从本轮判断提炼候选',async()=>{await workbenchApi('memory',{runId:run.manifest.id,action:'distill'});status.textContent=t('已从本轮人工判断生成待审经验候选，请核对后再决定是否批准。');await refreshMemory();}));
    }
    memorySection.addEventListener('toggle',()=>{if(memorySection.open)refreshMemory();});

    const budgetSection=createControl('details'),budgetTitle=createControl('summary');budgetTitle.textContent=t('模型预算与用量');budgetSection.append(budgetTitle);content.append(budgetSection);
    const budgetSummary=createControl('p');budgetSummary.style.fontVariantNumeric='tabular-nums';budgetSection.append(budgetSummary);
    const maxCallsInput=field('最大调用次数'),maxInputTokensInput=field('最大输入 Token'),maxOutputTokensInput=field('最大输出 Token'),budgetReasonInput=field('预算调整说明',true);
    for(const numField of [maxCallsInput,maxInputTokensInput,maxOutputTokensInput]){numField.type='number';numField.min='0';numField.placeholder=t('留空表示不设上限');}
    budgetSection.append(maxCallsInput.parentElement,maxInputTokensInput.parentElement,maxOutputTokensInput.parentElement,budgetReasonInput.parentElement);
    async function refreshBudget(){
      try{
        const report=await workbenchApi('review-costs?run='+encodeURIComponent(run.manifest.id));
        const tot=report.totals||{calls:0,inputTokens:0,cachedInputTokens:0,uncachedInputTokens:0,outputTokens:0};
        const stageParts=Object.entries(report.byStage||{}).map(([stage,row])=>`${stage}: ${row.calls} ${t('次')} (${row.inputTokens} in / ${row.outputTokens} out)`);
        budgetSummary.textContent=`${t('累计调用')} ${tot.calls} ${t('次')} / ${t('输入')} ${tot.inputTokens} (${t('未缓存')} ${tot.uncachedInputTokens}) / ${t('输出')} ${tot.outputTokens}`+(stageParts.length?` — ${stageParts.join(', ')}`:'');
        if(report.policy){
          maxCallsInput.value=report.policy.maxCalls??'';
          maxInputTokensInput.value=report.policy.maxInputTokens??'';
          maxOutputTokensInput.value=report.policy.maxOutputTokens??'';
        }
      }catch(error){budgetSummary.textContent=error.message;}
    }
    budgetSection.append(button('保存预算上限',async()=>{
      const policy={};
      if(maxCallsInput.value.trim()!=='')policy.maxCalls=Number(maxCallsInput.value);
      if(maxInputTokensInput.value.trim()!=='')policy.maxInputTokens=Number(maxInputTokensInput.value);
      if(maxOutputTokensInput.value.trim()!=='')policy.maxOutputTokens=Number(maxOutputTokensInput.value);
      await workbenchApi('review-budget',{runId:run.manifest.id,policy,reason:budgetReasonInput.value.trim()||t('工作台手动设置预算上限')});
      status.textContent=t('预算上限已更新。');
      await refreshBudget();
    }));
    budgetSection.addEventListener('toggle',()=>{if(budgetSection.open)refreshBudget();});
  }
  async function refresh(){
    if(closed||refreshing)return;refreshing=true;
    try{
      const {jobs:all,state}=await loadOperationsData(workbenchApi,run?.manifest.id);if(closed)return;
      if(pendingId){const pending=all.find(job=>job.id===pendingId);if(pending&&!['queued','running','cancelling'].includes(pending.status)){
        const id=pending.result?.runId||pending.resultRunId||pending.runId;
        pendingId=null;for(const input of setup.querySelectorAll('input,textarea,select,button'))input.disabled=false;
        if(pending.status==='succeeded'&&id){dialog.close();location.href=reviewLink(id,'canvas');return;}
        status.textContent=t('操作失败')+': '+(pending.error||t(pending.status));
      }}
      const visibleJobs=all.filter(item=>run?jobBelongsToRun(item,run.manifest.id)||submittedJobs.has(item.id):submittedJobs.has(item.id)).slice(0,15);
      const signature=JSON.stringify(visibleJobs.map(job=>({job,historical:reviewErrorIsHistorical(job,state,run?.manifest.id)})));
      if(signature===renderedJobs)return;
      const expanded=new Set([...jobList.querySelectorAll('article[data-job-id] details[open]')].map(details=>details.closest('article').dataset.jobId+'/'+details.querySelector('summary')?.textContent));
      jobList.replaceChildren();
      for(const job of visibleJobs){
        const row=createControl('article'),name=createControl('p');row.dataset.jobId=job.id;name.textContent=jobLabel(job);row.append(name);
        if(job.result?.reviewError){
          if(reviewErrorIsHistorical(job,state,run?.manifest.id)){const details=createControl('details'),summary=createControl('summary'),body=createControl('p');summary.textContent=t('历史复核详情');body.textContent=job.result.reviewError;details.append(summary,body);row.append(details);}
          else{const warning=createControl('p');warning.textContent=t('AI 复核未完成，可重试')+': '+job.result.reviewError;row.append(warning);}
        }
        if(job.error){const details=createControl('details'),summary=createControl('summary'),body=createControl('p');summary.textContent=t('失败详情');body.textContent=job.error;details.append(summary,body);row.append(details);}
        if(['queued','running'].includes(job.status)){const cancel=createControl('button');cancel.textContent=t('取消任务');cancel.onclick=()=>workbenchApi('cancel',{id:job.id}).then(refresh).catch(error=>{status.textContent=error.message;});row.append(cancel);}
        const id=job.result?.runId||job.resultRunId||job.runId,recovery=onboardingRecovery(job);
        if(recovery.reconnect){const retry=createControl('button');retry.textContent=t('修复连接后重新审阅');retry.onclick=()=>{dialog.close();openOperations(null,{configPath:recovery.configPath});};row.append(retry);}
        if(id&&!['queued','running'].includes(job.status)&&recovery.openReview){const link=createControl('a');link.textContent=t('打开审阅报告');link.href=reviewLink(id,'canvas');row.append(link);}
        for(const artifact of job.result?.artifacts||[]){const link=createControl('a');link.href=artifact.url;link.textContent=artifact.name;link.target='_blank';link.rel='noopener';row.append(link,createControl('br'));}
        for(const details of row.querySelectorAll('details'))details.open=expanded.has(job.id+'/'+details.querySelector('summary')?.textContent);
        jobList.append(row);
      }
      renderedJobs=signature;
    }catch(error){if(!closed)status.textContent=error.message;}finally{refreshing=false;}
  }
  dialog.addEventListener('close',()=>{closed=true;++setupVersion;clearInterval(timer);dialog.remove();});
  document.body.append(dialog);dialog.showModal();refresh();timer=setInterval(refresh,2000);
}

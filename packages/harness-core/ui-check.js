// The local UI path has no dependency on the full review ledger or an agent.
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join,resolve} from 'node:path';
import {chromium} from 'playwright-core';
import {uiReport} from './ui-report.js';
import {componentContext} from './ui-component.js';
import {measureHorizontalLayout,pageWidthCheck} from './ui-width.js';

export const uiHelp = `HappyHands UI
happyhands ui --url URL [--task TEXT] [--target CSS] [--before DIRECTORY] [--out DIRECTORY]
happyhands ui --url URL --trigger CSS [--dialog CSS] [--image CSS] [--close CSS]
happyhands ui --url URL --component dialog [--project DIRECTORY]
happyhands install --destination DIRECTORY

Use a local HTTP preview and Chrome or --browser msedge. No model calls.
--target inspects a component without clicking. --trigger opens a safe local dialog twice.
--component dialog reads local shadcn configuration and component candidates.
--component @shadcn/dialog also allows an official lookup via a trusted project's installed SDK if needed.
Use the same options with --before to compare after an authorized edit.`;

const views = {desktop:[1280,800],phone:[390,844]};
const hash = data => createHash('sha256').update(data).digest('hex');
const local = url => ['http:','https:'].includes(url.protocol) && ['localhost','127.0.0.1','[::1]'].includes(url.hostname) && !url.username && !url.password;
const options = ['url','task','target','trigger','dialog','image','close','browser','before','out','component','project'];

function scopeOf(o) {
  for (const name of Object.keys(o)) if (!options.includes(name) || !o[name].trim()) throw Error('Invalid option --'+name);
  if (!o.url || !local(new URL(o.url))) throw Error('Supply --url for a local HTTP preview on localhost or a loopback address.');
  if (o.browser && !['chrome','msedge'].includes(o.browser)) throw Error('Choose chrome or msedge.');
  if (!o.trigger && (o.dialog || o.image || o.close)) throw Error('A dialog check needs an explicit --trigger.');
  if (o.project && !o.component) throw Error('Use --project with --component.');
  return {url:new URL(o.url).href, task:o.task || '检查页面布局和组件状态', target:o.target || o.trigger || '',
    trigger:o.trigger,dialog:o.dialog,image:o.image,close:o.close,browser:o.browser || 'chrome',
    ...(o.component ? {component:o.component,projectHash:hash(resolve(o.project||'.'))} : {})};
}

// Runs in the page. Local scrollers are allowed. Appearance remains a human decision.
function measure(element) {
  const root = document.documentElement, box = element.getBoundingClientRect(), style = getComputedStyle(element);
  const describe = node => node.id ? '#'+node.id : node.tagName.toLowerCase()+(node.classList[0] ? '.'+node.classList[0] : '');
  const candidates = [...element.querySelectorAll('button,a[href],input,select,textarea,[role=button],img,h1,h2,h3,h4,h5,h6,[role=heading],p,label,pre,code,strong')];
  if(element!==document.body)candidates.unshift(element);
  const collapsed=[];
  const visible = candidates.slice(0,500).filter(node=>{
    const b=node.getBoundingClientRect();
    if (b.height<=0 || b.top>=innerHeight || b.bottom<=0 || b.left>=innerWidth || b.right<0 ||
        node.closest('[hidden],[inert],[aria-hidden="true"]') || !node.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})) return false;
    // A grid track can collapse to zero while its text still paints over a neighbour.
    if (b.width===0 && node.textContent.trim() && getComputedStyle(node).overflowX==='visible') {
      const range=document.createRange();
      range.selectNodeContents(node);
      if ([...range.getClientRects()].some(r=>r.width>1 && r.height>1 && r.left<innerWidth && r.right>0 &&
          r.top<innerHeight && r.bottom>0)) collapsed.push(describe(node));
    }
    return b.width>0 && b.right>0;
  });
  const checks = [];
  if (collapsed.length || visible.some(node=>node.matches('h1,h2,h3,h4,h5,h6,[role=heading],strong,label,p') && node.innerText?.trim())) {
    checks.push({id:'collapsed-text',label:'文字排版',status:collapsed.length?'needs-evidence':'pass',
      detail:collapsed.length ? collapsed.slice(0,3).join('、')+' 的布局宽度为 0 px，文字仍占用空间。请核对是否与相邻内容重叠。'
        : '当前画面内抽查的文字未发现布局宽度为 0 px 的情况。'});
  }
  if (!element.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) ||
      (element===document.body && !element.innerText.trim() && !visible.length)) {
    checks.push({id:'content',label:'可见内容',status:'needs-evidence',detail:'未确认有效内容，需检查加载状态或组件可见性。'});
  }
  const cut = visible.filter(node=>node.textContent.trim() &&
    ((node.scrollWidth>node.clientWidth+1 && ['hidden','clip'].includes(getComputedStyle(node).overflowX)) ||
     (node.scrollHeight>node.clientHeight+1 && ['hidden','clip'].includes(getComputedStyle(node).overflowY))));
  if (cut.length) checks.push({id:'clip',label:'文字可能被截断',status:'needs-evidence',
    detail:cut.slice(0,3).map(describe).join('、')+' 的内容超过可见区域。请确认省略是否符合预期。'});
  const styles = {尺寸:Math.round(box.width)+' × '+Math.round(box.height),字号:style.fontSize,行高:style.lineHeight,
    内边距:style.padding,圆角:style.borderRadius,文字色:style.color,背景:style.backgroundColor};
  if (element!==document.body) {
    let outside=box.left < -1 || box.right > root.clientWidth+1;
    let contained=false;
    for(let parent=element.parentElement;outside && parent && parent!==root;parent=parent.parentElement){
      const overflow=getComputedStyle(parent).overflowX;
      if(overflow==='visible')continue;
      const bounds=parent.getBoundingClientRect();
      contained=['auto','scroll'].includes(overflow) && parent.scrollWidth>parent.clientWidth+1 &&
        bounds.left>=-1 && bounds.right<=root.clientWidth+1;
      break;
    }
    const clipped = (outside&&!contained) || (['hidden','clip'].includes(style.overflowX) && element.scrollWidth > element.clientWidth+1);
    checks.push({id:'bounds',label:'组件边界',status:clipped?'needs-evidence':'pass',
      detail:clipped?'存在横向裁切或越界，需确认能否访问完整内容。':contained?'组件内容可在局部区域横向滚动。':'组件在视口内，尺寸 '+styles.尺寸+' px。'});
    if (element.matches('button,a[href],input,select,textarea,[role=button]')) {
      const small=box.width<24 || box.height<24;
      checks.push({id:'hit',label:'操作区域',status:small?'needs-evidence':'pass',
        detail:small?'操作区域较小，请复核相邻控件间距与实际触控范围。':'操作区域 '+styles.尺寸+' px。'});
    }
  }
  return {styles,checks};
}

async function inspect(browser,scope,name,dir) {
  const [width,height] = views[name];
  const page = await browser.newPage({viewport:{width,height},serviceWorkers:'block',acceptDownloads:false});
  page.setDefaultTimeout(4000);
  let locked = false, blocked = false;
  const row = {name,width,height,checks:[],shots:{}};
  const shot = async id => {
    const bytes = await page.screenshot({animations:'disabled',timeout:10000});
    await writeFile(join(dir,name+'-'+id+'.png'),bytes,{flag:'wx'});
    row.shots[id]=hash(bytes);
  };
  try {
    await page.context().route('**/*',route=>{
      const r=route.request();
      if (!['GET','HEAD'].includes(r.method()) || (r.isNavigationRequest() && (locked || !local(new URL(r.url()))))) {
        blocked=true;
        return route.abort();
      }
      return route.continue();
    });
    const response = await page.goto(scope.url,{waitUntil:'load',timeout:15000});
    if (!response?.ok() || !local(new URL(page.url()))) throw Error('未能打开目标地址。HTTP '+(response?.status() || 'unknown'));
    locked=true;
    const el=page.locator('css='+(scope.target||'body'));
    await el.first().waitFor({state:'visible'});
    if (await el.count()!==1) throw Error('选择器对应多个元素，请指定唯一的组件。');
    await page.evaluate(()=>document.fonts.ready);
    if (scope.target) {
      await el.scrollIntoViewIfNeeded();
      // Wait for deep links and gallery transitions before recording the return position.
      const stable = await el.evaluate(node=>new Promise(resolve=>{
        let last, since=performance.now(), start=since;
        function tick(time) {
          const b=node.getBoundingClientRect();
          const sample=[scrollX,scrollY,b.x,b.y,b.width,b.height].map(Math.round).join('/');
          if (sample!==last) {last=sample;since=time;}
          if (time-since>=200) return resolve(true);
          if (time-start>3500) return resolve(false);
          requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
      }));
      if (!stable) throw Error('组件仍在移动，无法确认原始位置。');
    }
    row.url=page.url();
    Object.assign(row,await el.evaluate(measure));
    row.checks.unshift(pageWidthCheck(await page.evaluate(measureHorizontalLayout)));
    await shot('page');
    if (scope.trigger) {
      const {inspectDialog}=await import('./ui-dialog.js');
      row.checks.push(...await inspectDialog(page,{...scope,shot,onStyles:parts=>{row.openStyles=parts;}}));
    }
  } catch (error) {
    const detail=error.name==='TimeoutError' && !row.shots.page && scope.target
      ? '未能看到目标组件 '+scope.target+'。请核对选择器、加载结果和当前页面状态。'
      : error.message.split('\n')[0].slice(0,250);
    row.checks.push({id:'capture',label:'任务状态',status:'needs-evidence',detail});
    if (!row.shots.page) await shot('page').catch(()=>{});
  } finally {await page.close();}
  if (blocked) row.checks.push({id:'blocked',label:'请求限制',status:'needs-evidence',detail:'已阻止导航或非只读请求，需确认是否影响页面。'});
  return row;
}

async function images(record,dir) {
  for(const row of record.views) {
    if (!Object.hasOwn(views,row.name)) throw Error('Invalid viewport.');
    row.images={};
    for(const [id,expected] of Object.entries(row.shots)) {
      if (!['page','open','return'].includes(id)) throw Error('Invalid screenshot name.');
      const path=row.name+'-'+id+'.png', bytes=await readFile(join(dir,path));
      if(hash(bytes)!==expected) throw Error('Screenshot changed: '+path);
      row.images[id]={path,bytes:bytes.length,hash:expected,src:'data:image/png;base64,'+bytes.toString('base64')};
    }
  }
  return record;
}

export async function uiCommand(o) {
  const scope=scopeOf(o);
  let before;
  if (o.before) {
    const old=JSON.parse(await readFile(join(resolve(o.before),'ui.json'),'utf8'));
    if(old.version!==1 || JSON.stringify(old.scope)!==JSON.stringify(scope) ||
        !Array.isArray(old.views) || old.views.length!==2 ||
        old.views.some((row,i)=>row.name!==Object.keys(views)[i] || row.width!==views[row.name][0] || row.height!==views[row.name][1])) {
      throw Error('Repeat the same URL, task, browser and selectors for a matched comparison.');
    }
    before=await images(old,resolve(o.before));
  }
  const component=scope.component ? await componentContext(o.project||'.',scope.component) : undefined;
  const root=resolve(o.out || process.env.HAPPYHANDS_RUNS_DIR || join(homedir(),'.happyhands','ui'));
  await mkdir(root,{recursive:true});
  const directory=await mkdtemp(join(root,'ui-'));
  const browser=await chromium.launch({channel:scope.browser});
  const record={version:1,scope,browserVersion:browser.version(),component,views:[]};
  try {
    for (const name of Object.keys(views)) record.views.push(await inspect(browser,scope,name,directory));
  } finally { await browser.close(); }
  const issues=record.views.flatMap((row,i)=>{
    if (before && (row.url!==before.views[i].url || before.browserVersion!==record.browserVersion ||
        !before.views[i].images.page || before.views[i].checks.some(c=>c.id==='capture'))) {
      row.checks.push({id:'context',label:'对照条件',status:'needs-evidence',detail:'最终页面或浏览器版本不同，无法确认两次结果可比。'});
    }
    return row.checks.filter(c=>c.status!=='pass').map(c=>({viewport:row.name,...c}));
  });
  record.result=issues.some(c=>c.status==='fail')?'defect':issues.length?'needs-evidence':'checks-passed';
  await writeFile(join(directory,'ui.json'),JSON.stringify(record,null,2)+'\n');
  const report=join(directory,'report.html');
  await writeFile(report,uiReport(await images(record,directory),before));
  console.log(JSON.stringify({directory,report,result:record.result,issues,component,modelCalls:0},null,2));
}

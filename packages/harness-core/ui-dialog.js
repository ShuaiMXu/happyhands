const unknown = 'needs-evidence', wait = {timeout: 1600};
const visible = (scope, css) => scope.locator('css=' + css).filter({visible:true});
const safe = async button => await button.count() === 1 && button.evaluate(el =>
  el instanceof HTMLButtonElement && !el.matches(':disabled,[aria-disabled=true]') &&
  (!el.form || el.type === 'button') && !el.closest('a[href]') && !el.querySelector('a[href],input,button'), null, wait);
const frame = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

async function origin(button) {
  const img = button.querySelector('img'), target = img || button;
  let box = target.getBoundingClientRect(), stable = 0;
  for (let i=0; i<32 && stable<3; i++) {
    await new Promise(requestAnimationFrame);
    const next = target.getBoundingClientRect();
    stable = ['left','top','width','height'].every(k=>Math.abs(next[k]-box[k])<.05) ? stable+1 : 0;
    box = next;
  }
  const offsets = [];
  for (let n=target.parentElement; n && n!==document.documentElement; n=n.parentElement) {
    if (n.scrollLeft || n.scrollTop) offsets.push([n.scrollLeft,n.scrollTop]);
  }
  const visible = el => el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});
  return {url:location.href, x:scrollX, y:scrollY, offsets:JSON.stringify(offsets), stable:stable>=3,
    left:box.left, top:box.top, width:box.width, height:box.height,
    overflow:Math.max(0,-box.left,-box.top,box.right-innerWidth,box.bottom-innerHeight),
    src:img?.currentSrc, visible:button.isConnected && visible(button) && visible(target) &&
      box.width>0 && box.height>0 && box.right>0 && box.bottom>0 && box.left<innerWidth && box.top<innerHeight,
    focus:document.activeElement === button};
}

async function composition(img) {
  const {naturalWidth:w,naturalHeight:h,clientWidth:W,clientHeight:H} = img;
  if (!img.complete || !w || !h || !W || !H) return {reason:'主图未加载或尺寸为零'};
  const style = getComputedStyle(img), fit = style.objectFit, box = img.getBoundingClientRect();
  if (Math.abs(box.width-W)>1 || Math.abs(box.height-H)>1 || !/^0px$/.test(style.padding) ||
      !/^[-.\d]+% [-.\d]+%$/.test(style.objectPosition)) return {reason:'主图存在变换、内边距或特殊定位，需对照原图'};
  for (let n=img; n; n=n.parentElement) {
    const s = getComputedStyle(n);
    if (s.clipPath !== 'none' || s.maskImage !== 'none' || +s.opacity===0) return {reason:'主图或容器存在裁剪路径、蒙版或隐藏样式'};
  }
  const scale = {contain:Math.min(W/w,H/h),cover:Math.max(W/w,H/h),'scale-down':Math.min(1,W/w,H/h),none:1}[fit];
  const width = scale ? w*scale : W, height = scale ? h*scale : H;
  const [px,py] = style.objectPosition.split(' ').map(v=>parseFloat(v)/100);
  const left = box.left + (W-width)*px, top = box.top + (H-height)*py;
  const clip = await new Promise(resolve => {
    const observer = new IntersectionObserver(([entry])=>{observer.disconnect(); resolve(entry.intersectionRect);});
    observer.observe(img);
  });
  const crop = left<clip.left-1 || top<clip.top-1 || left+width>clip.right+1 || top+height>clip.bottom+1;
  const warp = fit==='fill' && Math.abs(W-H*w/h)>1 && Math.abs(H-W*h/w)>1;
  const detail = `原图 ${w}×${h}，${fit} 绘制 ${Math.round(width)}×${Math.round(height)}，${crop?'可见区域裁切':warp?'比例变形':'等比完整显示'}`;
  const shown = Math.max(0,Math.min(left+width,clip.right)-Math.max(left,clip.left));
  const phone = innerWidth<=720 && [!crop && !warp && shown>=Math.min(innerWidth,innerHeight*w/h)-1 ? 'pass':'needs-evidence',
    `可见宽 ${Math.round(shown)} / 视口 ${innerWidth} px（${Math.round(100*shown/innerWidth)}%）`];
  return {detail,phone,status:crop || warp ? 'fail':'pass'};
}

// Read the mounted portal in the first open state. A data-slot identifies
// a rendered part, not the library or the source module that implements it.
async function openStyles(panel,photo,dismiss) {
  const parts=await panel.evaluate(content=>{
    const result={};
    const one=selector=>{
      const matches=[...content.querySelectorAll(selector)].filter(node=>
        node.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) &&
        node.closest('dialog,[role=dialog],[role=alertdialog]')===content);
      return matches.length===1 ? matches[0] : null;
    };
    const rect=content.getBoundingClientRect(),style=getComputedStyle(content);
    result['弹窗内容']={尺寸:Math.round(rect.width)+' × '+Math.round(rect.height),内边距:style.padding,
      间距:style.gap,圆角:style.borderRadius,背景:style.backgroundColor,阴影:style.boxShadow};
    const overlay=content.previousElementSibling;
    if(overlay?.matches('[data-slot="dialog-overlay"],[data-slot="alert-dialog-overlay"]') &&
       overlay.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})) {
      const s=getComputedStyle(overlay);
      result['遮罩']={背景:s.backgroundColor,不透明度:s.opacity};
    }
    for(const [name,node] of [
      ['标题',one('[data-slot="dialog-title"],[data-slot="alert-dialog-title"]') || one('h1,h2,h3,[role=heading]')],
      ['图注',one('figcaption')],
      ['说明',one('[data-slot="dialog-description"],[data-slot="alert-dialog-description"]')],
    ]) {
      if (!node) continue;
      const s=getComputedStyle(node);
      result[name]={字号:s.fontSize,行高:s.lineHeight,字重:s.fontWeight,文字色:s.color,内边距:s.padding,对齐:s.textAlign};
    }
    return result;
  },null,wait);
  if (await photo.count()===1) parts['主图']=await photo.evaluate(img=>{
    const s=getComputedStyle(img);
    return {图框:s.width+' × '+s.height,适应方式:s.objectFit,位置:s.objectPosition};
  },null,wait);
  if (await dismiss.count()===1) parts['关闭键']=await dismiss.evaluate(button=>{
    const s=getComputedStyle(button);
    return {尺寸:s.width+' × '+s.height,内边距:s.padding,文字色:s.color,背景:s.backgroundColor};
  },null,wait);
  return parts;
}

export async function inspectDialog(page,{trigger,dialog,image,close,shot,onStyles}) {
  const rows = [], add = (id,label,status,detail) => rows.push({id,label,status,detail});
  const opener = visible(page,trigger), panel = visible(page,dialog || 'dialog,[role=dialog],[role=alertdialog]');
  const dismiss = close ? visible(panel,close) : panel.getByRole('button',{name:/^(?:close(?: (?:photograph|photo|dialog|window|image|modal|preview))?|dismiss|关闭(?:照片|图片|弹窗|对话框|预览|窗口)?)(?: 关闭(?:照片|图片|弹窗|对话框|预览|窗口)?)?$/i}).filter({visible:true});
  const active = () => panel.evaluate(d => d.contains(document.activeElement)
    ? [d,...d.querySelectorAll('*')].indexOf(document.activeElement) : document.hasFocus() ? -1 : -2, null, wait);
  const cycle = async key => {
    const seen = new Set();
    for (let i=0; i<24; i++) {
      const index = await active();
      if (index<0) return [index===-2?unknown:'fail',`${key} 第 ${i} 步焦点${index===-2?'离开文档':'落在弹窗外'}`];
      if (seen.has(index)) return ['pass',`${key} 经过 ${i} 步在弹窗内循环`];
      seen.add(index);
      await page.keyboard.press(key);
    }
    return [unknown,`${key} 在 24 步内未观察到循环`];
  };
  const hidden = async () => {
    await panel.waitFor({...wait,state:'hidden'}).catch(()=>{});
    await frame(page);
    return await panel.count()===0;
  };
  let takingShot = false;
  const capture = async id => { takingShot = true; await shot(id); takingShot = false; };
  try {
    if (!trigger || [trigger,dialog,image,close].some(s=>s?.includes('>>')) || !await safe(opener) || await panel.count()) {
      add('open','打开弹窗',unknown,'需唯一可见、可用且不提交表单的原生触发按钮，目标弹窗应处于关闭状态');
      return rows;
    }
    await opener.click({...wait,trial:true});
    const button = await opener.elementHandle(wait), before = await button.evaluate(origin);
    await button.click(wait);
    await panel.waitFor({...wait,state:'visible'});
    if (page.url()!==before.url || !await button.evaluate(el=>el.isConnected)) throw Error();
    add('open','打开弹窗','pass','触发按钮点击后出现唯一可见弹窗');
    const photo = visible(panel,image || 'img');
    if (await photo.count()===1) await photo.evaluate(el=>Promise.race([el.decode?.().catch(()=>{}),new Promise(r=>setTimeout(r,1200))]),null,wait);
    await frame(page);
    await capture('open');
    if (onStyles) onStyles(await openStyles(panel,photo,dismiss));
    const named = await panel.and(page.getByRole('dialog',{name:/\S/}).or(page.getByRole('alertdialog',{name:/\S/}))).count();
    add('title','可访问标题',named?'pass':'fail',named?'可访问树 '+(await panel.ariaSnapshot(wait)).split('\n')[0]:'无可访问的对话框角色或名称');
    if (image || await panel.locator('img').count()) {
      const data = await photo.count()===1 ? await photo.evaluate(composition,null,wait) : {};
      add('image','主图构图',data.status || unknown,data.detail || data.reason || '需指定唯一可见主图');
      if (data.phone) add('width','手机占宽',...data.phone);
    }
    const focus = await active(), first = await page.evaluateHandle(()=>document.activeElement);
    add('focus','打开焦点',focus>=0?'pass':'fail',focus>=0?'焦点已进入弹窗':'打开后焦点仍在弹窗外');
    for (const key of ['Tab','Shift+Tab']) {
      if (focus>=0 && await active()!==focus) await first.evaluate(el=>el.focus({preventScroll:true}));
      add(key==='Tab'?'tab':'shift-tab',key+' 焦点约束',...(focus>=0?await cycle(key):[unknown,'无弹窗内初始焦点']));
    }
    if (focus>=0 && await active()<0) await first.evaluate(el=>el.focus({preventScroll:true}));
    await first.dispose();
    await page.keyboard.press('Escape');
    const escaped = await hidden();
    add('escape','Esc 关闭',escaped?'pass':'fail',escaped?'按 Esc 后弹窗消失':'按 Esc 后弹窗仍可见');
    const checkReturn=async (id,label)=>{
      const after = await button.evaluate(origin);
      const same = after.visible && before.url===after.url && before.src===after.src;
      const restored = same && after.focus && after.overflow<=before.overflow+1 && ['x','y','offsets'].every(k=>before[k]===after[k]);
      const shift = Math.max(...['left','top','width','height'].map(k=>Math.abs(after[k]-before[k])));
      const status = !restored?'fail':before.stable && after.stable && shift<=Math.min(8,before.width*.02,before.height*.02)?'pass':unknown;
      add(id,label,status,`焦点${after.focus?'已':'未'}回到原按钮，滚动 (${before.x},${before.y}) → (${after.x},${after.y})${before.offsets!==after.offsets?'，容器滚动变化':''}，${same?'原内容可见':'原内容变化或不可见'}，边界变化 ${shift.toFixed(1)} px${after.overflow>before.overflow+1?'，越出视口':''}`);
      return same;
    };
    if (escaped) {
      const same=await checkReturn('return','Esc 返回原位');
      await capture('return');
      if (!same || !await safe(opener)) {
        add('close','按钮关闭',unknown,'返回状态已改变，未再次触发');
        return rows;
      }
      await button.click(wait);
      await panel.waitFor({...wait,state:'visible'});
      await frame(page);
    }
    if (!await safe(dismiss) || !await dismiss.and(page.getByRole('button',{name:/\S/})).count()) {
      add('close','按钮关闭',unknown,'未找到唯一、具名且不提交表单的关闭按钮');
      return rows;
    }
    for (let i=0; i<24 && await active()>=0 && !await dismiss.evaluate(el=>el===document.activeElement,null,wait); i++) await page.keyboard.press('Tab');
    if (await active()<0 || !await dismiss.evaluate(el=>el===document.activeElement,null,wait)) {
      add('close','按钮关闭',unknown,'无法用键盘定位关闭按钮，未激活');
      return rows;
    }
    await page.keyboard.press('Enter');
    const closed = await hidden();
    add('close','按钮关闭',closed?'pass':'fail',`${escaped?'再次打开后，':''}关闭按钮获得焦点，按 Enter 后弹窗${closed?'消失':'仍可见'}`);
    if (closed) {
      await checkReturn('button-return','关闭键返回原位');
      if (!escaped) await capture('return');
    }
  } catch (error) {
    if (takingShot) throw error;
    add(!rows.length?'open':'dialog','弹窗检查',unknown,'目标未出现、不唯一或在操作中改变，已停止后续操作');
  }
  return rows;
}

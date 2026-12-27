import {reportStyle} from './report-style.js';

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[character]));
}

export function figure(image, phase, label, state, zh=false) {
  const actual=zh?"原始尺寸":"Actual size";
  if (!image?.src) return `<figure><figcaption><strong>${label}</strong></figcaption>
    <div class="missing">${escapeHtml(image?.skipped || (zh?'缺少截图':'No screenshot recorded for this state.'))}</div>
    <code>${escapeHtml(image?.path)}</code></figure>`;
  return `<figure>
    <figcaption><strong>${label}</strong>
      <label class="actual"><input type="checkbox" aria-label="${actual}, ${label}, ${escapeHtml(state)}">${actual}</label>
    </figcaption>
    <div class="frame" role="region" aria-label="${label}, ${escapeHtml(state)}" tabindex="0"><img alt="${phase}" src="${image.src}"></div>
    <details class="file"><summary>${zh?'图片信息':'Image details'}</summary>
      <code>${escapeHtml(image.path)}</code><br>${Math.ceil(image.bytes / 1024)} KB<br>SHA-256 <code>${image.hash}</code>
    </details>
  </figure>`;
}

const labels={pass:'通过',fail:'有问题','needs-evidence':'待确认'};
const phases={page:'页面',open:'展开',return:'返回'};
const titles={defect:'发现可复现的问题','needs-evidence':'部分状态需要确认','checks-passed':'已测项目通过'};

export function uiReport(current,before) {
  const e=escapeHtml;
  const component=current.component;
  const source={project:'本地组件候选',registry:'官方注册表参考，未安装',unresolved:'组件来源待确认'};
  const guidance=component?`<details><summary>${e(source[component.source])}　${e(component.name)}</summary>
    <p>${[component.style,component.importPath,component.path,component.theme,...(component.primitives||[])].filter(Boolean).map(v=>'<code>'+e(v)+'</code>').join('　')}</p>
    ${component.dependencies?.length?'<p>注册表依赖　'+e(component.dependencies.join('、'))+'</p>':''}
    <p>${e(component.note||'请核对页面导入、组件变体和主题。来源信息不参与浏览器检查结论。')}</p></details>`:'';
  const content=current.views.map((view,i)=>{
    const previous=before?.views[i];
    const name=(view.name==='desktop'?'桌面':'手机')+'　'+view.width+' × '+view.height;
    const attention=[],passed=[];
    for (const item of view.checks) {
      const old=previous?.checks.find(c=>c.id===item.id);
      const change=old && old.status!==item.status ? labels[old.status]+' → ' : '';
      const verdict={pass:'not-issue',fail:'defect','needs-evidence':'needs-evidence'}[item.status];
      const destination=item.status==='pass' && !change ? passed : attention;
      destination.push(`<div class="observation"><h3>${e(item.label)}</h3><p>${e(item.detail)}</p>
        <strong data-verdict="${verdict}">${change}${labels[item.status]}</strong></div>`);
    }
    const table=(name,values,prior)=>{
      if(!values)return '';
      const rows=Object.entries(values).map(([key,value])=>{
        const old=prior?.[key];
        return `<tr><th scope="row">${e(key)}</th><td>${old && old!==value ? e(old)+' → ' : ''}${e(value)}</td></tr>`;
      }).join('');
      return `<table class="gates">${name?'<caption><h3>'+e(name)+'</h3></caption>':''}${rows}</table>`;
    };
    const initial=!current.scope.trigger?'':current.scope.trigger===current.scope.target?'触发按钮':'初始组件';
    const styles=Object.entries(view.openStyles||{}).map(([name,values])=>
      table(name,values,previous?.openStyles?.[name])).join('')+table(initial,view.styles,previous?.styles);
    const pictures=['open','page','return'].filter(id=>view.images[id]||previous?.images[id]).map(id=>{
      const label=phases[id];
      return `${previous?'<h3>'+label+'</h3>':''}<div class="pair">
        ${previous?figure(previous.images[id],'before','修改前',name+label,true):''}
        ${figure(view.images[id],'current',previous?'修改后':label+'原图',name+label,true)}</div>`;
    }).join('');
    return `<section id="${view.name}" tabindex="-1"><div class="view-bar"><h2>${name}</h2><a class="jump" href="#top">回到摘要</a></div>
      ${attention.join('')}
      ${passed.length||styles?`<details><summary>${passed.length?'查看 '+passed.length+' 项通过记录':''}${passed.length&&styles?'和':''}${styles?'组件计算样式':''}</summary>
        ${passed.join('')}${styles}</details>`:''}
      ${pictures}</section>`;
  }).join('');
  const problems=current.views.flatMap(v=>v.checks.filter(c=>c.status!=='pass').map(c=>
    `<li><a href="#${v.name}">${v.name==='phone'?'手机':'桌面'} / ${e(c.label)}</a>　${e(c.detail)}</li>`));
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${e(current.scope.task)} | HappyHands</title><style>${reportStyle}</style>
    <header id="top"><div class="signature"><strong>HappyHands</strong><nav class="meta"><a href="#desktop">桌面</a><a href="#phone">手机</a></nav></div>
    <h1>${e(current.scope.task)}</h1><code>${e(current.scope.url)}　${e(current.scope.target)}</code></header>
    <main><h2>${titles[current.result]}</h2>${problems.length?'<ul>'+problems.join('')+'</ul>':''}
    <p class="muted">结果只覆盖列出的检查。请查看原图判断视觉层级、内容取舍和整体体验。</p>${guidance}${content}</main>
    <footer>HappyHands UI　${e(current.scope.browser)} ${e(current.browserVersion)}　零模型调用</footer></html>`;
}

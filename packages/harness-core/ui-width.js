// Runs in the page for both the compact and full browser checks. A tall/wide
// wrapper alone does not show that a user must scroll to read or act.
export function measureHorizontalLayout() {
  const root = document.scrollingElement || document.documentElement;
  const viewport = root.clientWidth, content = root.scrollWidth;
  const local = [], crossing = [];
  const sample = document.querySelectorAll('body *');
  const controls = 'button,a[href],input,select,textarea,[role="button"]';
  // Focusing the target may pan a wide document. After a pan, only an
  // item wider than the viewport itself proves it cannot fit.
  const crosses = rect => window.scrollX===0
    ? rect.right > viewport + 1 || rect.left < -1
    : rect.width > viewport + 1;
  const inView = rect => rect.bottom > 0 && rect.top < innerHeight && rect.left < viewport && rect.right > 0;
  for (let i=0; i<Math.min(5000,sample.length); i++) {
    const node=sample[i];
    const scrollable=node.clientWidth>0 && node.scrollWidth>node.clientWidth+1;
    if (!scrollable && (content<=viewport+1 || crossing.length>=5)) continue;
    const box=node.getBoundingClientRect();
    if (!box.width || !box.height || !inView(box) || node.closest('[hidden],[inert],[aria-hidden="true"]') ||
        !node.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})) continue;
    const style=getComputedStyle(node), tag=node.localName;
    if (scrollable && ['auto','scroll'].includes(style.overflowX)) {
      if (local.length<5) local.push({tag,viewport:node.clientWidth,content:node.scrollWidth});
      // Local scrolling protects the contents, but its own control may still exceed the page.
    }
    if (content<=viewport+1 || crossing.length>=5) continue;
    let contained=false;
    for (let parent=node.parentElement; parent && parent!==root; parent=parent.parentElement) {
      if (getComputedStyle(parent).overflowX!=='visible') {contained=true;break;}
    }
    if (contained) continue;
    let evidence=node.matches(controls) && crosses(box) ? box : null;
    if (!evidence && style.overflowX==='visible') {
      const range=document.createRange();
      for (const child of node.childNodes) {
        if (child.nodeType!==Node.TEXT_NODE || !child.textContent.trim()) continue;
        range.selectNodeContents(child);
        evidence=[...range.getClientRects()].find(rect=>inView(rect) && crosses(rect));
        if (evidence) break;
      }
    }
    if (evidence) crossing.push({tag,left:Math.round(evidence.left),right:Math.round(evidence.right)});
  }
  return {viewport,content,local,crossing};
}

export function pageWidthCheck({viewport,content,local,crossing}) {
  const label='页面宽度', id='width-page';
  if (content<=viewport+1) {
    const sample=local[0];
    const detail=sample
      ? '整页适配 '+viewport+' px 视口。'+sample.tag+' 内的 '+sample.content+' px 内容可在 '+sample.viewport+' px 区域内横向滚动。'
      : '页面适配 '+viewport+' px 视口。';
    return {id,label,status:'pass',detail};
  }
  const item=crossing.find(x=>x.left < -1 || x.right > viewport+1);
  const detail='整页超出视口 '+(content-viewport)+' px。';
  if (!item) return {id,label,status:'needs-evidence',detail:detail+'当前画面没有找到越界的可见文字或控件，请核对留白或装饰元素。'};
  return {id,label,status:'fail',detail:detail+item.tag+' 从横坐标 '+item.left+' 延伸至 '+item.right+' px，部分文字或控件超出可见范围。'};
}

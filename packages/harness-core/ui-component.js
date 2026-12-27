// Source hints for the coding agent. They never determine a visual verdict.
import {readFile,realpath,stat} from 'node:fs/promises';
import {isAbsolute,join,relative,resolve,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';

async function file(root,path) {
  if (!path || typeof path!=='string' || isAbsolute(path)) return;
  const inside=p=>!isAbsolute(p) && p!=='..' && !p.startsWith('..'+sep);
  const location=resolve(root,path);
  if (!inside(relative(root,location))) return;
  const resolved=await realpath(location).catch(()=>null);
  if (!resolved || !inside(relative(root,resolved))) return;
  const info=await stat(resolved);
  if (!info.isFile() || info.size>512*1024) return;
  return readFile(resolved,'utf8');
}
async function json(root,path) {
  const raw=await file(root,path);
  if (!raw) return;
  try {return JSON.parse(raw.replace(/^\uFEFF/,''));} catch {return;}
}

// Prefer the project's mapped alias. Conventional locations are candidates
// only. An alias alone cannot prove which implementation the page renders.
async function candidates(root,alias) {
  const config=await json(root,'tsconfig.json') || await json(root,'jsconfig.json');
  const {baseUrl='.',paths={}}=config?.compilerOptions || {};
  for (const key of Object.keys(paths).sort((a,b)=>b.length-a.length)) {
    if (!key.endsWith('/*') || !alias.startsWith(key.slice(0,-1)) || !Array.isArray(paths[key])) continue;
    return paths[key].filter(x=>typeof x==='string' && x.endsWith('/*'))
      .map(x=>join(baseUrl,x.slice(0,-1),alias.slice(key.length-1)));
  }
  if (/^[@~#]\//.test(alias)) return [alias.slice(2),join('src',alias.slice(2))];
  return [alias];
}

function primitives(code) {
  const modules=[...code.matchAll(/\bfrom\s*['"](@radix-ui\/[^'"]+|radix-ui|@base-ui(?:-components)?\/[^'"]+|react-aria-components)['"]/g)];
  return [...new Set(modules.map(match=>match[1]))];
}

// This is the only networked path. Require explicit @shadcn/ intent and an
// already installed SDK. Never forward configured registries, headers or files.
async function official(root,name,style) {
  const sdk=createRequire(join(root,'package.json')).resolve('shadcn/registry');
  const {getRegistryItems}=await import(pathToFileURL(sdk).href);
  const [item]=await getRegistryItems([name],{config:{style}});
  if(item?.name!==name || item.type!=='registry:ui' || !item.files?.length) throw Error('Unexpected registry item.');
  return {
    primitives:primitives(item.files.map(f=>f.content).join('\n')),
    dependencies:[...new Set([...(item.dependencies||[]),...(item.registryDependencies||[])])],
  };
}

export async function componentContext(root,request,lookup=official) {
  root=await realpath(root);
  const match=/^(@shadcn\/)?([a-z][a-z0-9-]{0,63})$/.exec(request);
  if (!match) throw Error('Use --component dialog or --component @shadcn/dialog.');
  const [,remote,name]=match;
  const config=await json(root,'components.json');
  const style=config?.style,alias=config?.aliases?.ui;
  if(typeof style!=='string'||!/^[a-z0-9-]{1,64}$/.test(style)||
    typeof alias!=='string'||!alias||alias.includes('..')||isAbsolute(alias))
    return {name,source:'unresolved',note:'请核对项目的 components.json、style 和 aliases.ui。未查询注册表。'};
  const info={name,style,importPath:alias.replace(/\/$/,'')+'/'+name};
  if(typeof config.tailwind?.css==='string') info.theme=config.tailwind.css;
  for (const dir of await candidates(root,alias)) {
    for (const ext of ['.tsx','.jsx','.ts','.js','/index.tsx','/index.jsx','/index.ts','/index.js']) {
      const path=join(dir,name+ext);
      const code=await file(root,path);
      if (code) return {...info,source:'project',path:path.split(sep).join('/'),primitives:primitives(code)};
    }
  }
  if (!remote) return {...info,source:'unresolved',note:'未定位本地源码。请核对页面导入和工作区别名。'};
  try {
    const item=await lookup(root,name,style);
    return {...info,source:'registry',...item};
  } catch {
    return {...info,source:'unresolved',note:'未取得官方组件。请检查项目中的 shadcn 版本、样式和网络。'};
  }
}

// Run as the Dot service account. Explicit destination only. No activation or restart.
import {execFile as exec} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {lstat,readFile,mkdtemp,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,isAbsolute,resolve,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import assert from 'node:assert/strict';

const [directory,browser='chrome']=process.argv.slice(2);
assert(directory && isAbsolute(directory) && basename(resolve(directory))==='happyhands' &&
  ['chrome','msedge'].includes(browser) && process.argv.length<=4,
  'Usage: node install-dot.mjs /absolute/new/skills/happyhands [chrome|msedge]');
const destination=resolve(directory),cwd=fileURLToPath(new URL('.',import.meta.url));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const run=promisify(exec),node=process.execPath;
const [major,minor]=process.versions.node.split('.').map(Number);
assert(major>22 || (major===22 && minor>=15),'Use Node.js 22.15 or later.');
try{
  await lstat(destination);
  throw Error('Destination already exists. Use a fresh directory. No files changed.');
}catch(error){if(error.code!=='ENOENT')throw error}
const archive=await readFile(join(cwd,'happyhands-ui-1.2.0-rc.6.tgz'));
assert.equal(hash(archive),'ad9a0f4e9c353fab73efc65cac46aba22c0e177fda32f3e2311969aece18e63e','Unexpected UI archive');
assert.equal(hash(await readFile(join(cwd,'bundle.json'))),'b3bd653888e674f4387a4af834bff928996c8f70a22e47ae983b18a1a9d5b735','Unexpected manifest');
const stage=await mkdtemp(join(tmpdir(),'happyhands-dot-'));
console.log('Local verification directory:',stage);
await writeFile(join(stage,'ui.tgz'),archive,{flag:'wx'});
await run(process.platform==='win32'?'tar.exe':'tar',['-xzf','ui.tgz'],{cwd:stage});
const entry=join(stage,'package','bin','happyhands.mjs');
await run(node,[entry,'install','--agent','dot','--destination',destination],{cwd:stage,timeout:180000});
const cli=join(destination,'bin','happyhands.mjs');
const server=createServer((req,res)=>{
 if(req.method!=='GET')return res.writeHead(405).end();
 const wide=req.url==='/wide';
 res.setHeader('Content-Type','text/html;charset=UTF-8');
 res.end('<!doctype html><meta name="viewport" content="width=device-width"><title>Installation check</title>'+
  '<main><pre style="overflow:auto"><code style="display:block;width:820px">npm install '+ 'a'.repeat(105)+'</code></pre>'+
  (wide?'<button style="width:640px;height:44px">Copy</button>':'')+'</main>');
});
await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
try{
 for(const [page,expected] of [['scroll','checks-passed'],['wide','defect']]){
  const url='http://127.0.0.1:'+server.address().port+'/'+page;
  const {stdout}=await run(node,[cli,'ui','--browser',browser,'--url',url,'--out',stage],{timeout:65000});
  const output=join(stage,page+'.json');
  await writeFile(output,stdout,{flag:'wx'});
  const check=await run(node,[join(cwd,'verify-smoke.mjs'),destination,output,expected,'dot']);
  const result=JSON.parse(stdout);
  if(page==='wide')assert.deepEqual(result.issues.filter(i=>i.status==='fail').map(i=>[i.viewport,i.id]),[['phone','width-page']]);
  console.log(check.stdout.trim());
 }
 console.log('CLI verified. The Dot host still needs to confirm discovery and actual use of',destination);
}finally{server.closeAllConnections();server.close()}

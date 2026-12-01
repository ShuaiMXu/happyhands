import {access,realpath} from 'node:fs/promises';
import {delimiter,dirname,join,resolve} from 'node:path';
import {spawn} from 'node:child_process';

// Invoke npm's JavaScript entry directly. This works with setup-node on Windows
// without interpolating archive paths into a shell command.
export async function npmCli(){
 const candidates=[process.env.npm_execpath,join(dirname(process.execPath),'node_modules/npm/bin/npm-cli.js'),join(dirname(process.execPath),'../lib/node_modules/npm/bin/npm-cli.js')];
 for(const directory of (process.env.PATH||'').split(delimiter)){
  candidates.push(join(directory,'node_modules/npm/bin/npm-cli.js'));
  try{candidates.push(await realpath(join(directory,'npm')));}catch{}
 }
 for(const path of candidates.filter(Boolean)){
  if(!path.endsWith('npm-cli.js'))continue;
  try{await access(path);return resolve(path);}catch{}
 }
 throw Error('Cannot locate npm-cli.js beside Node or on PATH.');
}

export async function execute(command,args,{cwd,env=process.env,log=()=>{}}={}){
 log('$ '+JSON.stringify([command,...args])+'\n');
 return new Promise((accept,reject)=>{
  const child=spawn(command,args,{cwd,env,shell:false,windowsHide:true});let stdout='',stderr='';
  child.stdout.on('data',bytes=>{stdout+=bytes;log(bytes.toString());});
  child.stderr.on('data',bytes=>{stderr+=bytes;log(bytes.toString());});
  child.once('error',reject);
  child.once('close',(code,signal)=>code===0?accept({stdout,stderr}):reject(Error(`${command} failed (${signal||code}).\n${stderr.slice(-12000)}\n${stdout.slice(-12000)}`)));
 });
}

export function options(args,names){
 const result={};
 for(let i=0;i<args.length;i+=2){
  const key=args[i]?.replace(/^--/,'');
  if(!args[i]?.startsWith('--')||!names.includes(key)||!args[i+1]||Object.hasOwn(result,key))throw Error('Expected '+names.map(name=>'--'+name+' VALUE').join(' ')+'.');
  result[key]=args[i+1];
 }
 for(const name of names)if(!result[name])throw Error('Missing --'+name+'.');
 return result;
}

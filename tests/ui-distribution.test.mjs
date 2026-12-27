import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,realpath,rm,symlink,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import test from 'node:test';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {buildUI} from '../scripts/build-ui.mjs';
import {execute} from '../scripts/lite-release-utils.mjs';
import {installSkill} from '../skills/happyhands/lib/install.mjs';
import {sha256,verifyBundle} from '../skills/happyhands/lib/integrity.mjs';
import {testTmpRoot} from './helpers/tmp-root.mjs';

const repo=fileURLToPath(new URL('../',import.meta.url));
const json=async path=>JSON.parse(await readFile(path,'utf8'));

test('UI tarball installs the short Skill with only pinned playwright-core and verifies its package identity',async t=>{
 const project=await realpath(await mkdtemp(join(testTmpRoot(),'hh-ui-test-')));
 t.after(()=>rm(project,{recursive:true,force:true,maxRetries:5}));
 const {version,dependencies}=await json(join(repo,'package.json'));
 const {directory,archive}=await buildUI(join(project,'release'));
 assert.equal(archive.filename,'happyhands-ui-'+version+'.tgz');
 const digest=sha256(await readFile(join(directory,archive.filename)));
 const metadata=await readFile(join(directory,'bundle.json'));
 assert.equal(await readFile(join(directory,'SHA256SUMS'),'utf8'),digest+'  '+archive.filename+'\n'+sha256(metadata)+'  bundle.json\n');
 await execute('tar',['-xzf',archive.filename],{cwd:directory});
 const source=join(directory,'package'),manifest=await verifyBundle(source);
 assert.deepEqual(manifest,JSON.parse(metadata));
 assert.equal(manifest.name,'happyhands-ui');
 const pkg=await json(join(source,'package.json')),lock=await json(join(source,'npm-shrinkwrap.json'));
 assert.equal(pkg.version,version);
 assert.deepEqual(pkg.bin,{happyhands:'bin/happyhands.mjs'});
 assert.deepEqual(pkg.dependencies,{'playwright-core':dependencies['playwright-core']});
 assert.deepEqual(Object.keys(lock.packages),['','node_modules/playwright-core']);
 assert.deepEqual(lock.packages[''].dependencies,pkg.dependencies);
 assert.equal(lock.packages['node_modules/playwright-core'].version,dependencies['playwright-core']);
 const files=manifest.files.map(file=>file.path);
 assert.ok(files.includes('LICENSE'));
 for(const file of files)assert.match(file,/^(?:LICENSE|SKILL\.md|package\.json|npm-shrinkwrap\.json|bin\/happyhands\.mjs|lib\/(?:install|integrity)\.mjs|packages\/harness-core\/(?:ui-[\w-]+|report-style)\.js)$/);
 const skill=await readFile(join(source,'SKILL.md'),'utf8');
 assert.match(skill,/HH ui --url/);
 assert.doesNotMatch(skill,/## Advanced|references\//);

 // Simulate npm ci with just the pinned module. A link to all of node_modules would hide missing dependencies.
 const result=await installSkill({source,project,scope:'project',installDependencies:async target=>{
  await mkdir(join(target,'node_modules'));
  await symlink(await realpath(join(repo,'node_modules/playwright-core')),join(target,'node_modules/playwright-core'),process.platform==='win32'?'junction':'dir');
 }});
 const [,entry]=result.command;
 const {stdout}=await execute(process.execPath,[entry,'--help'],{cwd:project});
 assert.match(stdout,/ui --url/);
 const dialog=await import(pathToFileURL(join(result.directory,'packages/harness-core/ui-dialog.js')));
 assert.equal(typeof dialog.inspectDialog,'function');
 const {componentContext}=await import(pathToFileURL(join(result.directory,'packages/harness-core/ui-component.js')));
 assert.equal((await componentContext(project,'dialog')).source,'unresolved');
 assert.match(stdout,/--component @shadcn\/dialog/);
 await assert.rejects(execute(process.execPath,[entry,'doctor'],{cwd:project}),/full HappyHands package/);
 await writeFile(join(source,'bundle.json'),JSON.stringify({...manifest,name:'happyhands-lite'}));
 await assert.rejects(verifyBundle(source),/name does not match/);
 await writeFile(join(source,'bundle.json'),JSON.stringify({...manifest,name:'happyhands-ui-other'}));
 await assert.rejects(verifyBundle(source),/Invalid lightweight bundle/);
});

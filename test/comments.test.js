import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {scan, assets} from '../src/library.js';
import {addComment, readComments, commentsPath} from '../src/comments.js';
import {build, mergeUpdates} from '../src/builder.js';
import {createApp} from '../src/server.js';
import {previousSource} from '../src/incremental.js';
import {deletionPlan, deletePresentation} from '../src/deletion.js';

const files=[{path:'index.html',content:'<html><head></head><body><div class="reveal"><div class="slides"><section>Approved title</section></div></div><script src="vendor/reveal/dist/reveal.js"></script></body></html>'},{path:'styles.css',content:'body {color: purple}'},{path:'presentation.js',content:'Reveal.initialize({hash:true})'}];
async function library(t) {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'lab-comments-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  await fs.writeFile(path.join(root,'Deck.md'),'# Brief\nThree slides.');
  return root;
}
async function serve(t,root,buildFn) {
  const server=createApp({root,buildFn}).listen(0,'127.0.0.1');
  await new Promise((resolve,reject)=>{server.once('listening',resolve);server.once('error',reject);});
  t.after(()=>server.close());
  const [item]=await scan(root);
  return `http://127.0.0.1:${server.address().port}/api/presentations/${item.id}`;
}
const headers={'X-Presentation-Lab':'1','Content-Type':'application/json'};
const comment=(id,text)=>({id:id.repeat(20),text});

test('comments persist across app restarts, reject bad input, and never modify the brief or assets',async t=>{
  const root=await library(t), [item]=await scan(root);
  const url=await serve(t,root);
  const send=(body,extra={})=>fetch(url+'/comments',{method:'POST',headers:{...headers,...extra},body:JSON.stringify(body)});
  const first=comment('a','Make slide 2 more visual.');
  assert.equal((await send(first)).status,201);
  assert.equal((await send(first)).status,201);
  assert.equal((await send({...first,text:'different'})).status,409);
  for(const body of [{},comment('b','  '),comment('c','x'.repeat(8001))])assert.equal((await send(body)).status,400);
  assert.equal((await send(comment('d','blocked'),{Origin:'https://example.com'})).status,403);
  const restarted=await serve(t,root);
  const detail=await (await fetch(restarted)).json();
  assert.equal(detail.comments.length,1);assert.equal(detail.comments[0].text,first.text);
  assert.equal(await fs.readFile(item.file,'utf8'),item.prompt);
  assert.deepEqual(await assets(root),[]);
  const results=await Promise.all([send(comment('e','One')),send(comment('f','Two'))]);
  assert.ok(results.some(r=>r.status===201));assert.ok(results.every(r=>[201,409].includes(r.status)));
  for(const [index,response] of results.entries())if(response.status===409)assert.equal((await send(comment(index?'f':'e',index?'Two':'One'))).status,201);
  assert.equal((await readComments(item.file)).length,3);
  const plan=await deletionPlan(root,item.id);
  await deletePresentation(root,item.id,plan.token);
  await assert.rejects(fs.access(commentsPath(item.file)));
});

test('a build snapshots comments; messages posted while it runs wait for the next build',async t=>{
  const root=await library(t);let captured,release;
  const url=await serve(t,root,async(item,job)=>{captured=item;await new Promise(r=>release=r);job.status='complete';});
  t.after(()=>release?.());
  const send=body=>fetch(url+'/comments',{method:'POST',headers,body:JSON.stringify(body)});
  await send(comment('a','First request'));
  assert.equal((await fetch(url+'/build',{method:'POST',headers,body:'{}'})).status,202);
  while(!captured)await new Promise(r=>setTimeout(r,5));
  await send(comment('b','Next request'));
  assert.equal(captured.comments.length,1);
  assert.equal((await (await fetch(url)).json()).comments.length,2);
  release();
});

test('incremental builds include the brief delta and pending comments, merge files, and keep failed comments pending',async t=>{
  const root=await library(t);let [item]=await scan(root);
  const fixture=path.join(root,'.fixture-codex');
  const writeRunner=async(result,checks='')=>fs.writeFile(fixture,`#!/usr/bin/env node
const fs=require('fs'),assert=require('assert/strict');const args=process.argv;
let input='';process.stdin.on('data',d=>input+=d);process.stdin.on('end',()=>{
${checks}
console.log(JSON.stringify({type:'thread.started',thread_id:'00000000-0000-4000-8000-000000000001'}));
fs.writeFileSync(args[args.indexOf('--output-last-message')+1],JSON.stringify(${JSON.stringify(result)}));
});`,{mode:0o755});
  await fs.writeFile(path.join(root,'figure.svg'),'<svg>asset-only-marker</svg>');
  await addComment(item.file,comment('a','Use lavender.'));
  await writeRunner({files},"assert.ok(input.includes('Use lavender.'));assert.ok(!args.includes('resume'));assert.ok(!input.includes('INCREMENTAL BUILD:'));");
  const initial={id:'first',status:'building',log:''};await build(item,initial,{command:fixture});assert.equal(initial.status,'complete',initial.log);
  const original=await fs.readFile(path.join(item.output,'index.html'),'utf8');
  await fs.writeFile(item.file,'# Brief\nFour slides.');
  await addComment(item.file,comment('b','Make text darker.'));
  const replay=await fs.mkdtemp(path.join(os.tmpdir(),'lab-patch-'));
  t.after(()=>fs.rm(replay,{recursive:true,force:true}));
  const history=path.join(item.output,'.history');
  const applyPatch=name=>execFileSync('git',['apply',path.join(history,name)],{cwd:replay});
  applyPatch('00000001.diff');
  assert.equal(await fs.readFile(path.join(replay,'index.html'),'utf8'),original);
  assert.deepEqual((await fs.readdir(replay)).sort(),['index.html','presentation.js']);
  await fs.writeFile(path.join(root,'figure.svg'),'<svg>changed asset</svg>');
  [item]=await scan(root);
  await writeRunner({files:[{path:'presentation.js',content:'Reveal.initialize({hash:false})'},{path:'styles.css',content:'body {color: black}'}]},`assert.ok(args.includes('resume'));assert.equal(args.at(-2),'00000000-0000-4000-8000-000000000001');assert.ok(input.includes('MOST RECENT PUBLISHED HTML/JS REVISION'));assert.ok(input.includes('INCREMENTAL BUILD:'));assert.ok(input.includes('Three slides.'));assert.ok(input.includes('Four slides.'));assert.ok(input.includes('Approved title'));assert.ok(input.includes('Make text darker.'));assert.ok(!input.includes('Use lavender.'));`);
  const updated={id:'second',status:'building',log:''};await build(item,updated,{command:fixture});assert.equal(updated.status,'complete',updated.log);
  assert.equal(await fs.readFile(path.join(item.output,'index.html'),'utf8'),original);
  assert.equal(await fs.readFile(path.join(item.output,'styles.css'),'utf8'),'body {color: black}');
  await assert.rejects(fs.access(item.output+'.previous'),{code:'ENOENT'});
  applyPatch('00000002.diff');
  const change=await fs.readFile(path.join(history,'00000002.diff'),'utf8');
  assert.doesNotMatch(change,/styles\.css|figure\.svg|changed asset|vendor\//);
  assert.equal(await fs.readFile(path.join(replay,'presentation.js'),'utf8'),await fs.readFile(path.join(item.output,'presentation.js'),'utf8'));
  [item]=await scan(root);assert.deepEqual(item.build.commentIds,['a'.repeat(20),'b'.repeat(20)]);assert.equal(item.build.incremental,true);assert.equal(item.stale,false);
  await addComment(item.file,comment('c','Another request.'));
  await writeRunner({files:[{path:'../escape.js',content:'unsafe'}]});
  const failed={id:'failed',status:'building',log:''};await build(item,failed,{command:fixture});assert.equal(failed.status,'failed');
  [item]=await scan(root);assert.equal(item.build.commentIds.length,2);assert.equal((await readComments(item.file)).length,3);
  assert.equal(await fs.readFile(path.join(item.output,'index.html'),'utf8'),original);
  assert.equal((await fs.readdir(history)).length,2);
  await writeRunner({files:[]});
  const unchanged={id:'unchanged',status:'building',log:''};await build(item,unchanged,{command:fixture});assert.equal(unchanged.status,'complete',unchanged.log);
  assert.match(await fs.readFile(path.join(history,'00000003.diff'),'utf8'),/No HTML or JavaScript changes/);
  assert.equal(await fs.readFile(path.join(item.output,'styles.css'),'utf8'),'body {color: black}');
});

test('incremental merging validates every update; existing legacy decks and symlink boundaries are handled',async t=>{
  assert.deepEqual(mergeUpdates(files,{files:[]}),files);
  for(const updates of [[{path:'assets/evil.js',content:'x'}],[{path:'styles.css',content:'x'},{path:'styles.css',content:'y'}],[{path:'index.html',content:'broken'}]])assert.throws(()=>mergeUpdates(files,{files:updates}));
  const root=await library(t), [item]=await scan(root);
  await fs.mkdir(item.output);
  for(const file of files)await fs.writeFile(path.join(item.output,file.path),file.content);
  assert.equal((await previousSource(item.output)).brief,null);
  await fs.symlink(item.file,path.join(item.output,'link.js'));
  await assert.rejects(previousSource(item.output),/symlink/);
  await fs.symlink(item.file,commentsPath(item.file));
  await assert.rejects(readComments(item.file));
  assert.equal(await fs.readFile(item.file,'utf8'),item.prompt);
});

test('a legacy backup becomes replayable code patches only after successful publication', async t => {
  const root = await library(t);
  const [item] = await scan(root);
  const previous = item.output + '.previous';
  for (const dir of [previous, item.output]) {
    await fs.mkdir(path.join(dir, 'assets'), {recursive:true});
    await fs.writeFile(path.join(dir, 'assets', 'old-image.png'), 'asset contents');
    for (const file of files) await fs.writeFile(path.join(dir, file.path), file.content);
  }
  await fs.writeFile(path.join(previous, 'presentation.js'), '// older version');
  const fixture = path.join(root, '.legacy-codex');
  await fs.writeFile(fixture, '#!/usr/bin/env node\nprocess.exit(1);', {mode:0o755});
  const failed = {id:'failed-migration', log:''};
  await build(item, failed, {command:fixture});
  assert.equal(failed.status,'failed');
  await fs.access(path.join(previous, 'assets', 'old-image.png'));
  await assert.rejects(fs.access(path.join(item.output, '.history')), {code:'ENOENT'});

  await fs.writeFile(fixture, `#!/usr/bin/env node
const fs = require('fs');
process.stdin.resume();
process.stdin.on('end', () => {
  console.log(JSON.stringify({type:'thread.started', thread_id:'00000000-0000-4000-8000-000000000001'}));
  fs.writeFileSync(process.argv[process.argv.indexOf('--output-last-message')+1], '{"files":[]}');
});`);
  const job = {id:'migrated', log:''};
  await build(item, job, {command:fixture});
  assert.equal(job.status,'complete',job.log);
  await assert.rejects(fs.access(previous), {code:'ENOENT'});
  const history = path.join(item.output, '.history');
  const replay = await fs.mkdtemp(path.join(os.tmpdir(),'lab-import-replay-'));
  t.after(()=>fs.rm(replay,{recursive:true,force:true}));
  const patches = (await fs.readdir(history)).sort();
  assert.equal(patches.length,3);
  for (const name of patches) execFileSync('git',['apply','--allow-empty',path.join(history,name)],{cwd:replay});
  assert.deepEqual((await fs.readdir(replay)).sort(),['index.html','presentation.js']);
  for (const file of await fs.readdir(replay)) {
    assert.equal(await fs.readFile(path.join(replay,file),'utf8'), await fs.readFile(path.join(item.output,file),'utf8'));
  }
});

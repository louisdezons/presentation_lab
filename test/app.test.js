import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import {gzipSync} from 'node:zlib';
import path from 'node:path';
import {scan, assets} from '../src/library.js';
import {build, validateFiles} from '../src/builder.js';
import {createApp} from '../src/server.js';
import {codexArgs, claudeArgs, resolveBuildOptions} from '../src/providers.js';

async function library(t) {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'lab-test-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  await fs.mkdir(path.join(root,'A'));
  await fs.writeFile(path.join(root,'A','A.md'),'# Example\nMake three slides.');
  await fs.writeFile(path.join(root,'A','figure.svg'),'<svg/>');
  return root;
}
const files=[{path:'index.html',content:'<html><div class="reveal"><div class="slides"><section>Example</section></div></div><script src="vendor/reveal/dist/reveal.js"></script></html>'},{path:'presentation.js',content:'Reveal.initialize({hash:true})'}];
test('discovery handles nested briefs, Unicode names, assets and excludes generated folders and symlinks',async t=>{
  const root=await library(t);
  await fs.mkdir(path.join(root,'A','A.slides'));
  await fs.writeFile(path.join(root,'A','A.slides','notes.md'),'not a brief');
  await fs.writeFile(path.join(root,'A','é space.md'),'# Unicode');
  await fs.symlink('/etc',path.join(root,'A','external'));
  const items=await scan(root);assert.equal(items.length,2);assert.equal(items[0].title,'Example');
  assert.deepEqual(await assets(path.join(root,'A')),['figure.svg']);
});
test('output validation rejects traversal, vendor replacement, duplicates, and missing Reveal entry',()=>{
  for(const name of ['../outside.js','/tmp/out.js','.hidden.js','vendor/evil.js','assets/evil.js','build.json']) assert.throws(()=>validateFiles({files:[...files,{path:name,content:''}]}));
  assert.throws(()=>validateFiles({files:[...files,files[0]]}));
  assert.throws(()=>validateFiles({files:[{path:'index.html',content:'bad'}]}));
  assert.equal(validateFiles({files}).length,2);
});
test('runner publishes portable output and preserves source; a failed rebuild preserves deck',async t=>{
  const root=await library(t);const [item]=await scan(root);
  await fs.mkdir(path.join(root,'A/assets'));
  await fs.writeFile(path.join(root,'A/assets/upload.svg'),'<svg/>');
  const fixture=path.join(root,'fake-codex');
  await fs.writeFile(fixture,`#!/usr/bin/env node\nconst fs=require('fs'); const args=process.argv; console.log(JSON.stringify({type:'thread.started',thread_id:'00000000-0000-4000-8000-000000000001'}));const out=args[args.indexOf('--output-last-message')+1]; process.stdin.resume(); process.stdin.on('end',()=>fs.writeFileSync(out,JSON.stringify(${JSON.stringify({files})})));`,{mode:0o755});
  const job={id:'test',status:'building',log:''};await build(item,job,{command:fixture});assert.equal(job.status,'complete',job.log);
  assert.equal(await fs.readFile(item.file,'utf8'),item.prompt);
  await fs.access(path.join(item.output,'vendor/reveal/dist/reveal.js'));await fs.access(path.join(item.output,'assets/figure.svg'));
  await fs.access(path.join(item.output,'assets/assets/upload.svg'));
  await fs.access(path.join(item.output,'vendor/katex/katex.min.js'));
  await fs.access(path.join(item.output,'vendor/katex/fonts/KaTeX_Main-Regular.woff2'));
  assert.match(await fs.readFile(path.join(item.output,'index.html'),'utf8'),/data-presentation-lab-math/);
  const before=await fs.readFile(path.join(item.output,'index.html'),'utf8');
  await fs.writeFile(fixture,'#!/usr/bin/env node\nprocess.exit(1);',{mode:0o755});
  const failed={id:'fail',status:'building',log:''};await build(item,failed,{command:fixture});assert.equal(failed.status,'failed');assert.equal(await fs.readFile(path.join(item.output,'index.html'),'utf8'),before);
});
test('API rejects cross-origin builds, empty briefs and simultaneous builds; serves isolated decks',async t=>{
  const root=await library(t);let release;
  const app=createApp({root,buildFn:async(item,job)=>{await new Promise(r=>release=r);job.status='complete';}});
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>server.close());
  const base=`http://127.0.0.1:${server.address().port}`;
  const [item]=(await (await fetch(base+'/api/presentations')).json()).presentations;
  const url=base+`/api/presentations/${item.id}/build`;
  assert.equal((await fetch(url,{method:'POST'})).status,403);
  assert.equal((await fetch(url,{method:'POST',headers:{'X-Presentation-Lab':'1',Origin:'https://evil.example'}})).status,403);
  const headers={'X-Presentation-Lab':'1'};
  const results=await Promise.all([fetch(url,{method:'POST',headers}),fetch(url,{method:'POST',headers})]);assert.deepEqual(results.map(r=>r.status).sort(),[202,409]);release();
  await new Promise(r=>setTimeout(r,20));
  await fs.writeFile(path.join(root,'A','A.md'),'');assert.equal((await fetch(url,{method:'POST',headers})).status,400);
  await fs.mkdir(path.join(root,'A','A.slides'));await fs.writeFile(path.join(root,'A','A.slides','index.html'),'hello');
  const deck=await fetch(base+`/decks/${item.id}/index.html`);assert.equal(deck.status,200);assert.match(deck.headers.get('content-security-policy'),/sandbox allow-scripts/);
  await fs.symlink('/etc/passwd',path.join(root,'A','A.slides','leak.txt'));
  assert.equal((await fetch(base+`/decks/${item.id}/leak.txt`)).status,403);
});
test('timeout and cancellation stop a running process without publishing',async t=>{
  const root=await library(t);const [item]=await scan(root);const fixture=path.join(root,'slow-codex');
  await fs.writeFile(fixture,'#!/usr/bin/env node\nprocess.stdin.resume();setInterval(()=>{},1000);',{mode:0o755});
  const timed={id:'timeout',status:'building',log:''};await build(item,timed,{command:fixture,timeout:60});assert.equal(timed.status,'failed');assert.match(timed.error,/timed out/);
  const cancelled={id:'cancel',status:'building',log:''};const running=build(item,cancelled,{command:fixture});
  while(!cancelled.cancel)await new Promise(r=>setTimeout(r,5));cancelled.cancelled=true;cancelled.cancel();await running;assert.equal(cancelled.status,'cancelled');
  await assert.rejects(fs.access(item.output));
});
test('saving Markdown persists math verbatim and rejects stale or simultaneous writes',async t=>{
  const root=await library(t);const app=createApp({root});
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>server.close());
  const base=`http://127.0.0.1:${server.address().port}`;
  const [item]=(await (await fetch(base+'/api/presentations')).json()).presentations;
  const url=base+`/api/presentations/${item.id}`;
  const prompt=String.raw`# Equations
Inline $E=mc^2$ and \(a_i^2\).

$$\int_0^1 x^2\,dx = \frac{1}{3}$$`;
  const put=(text,revision=item.revision)=>fetch(url,{method:'PUT',headers:{'X-Presentation-Lab':'1','Content-Type':'application/json'},body:JSON.stringify({prompt:text,revision})});
  assert.equal((await fetch(url,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt,revision:item.revision})})).status,403);
  const results=await Promise.all([put(prompt),put(prompt)]);assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const saved=(await fs.readFile(path.join(root,'A/A.md'),'utf8'));assert.equal(saved,prompt);
  assert.equal((await put('stale write')).status,409);assert.equal(await fs.readFile(path.join(root,'A/A.md'),'utf8'),saved);
  assert.equal((await put(null)).status,400);
  const current=await (await fetch(url)).json();
  await fs.writeFile(path.join(root,'A/A.md'),'External edit');
  assert.equal((await put('overwrite external edit',current.revision)).status,409);
  assert.equal(await fs.readFile(path.join(root,'A/A.md'),'utf8'),'External edit');
});
test('asset uploads create the sibling folder, preserve duplicates, and appear in the library',async t=>{
  const root=await library(t);const app=createApp({root});
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>server.close());
  const base=`http://127.0.0.1:${server.address().port}`;
  const [item]=(await (await fetch(base+'/api/presentations')).json()).presentations;
  const url=base+`/api/presentations/${item.id}/assets`;
  const send=(name,body='image bytes',extra={})=>fetch(url,{method:'POST',headers:{'X-Presentation-Lab':'1','Content-Type':'application/octet-stream','X-File-Name':encodeURIComponent(name),...extra},body});
  const first=await send('résultat.png');assert.equal(first.status,201);assert.equal((await first.json()).path,'assets/résultat.png');
  const second=await send('résultat.png','second image');assert.equal(second.status,201);assert.equal((await second.json()).path,'assets/résultat (2).png');
  assert.equal(await fs.readFile(path.join(root,'A/assets/résultat.png'),'utf8'),'image bytes');
  assert.equal(await fs.readFile(path.join(root,'A/assets/résultat (2).png'),'utf8'),'second image');
  const detail=await (await fetch(base+`/api/presentations/${item.id}`)).json();assert.ok(detail.assets.includes('assets/résultat.png'));
  assert.equal(await fs.readFile(path.join(root,'A/A.md'),'utf8'),'# Example\nMake three slides.');
  for(const name of ['../outside.png','..\\outside.png','.hidden.png','A.md','script.html']) assert.equal((await send(name)).status,400,name);
  assert.equal((await send('empty.png','')).status,400);
  assert.equal((await send('cross-origin.png','data',{Origin:'https://example.org'})).status,403);
  assert.equal((await send('large.png',Buffer.alloc(25*1024*1024+1))).status,413);
  const chunk = Buffer.alloc(1024 * 1024, 17);
  async function* chunks() {
    for (let i = 0; i < 26; i++) yield chunk;
  }
  const streamFile = name => fetch(url, {method:'POST', duplex:'half', body:chunks(),
    headers:{'X-Presentation-Lab':'1', 'Content-Type':'application/octet-stream', 'X-File-Name':name}});
  const video = await streamFile('clip.MOV');
  assert.equal(video.status, 201);
  assert.equal((await video.json()).bytes, 26 * chunk.length);
  assert.equal((await fs.stat(path.join(root,'A/assets/clip.MOV'))).size, 26 * chunk.length);
  assert.equal((await streamFile('oversize.png')).status, 413);
  assert.equal((await send('encoded.mp4',gzipSync('encoded video'),{'Content-Encoding':'gzip'})).status, 201);
  assert.equal(await fs.readFile(path.join(root,'A/assets/encoded.mp4'),'utf8'), 'encoded video');
  const names = await fs.readdir(path.join(root,'A/assets'));
  assert.ok(!names.includes('oversize.png') && !names.some(name => name.startsWith('.upload-')));
  await fs.mkdir(path.join(root,'B'));await fs.writeFile(path.join(root,'B/B.md'),'# Second');
  await fs.symlink(path.join(root,'A'),path.join(root,'B/assets'));
  const b=(await scan(root)).find(i=>i.name==='B');
  const response=await fetch(base+`/api/presentations/${b.id}/assets`,{method:'POST',headers:{'X-Presentation-Lab':'1','Content-Type':'application/octet-stream','X-File-Name':'escape.png'},body:'data'});
  assert.equal(response.status,409);await assert.rejects(fs.access(path.join(root,'A/escape.png')));
});
test('creating a presentation makes a same-named brief and rejects duplicates and unsafe names',async t=>{
  const root=await library(t);const app=createApp({root});
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>server.close());
  const base=`http://127.0.0.1:${server.address().port}`;
  const create=(name,extra={})=>fetch(base+'/api/presentations',{method:'POST',headers:{'X-Presentation-Lab':'1','Content-Type':'application/json',...extra},body:JSON.stringify({name})});
  const result=await create('Réunion de recherche');assert.equal(result.status,201);
  const item=await result.json();assert.equal(item.relative,'Réunion de recherche/Réunion de recherche.md');
  const file=path.join(root,item.relative);const original=await fs.readFile(file,'utf8');assert.match(original,/^# Réunion de recherche/);
  const detail=await (await fetch(base+`/api/presentations/${item.id}`)).json();assert.equal(detail.prompt,original);
  assert.equal((await create('Réunion de recherche')).status,409);assert.equal(await fs.readFile(file,'utf8'),original);
  for(const name of ['',null,'../escape','nested/folder','nested\\folder','.hidden','node_modules','demo.slides','Brief.md','a'.repeat(121)]) assert.equal((await create(name)).status,400,String(name));
  assert.equal((await create('blocked',{Origin:'https://example.org'})).status,403);
  await assert.rejects(fs.access(path.join(root,'blocked')));
  const simultaneous=await Promise.all([create('Concurrent'),create('Concurrent')]);assert.deepEqual(simultaneous.map(r=>r.status).sort(),[201,409]);
  await fs.symlink(path.join(root,'A'),path.join(root,'Existing-link'));
  assert.equal((await create('Existing-link')).status,409);await assert.rejects(fs.access(path.join(root,'A/Existing-link.md')));
});

test('deletion confirms current files, removes a dedicated folder, and never follows asset symlinks',async t=>{
  const root=await library(t);
  const outside=await fs.mkdtemp(path.join(os.tmpdir(),'lab-keep-'));
  t.after(()=>fs.rm(outside,{recursive:true,force:true}));
  await fs.writeFile(path.join(outside,'keep.txt'),'keep me');
  await fs.symlink(outside,path.join(root,'A','linked-assets'));
  for(const name of ['assets','A.slides','A.slides.previous','A.slides.staging-interrupted']){
    await fs.mkdir(path.join(root,'A',name));await fs.writeFile(path.join(root,'A',name,'content.txt'),'content');
  }
  const server=createApp({root}).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>server.close());
  const base=`http://127.0.0.1:${server.address().port}`;
  const [item]=await scan(root);const url=base+`/api/presentations/${item.id}`;
  const preview=async()=> (await fetch(url+'/deletion')).json();
  const remove=(token,extra={})=>fetch(url,{method:'DELETE',headers:{'X-Presentation-Lab':'1','Content-Type':'application/json',...extra},body:JSON.stringify({token})});
  const plan=await preview();assert.equal(plan.wholeFolder,true);assert.deepEqual(plan.paths,['A']);assert.equal(plan.targets,undefined);
  assert.equal((await remove(plan.token,{Origin:'https://example.org'})).status,403);
  assert.equal((await remove()).status,400);
  await fs.writeFile(item.file,'# External edit');
  assert.equal((await remove(plan.token)).status,409);await fs.access(item.file);
  const current=await preview();
  const responses=await Promise.all([remove(current.token),remove(current.token)]);
  assert.equal(responses.filter(r=>r.status===200).length,1);assert.ok(responses.every(r=>[200,404,409].includes(r.status)));
  await assert.rejects(fs.access(path.join(root,'A')));
  assert.equal(await fs.readFile(path.join(outside,'keep.txt'),'utf8'),'keep me');
  assert.deepEqual((await (await fetch(base+'/api/presentations')).json()).presentations,[]);
  await fs.access(root);
});

test('deletion preserves shared folders, other briefs, and root-level assets',async t=>{
  const root=await library(t);
  await fs.writeFile(path.join(root,'A','Other.md'),'# Other');
  await fs.writeFile(path.join(root,'Root.md'),'# Root');
  await fs.writeFile(path.join(root,'keep.svg'),'<svg/>');
  for(const name of ['A.slides','A.slides.previous','A.slides.staging-old','Other.slides']){
    await fs.mkdir(path.join(root,'A',name));await fs.writeFile(path.join(root,'A',name,'index.html'),'slides');
  }
  const server=createApp({root}).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>server.close());
  const base=`http://127.0.0.1:${server.address().port}`;
  for(const name of ['A','Root']){
    const item=(await scan(root)).find(item=>item.name===name);const url=base+`/api/presentations/${item.id}`;
    const plan=await (await fetch(url+'/deletion')).json();assert.equal(plan.wholeFolder,false);
    assert.equal((await fetch(url,{method:'DELETE',headers:{'X-Presentation-Lab':'1','Content-Type':'application/json'},body:JSON.stringify({token:plan.token})})).status,200);
    await assert.rejects(fs.access(item.file));
  }
  for(const file of ['A/Other.md','A/Other.slides/index.html','A/figure.svg','keep.svg'])await fs.access(path.join(root,file));
  for(const file of ['A/A.slides','A/A.slides.previous','A/A.slides.staging-old'])await assert.rejects(fs.access(path.join(root,file)));
});

test('deletion blocks during builds and rejects a changed folder scope',async t=>{
  const root=await library(t);let release;
  const server=createApp({root,buildFn:async()=>new Promise(r=>release=r)}).listen(0,'127.0.0.1');
  await new Promise(r=>server.once('listening',r));t.after(()=>{release?.();server.close();});
  const [item]=await scan(root);const url=`http://127.0.0.1:${server.address().port}/api/presentations/${item.id}`;
  const headers={'X-Presentation-Lab':'1','Content-Type':'application/json'};
  const plan=await (await fetch(url+'/deletion')).json();
  await fs.mkdir(path.join(root,'A','Nested'));await fs.writeFile(path.join(root,'A','Nested','Nested.md'),'# Nested');
  const remove=()=>fetch(url,{method:'DELETE',headers,body:JSON.stringify({token:plan.token})});
  assert.equal((await remove()).status,409);await fs.access(item.file);
  const updated=await (await fetch(url+'/deletion')).json();assert.equal(updated.wholeFolder,false);
  assert.equal((await fetch(url+'/build',{method:'POST',headers})).status,202);
  const blocked=await remove();assert.equal(blocked.status,409);assert.match((await blocked.json()).error,/builds/);
  await fs.access(item.file);
});

test('build API validates selections and passes provider/model into the job',async t=>{
  const root=await library(t);const captured=[];
  const server=createApp({root,buildFn:async(item,job)=>{captured.push({provider:job.provider,model:job.model,reasoningEffort:job.reasoningEffort});job.status='complete';}}).listen(0,'127.0.0.1');
  await new Promise(r=>server.once('listening',r));t.after(()=>server.close());
  const base=`http://127.0.0.1:${server.address().port}`;const [item]=await scan(root);
  const options=await (await fetch(base+'/api/build-options')).json();
  assert.ok(options.providers.find(p=>p.id==='codex').models.some(m=>m.id==='gpt-6-astra'));
  assert.ok(options.providers.find(p=>p.id==='claude').models.some(m=>m.id==='sonnet'));
  const send=body=>fetch(base+`/api/presentations/${item.id}/build`,{method:'POST',headers:{'X-Presentation-Lab':'1','Content-Type':'application/json'},body:JSON.stringify(body)});
  for(const body of [{provider:'other'},{provider:{}},{model:17},{model:'--flag'},{model:'x\n--flag'},{reasoningEffort:5},{reasoningEffort:'hard'},{provider:'claude',reasoningEffort:'ultra'},{provider:'codex',model:'gpt-6-luna',reasoningEffort:'ultra'}])assert.equal((await send(body)).status,400);
  assert.equal(captured.length,0);
  for(const choice of [{provider:'codex',model:'gpt-6-astra',reasoningEffort:'ultra'},{provider:'claude',model:'sonnet',reasoningEffort:'high'},{provider:'codex',model:'custom-model-v2',reasoningEffort:''}]){
    const response=await send(choice);assert.equal(response.status,202);
    const job=await response.json();assert.equal(job.provider,choice.provider);assert.equal(job.model,choice.model);assert.equal(job.reasoningEffort,choice.reasoningEffort);
    await new Promise(r=>setTimeout(r,10));
    assert.deepEqual(captured.at(-1),choice);
  }
});

test('Codex receives the selected model and records it in build metadata',async t=>{
  const root=await library(t);const [item]=await scan(root);const fixture=path.join(root,'model-codex');
  await fs.writeFile(fixture,`#!/usr/bin/env node
const fs=require('fs'),assert=require('assert/strict'),args=process.argv;
assert.equal(args[args.indexOf('--model')+1],'gpt-6-astra');
assert.equal(args[args.indexOf('--config')+1],'model_reasoning_effort="high"');
console.log(JSON.stringify({type:'thread.started',thread_id:'00000000-0000-4000-8000-000000000001'}));const out=args[args.indexOf('--output-last-message')+1];
process.stdin.resume();process.stdin.on('end',()=>fs.writeFileSync(out,JSON.stringify(${JSON.stringify({files})})));
`,{mode:0o755});
  const job={id:'model',status:'building',log:'',provider:'codex',model:'gpt-6-astra',reasoningEffort:'high'};
  await build(item,job,{command:fixture});assert.equal(job.status,'complete',job.log);
  const meta=JSON.parse(await fs.readFile(path.join(item.output,'build.json'),'utf8'));
  assert.equal(meta.engine,'codex');assert.equal(meta.model,'gpt-6-astra');assert.equal(meta.reasoningEffort,'high');
});

test('Claude receives images and the selected model, publishes structured output, and preserves the deck on errors',async t=>{
  const root=await library(t);const [item]=await scan(root);const fixture=path.join(root,'fake-claude');
  const image=Buffer.from('image fixture');await fs.writeFile(path.join(root,'A/photo.png'),image);
  const prefix=`#!/usr/bin/env node
const assert=require('assert/strict'),args=process.argv;
assert.equal(args[args.indexOf('--model')+1],'sonnet');
assert.equal(args[args.indexOf('--effort')+1],'high');
assert.equal(process.env.CLAUDE_CODE_EFFORT_LEVEL,'high');
assert.equal(args[args.indexOf('--tools')+1],'');
assert.ok(args.includes('--strict-mcp-config'));
let input='';process.stdin.on('data',d=>input+=d);process.stdin.on('end',()=>{
const user=JSON.parse(input);assert.equal(user.message.role,'user');
assert.ok(user.message.content[0].text.includes('Make three slides.'));
const image=user.message.content.find(c=>c.type==='image');assert.equal(image.source.data,'${image.toString('base64')}');
`;
  await fs.writeFile(fixture,prefix+`console.log(JSON.stringify({type:'system',subtype:'init',session_id:'00000000-0000-4000-8000-000000000001'}));
process.stdout.write(JSON.stringify({type:'result',subtype:'success',structured_output:${JSON.stringify({files})}}));
});`,{mode:0o755});
  const job={id:'claude',status:'building',log:'',provider:'claude',model:'sonnet',reasoningEffort:'high'};
  await build(item,job,{command:fixture});assert.equal(job.status,'complete',job.log);
  const meta=JSON.parse(await fs.readFile(path.join(item.output,'build.json'),'utf8'));assert.equal(meta.engine,'claude');assert.equal(meta.model,'sonnet');assert.equal(meta.reasoningEffort,'high');
  const original=await fs.readFile(path.join(item.output,'index.html'),'utf8');
  for(const result of [
    {type:'result',subtype:'error_during_execution',is_error:true,errors:['Authentication required']},
    {type:'result',subtype:'success'},
    {type:'result',subtype:'success',structured_output:{files:[...files,{path:'../escape.js',content:'bad'}]}}
  ]){
    await fs.writeFile(fixture,prefix+`console.log(JSON.stringify(${JSON.stringify(result)}));});`,{mode:0o755});
    const failed={id:'failed',status:'building',log:'',provider:'claude',model:'sonnet',reasoningEffort:'high'};
    await build(item,failed,{command:fixture});assert.equal(failed.status,'failed');assert.equal(await fs.readFile(path.join(item.output,'index.html'),'utf8'),original);
  }
});


test('default reasoning leaves CLI settings untouched and supported levels are validated',()=>{
  assert.equal(resolveBuildOptions().reasoningEffort,'');
  assert.ok(!codexArgs('schema','response','cwd','gpt-6-astra').includes('--config'));
  assert.ok(!claudeArgs({},'sonnet').includes('--effort'));
  for(const reasoningEffort of ['low','medium','high','xhigh','max']){
    for(const provider of ['codex','claude'])assert.equal(resolveBuildOptions({provider,reasoningEffort}).reasoningEffort,reasoningEffort);
  }
  assert.equal(resolveBuildOptions({model:'gpt-6-astra',reasoningEffort:'ultra'}).reasoningEffort,'ultra');
  for(const model of ['gpt-6-luna','gpt-5.6-luna'])assert.throws(()=>resolveBuildOptions({model,reasoningEffort:'ultra'}));
  assert.throws(()=>resolveBuildOptions({provider:'claude',reasoningEffort:'ultra'}));
});

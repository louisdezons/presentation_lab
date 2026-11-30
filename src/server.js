import {saveAsset} from './uploads.js';
import express from 'express';
import {Readable} from 'node:stream';
import {createGunzip, createInflate, createBrotliDecompress} from 'node:zlib';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {scan, assets, publicItem, hash, createPresentation} from './library.js';
import {build} from './builder.js';
import {buildOptions, providerFor, resolveBuildOptions} from './providers.js';
import {deletionPlan, deletePresentation} from './deletion.js';
import {readComments, addComment} from './comments.js';
const run = promisify(execFile);
const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
export function createApp({root = path.resolve(process.env.PRESENTATIONS_DIR || 'examples'), buildFn = build} = {}) {
  const app = express();
  const jobs = new Map();
  const saves = new Set();
  const uploads = new Set();
  const commentSaves = new Set();
  let active = null;
  let deleting = false, mutations = 0;
  app.disable('x-powered-by');
  app.use(express.json({limit:'1mb'}));
  app.use((req, res, next) => {
    res.set('X-Content-Type-Options','nosniff');
    // This is a local app. Reject cross-origin mutations (including DNS rebinding).
    const hostname = req.hostname;
    if (!['localhost','127.0.0.1','::1','[::1]',process.env.APP_HOSTNAME].filter(Boolean).includes(hostname)) return res.status(403).json({error:'Use localhost to access this app.'});
    if (!['GET','HEAD','OPTIONS'].includes(req.method) && (req.get('X-Presentation-Lab') !== '1' || (req.get('origin') && req.get('origin') !== `${req.protocol}://${req.get('host')}`))) return res.status(403).json({error:'Cross-origin request rejected.'});
    if (!['GET','HEAD','OPTIONS'].includes(req.method)) {
      if(deleting) return res.status(409).json({error:'A presentation is being deleted. Please wait.'});
      if(req.method !== 'DELETE') {
        mutations++;
        let released=false;
        const release=()=>{if(!released){released=true;mutations--;}};
        res.once('finish',release);res.once('close',release);
      }
    }
    next();
  });
  const find = async id => {
    const item = (await scan(root)).find(i => i.id === id);
    if (!item) throw Object.assign(new Error('Presentation not found.'), {status:404});
    return item;
  };
  app.get('/api/health', async (req,res) => {
    let accessible = false;
    try {accessible = (await fs.stat(root)).isDirectory();} catch {}
    res.status(accessible ? 200 : 503).json({ok:accessible});
  });
  app.get('/api/build-options', (req,res) => res.json(buildOptions()));
  app.get('/api/status', async (req,res) => {
    const provider = providerFor(req.query.provider || 'codex');
    const command = process.env[provider.binary] || provider.id;
    const status = {root, provider:provider.id, name:provider.name, available:false, codexAvailable:false, authenticated:false};
    try {
      const {stdout} = await run(command,['--version'],{timeout:5000});
      status.available = true;
      status.codexAvailable = provider.id === 'codex';
      status.version = stdout.trim();
      if (provider.id === 'codex') {
        if (process.env.CODEX_API_KEY) status.authenticated = true;
        else {
          const login = await run(command,['login','status'],{timeout:5000});
          status.authenticated = /logged in/i.test(login.stdout + login.stderr);
        }
      } else {
        const login = await run(command,['auth','status'],{timeout:5000});
        status.authenticated = JSON.parse(login.stdout).loggedIn === true;
      }
    } catch { /* Report installation and authentication separately below. */ }
    if (!status.authenticated) status.help = provider.id === 'codex'
      ? 'Install Codex and sign in with codex login, or set CODEX_API_KEY. In Docker, use docker compose run --rm app codex login --device-auth.'
      : 'Install Claude Code and run claude auth login on the machine running this app, or set ANTHROPIC_API_KEY. In Docker, use docker compose run --rm app claude auth login.';
    res.json(status);
  });
  app.get('/api/presentations', async (req,res) => {
    res.json({root, presentations:(await scan(root)).map(item => ({...publicItem(item), job:jobs.get(item.id) ? jobView(jobs.get(item.id)) : null}))});
  });
  app.post('/api/presentations', async (req,res) => {
    const created=await createPresentation(root, req.body?.name);
    res.status(201).json(created);
  });
  app.get('/api/presentations/:id', async (req,res) => {
    const item = await find(req.params.id);
    res.json({...publicItem(item), prompt:item.prompt, comments:await readComments(item.file), assets:await assets(path.dirname(item.file)), job:jobs.get(item.id) ? jobView(jobs.get(item.id)) : null});
  });
  app.post('/api/presentations/:id/comments', async (req,res) => {
    const id = req.params.id;
    if (commentSaves.has(id)) return res.status(409).json({error:'A comment is being saved. Please try again.'});
    commentSaves.add(id);
    try {
      const item = await find(id);
      res.status(201).json({comments:await addComment(item.file, req.body)});
    } finally {commentSaves.delete(id);}
  });
  app.get('/api/presentations/:id/deletion', async (req,res) => {
    const {targets,...plan}=await deletionPlan(root,req.params.id);
    res.json(plan);
  });
  app.delete('/api/presentations/:id', async (req,res) => {
    if(active || mutations || saves.size || uploads.size || commentSaves.size) return res.status(409).json({error:'Wait for builds, saves, and uploads to finish before deleting.'});
    if(typeof req.body?.token !== 'string') return res.status(400).json({error:'Preview and confirm the deletion first.'});
    deleting=true;
    try {
      await deletePresentation(root,req.params.id,req.body.token);
      jobs.delete(req.params.id);
      res.json({ok:true});
    } finally {deleting=false;}
  });
  app.put('/api/presentations/:id', async (req,res) => {
    const {prompt, revision} = req.body || {};
    if (typeof prompt !== 'string' || typeof revision !== 'string') return res.status(400).json({error:'A Markdown string and its revision are required.'});
    const id = req.params.id;
    if (saves.has(id)) return res.status(409).json({error:'A save is already in progress. Please try again.'});
    saves.add(id);
    let temp;
    try {
      const item = await find(id);
      if (hash(item.prompt) !== revision) return res.status(409).json({error:'This file changed on disk. Your draft is preserved. Copy your changes, then reload the file to merge them.'});
      temp = path.join(path.dirname(item.file), `.${path.basename(item.file)}.${crypto.randomUUID()}.tmp`);
      await fs.writeFile(temp, prompt, {flag:'wx',mode:(await fs.stat(item.file)).mode});
      if (hash(await fs.readFile(item.file,'utf8')) !== revision) return res.status(409).json({error:'This file changed on disk while saving. Your draft is preserved.'});
      await fs.rename(temp,item.file);
      res.json({prompt,revision:hash(prompt)});
    } finally {
      saves.delete(id);
      if(temp) await fs.rm(temp,{force:true});
    }
  });
  app.post('/api/presentations/:id/assets', async (req,res) => {
    const id=req.params.id;
    if(active===id) return res.status(409).json({error:'Wait for this presentation to finish building before uploading assets.'});
    if(uploads.has(id)) return res.status(409).json({error:'An upload is already in progress for this presentation.'});
    uploads.add(id);
    try {
      const item=await find(id);
      let name;
      try {name=decodeURIComponent(req.get('X-File-Name') || '');}
      catch {return res.status(400).json({error:'Invalid filename encoding.'});}
      if (!req.is('application/octet-stream'))
        return res.status(415).json({error:'Upload the file as application/octet-stream.'});
      const encoding = (req.get('Content-Encoding') || 'identity').toLowerCase();
      if (encoding === 'identity') {
        res.status(201).json(await saveAsset(item.file, name, req, req.get('Content-Length')));
      } else {
        const decode = new Map([['gzip', createGunzip], ['deflate', createInflate], ['br', createBrotliDecompress]]).get(encoding);
        if (!decode) return res.status(415).json({error:'Unsupported upload encoding.'});
        const decoded = Readable.from(req.iterator({destroyOnReturn: false})).compose(decode());
        try {
          res.status(201).json(await saveAsset(item.file, name, decoded));
        } finally {
          decoded.destroy();
        }
      }
    } finally {
      req.resume();
      uploads.delete(id);
    }
  });
  app.post('/api/presentations/:id/build', async (req,res) => {
    if (commentSaves.has(req.params.id) || saves.has(req.params.id)) return res.status(409).json({error:'Wait for the brief and comments to finish saving before building.'});
    if (uploads.has(req.params.id)) return res.status(409).json({error:'Wait for the asset upload to finish before building.'});
    if (active) return res.status(409).json({error:'Another presentation is building. Please wait for it to finish.'});
    const choice = resolveBuildOptions(req.body || {});
    // Reserve before the asynchronous library scan to prevent simultaneous builds.
    active = req.params.id;
    let item;
    try {item = await find(req.params.id); item.comments = await readComments(item.file);}
    catch (error) {active = null; throw error;}
    if (!item.prompt.trim()) {active = null; return res.status(400).json({error:'This Markdown file is empty. Add a presentation brief first.'});}
    const job = {...choice, id:crypto.randomUUID(), presentationId:item.id, status:'building', startedAt:new Date().toISOString(), log:''};
    jobs.set(item.id, job);
    res.status(202).json(jobView(job));
    Promise.resolve().then(() => buildFn(item,job)).catch(error => {job.status='failed';job.error=error.message;}).finally(() => {active=null;});
  });
  app.post('/api/presentations/:id/cancel', (req,res) => {
    const job = jobs.get(req.params.id);
    if (!job || job.status !== 'building') return res.status(409).json({error:'No active build.'});
    job.cancelled = true;
    job.cancel?.();
    res.json({ok:true});
  });
  app.get('/decks/:id/*file', async (req,res,next) => {
    const item = await find(req.params.id);
    const requested = req.params.file.join('/');
    const target = path.resolve(item.output, requested);
    if (!target.startsWith(item.output + path.sep)) return res.sendStatus(403);
    let real;
    try {real = await fs.realpath(target);} catch {return res.sendStatus(404);}
    const realOutput = await fs.realpath(item.output);
    if (!real.startsWith(realOutput + path.sep)) return res.sendStatus(403);
    // Generated JavaScript runs in an opaque origin and cannot call the build API.
    res.set('Content-Security-Policy', "sandbox allow-scripts allow-modals allow-popups; default-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'none'");
    res.set('Access-Control-Allow-Origin','*');
    res.set('Cache-Control','no-cache');
    res.sendFile(path.relative(realOutput, real), {root:realOutput}, error => {if(error) next(error);});
  });
  const modules = fileURLToPath(new URL('../node_modules/', import.meta.url));
  app.use('/vendor/katex',express.static(path.join(modules,'katex/dist')));
  app.get('/vendor/marked.js',(req,res)=>res.sendFile(path.join(modules,'marked/lib/marked.umd.js')));
  app.get('/vendor/purify.js',(req,res)=>res.sendFile(path.join(modules,'dompurify/dist/purify.min.js')));
  app.use(express.static(publicDir));
  app.use((error,req,res,next) => {
    if(res.headersSent) return next(error);
    if(error.type==='entity.too.large') return res.status(413).json({error:'The request is too large.'});
    res.status(error.status || 500).json({error:error.code === 'ENOENT' ? `Presentation folder unavailable: ${root}` : error.message});
  });
  return app;
}
function jobView({cancel, staged, ...job}) {return job;}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  const server = createApp().listen(port, process.env.HOST || '127.0.0.1', () => console.log(`Presentations Lab is ready at http://localhost:${port}`));
  process.on('SIGTERM', () => server.close(() => process.exit(0)));
}

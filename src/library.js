import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export const hash = text => crypto.createHash('sha256').update(text).digest('hex');
export const idFor = relative => Buffer.from(relative).toString('base64url');
export const ignored = name => name.startsWith('.') || name === 'node_modules' || name.endsWith('.slides') || name.endsWith('.slides.previous') || name.includes('.slides.staging-');
export async function readBuildMetadata(output) {
  try { return JSON.parse(await fs.readFile(path.join(output, 'build.json'), 'utf8')); }
  catch { return null; }
}
export async function scan(root) {
  const items = [];
  async function walk(dir, depth = 0) {
    if (depth > 8) return;
    for (const entry of await fs.readdir(dir, {withFileTypes: true})) {
      if (ignored(entry.name) || entry.isSymbolicLink()) continue;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(file, depth + 1);
      else if (entry.isFile() && /\.md$/i.test(entry.name)) {
        const relative = path.relative(root, file);
        const stem = path.basename(file, path.extname(file));
        const output = path.join(dir, `${stem}.slides`);
        const prompt = await fs.readFile(file, 'utf8');
        const stat = await fs.stat(file);
        const build = await readBuildMetadata(output);
        const ready = await fs.access(path.join(output, 'index.html')).then(() => true, () => false);
        items.push({id: idFor(relative), name: stem, title: prompt.match(/^#\s+(.+)$/m)?.[1] || stem,
          relative, file, output, prompt, updatedAt: stat.mtime.toISOString(), build, ready,
          stale: ready && build?.promptHash !== hash(prompt)});
      }
    }
  }
  await walk(root);
  return items.sort((a, b) => a.relative.localeCompare(b.relative));
}
export async function assets(dir, prefix = '') {
  const result = [];
  for (const entry of await fs.readdir(path.join(dir, prefix), {withFileTypes: true})) {
    if (ignored(entry.name) || entry.isSymbolicLink() || /\.md$/i.test(entry.name)) continue;
    const relative = path.join(prefix, entry.name);
    if (entry.isDirectory()) result.push(...await assets(dir, relative));
    else if (entry.isFile()) result.push(relative);
  }
  return result;
}
export function publicItem(item) {
  const {file, output, prompt, ...rest} = item;
  return {...rest, revision:hash(prompt), previewUrl: item.ready ? `/decks/${item.id}/index.html` : null};
}

export async function createPresentation(root, requestedName) {
  const invalid = message => Object.assign(new Error(message), {status:400});
  if(typeof requestedName!=='string') throw invalid('Enter a presentation name.');
  const name=requestedName.trim().normalize('NFC');
  if(!name || name.length>120 || Buffer.byteLength(name)>180 || /[\\/:*?"<>|\x00-\x1f\x7f]/.test(name) || name.startsWith('.') || name.endsWith('.') || ignored(name) || /\.md$/i.test(name)) {
    throw invalid('Use a name up to 120 characters, without folder separators, reserved characters, a leading dot, or the .md extension.');
  }
  const base=await fs.realpath(root);
  const folder=path.join(base,name);
  try {await fs.mkdir(folder);}
  catch(error) {
    if(error.code==='EEXIST')throw Object.assign(new Error('A file or folder with this name already exists. Choose another name.'),{status:409});
    throw error;
  }
  try {
    await fs.writeFile(path.join(folder,`${name}.md`),`# ${name}\n\nDescribe the presentation you want to create here.\n`,{flag:'wx'});
  } catch(error) {
    // Remove only our empty folder; never delete files another process added.
    await fs.rmdir(folder).catch(()=>{});
    throw error;
  }
  const relative=path.join(name,`${name}.md`);
  return {id:idFor(relative),name,relative};
}

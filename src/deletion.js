import fs from 'node:fs/promises';
import path from 'node:path';
import {hash, scan} from './library.js';
import {commentsPath} from './comments.js';

// Build the same plan for preview and deletion, so changes require a new confirmation.
export async function deletionPlan(root, id) {
  const base = await fs.realpath(root);
  const items = await scan(base);
  const item = items.find(item => item.id === id);
  if (!item) throw Object.assign(new Error('Presentation not found.'), {status:404});
  const folder = path.dirname(item.file);
  if (await fs.realpath(folder) !== folder || (await fs.lstat(item.file)).isSymbolicLink()) {
    throw Object.assign(new Error('The presentation path changed. Refresh the library.'), {status:409});
  }
  const wholeFolder = folder !== base && path.basename(folder) === item.name &&
    !items.some(other => other.id !== id && other.file.startsWith(folder + path.sep));
  const targets = wholeFolder ? [folder] : [item.file, commentsPath(item.file), item.output, `${item.output}.previous`,
    ...(await fs.readdir(folder)).filter(name => name.startsWith(`${item.name}.slides.staging-`)).map(name => path.join(folder,name))];
  const inventory = [];
  async function inspect(file) {
    if (!file.startsWith(base + path.sep)) throw new Error('Cannot delete the library root.');
    let stat;
    try {stat = await fs.lstat(file);} catch(error) {if(error.code==='ENOENT')return;throw error;}
    inventory.push([path.relative(base,file),stat.mode,stat.size,stat.mtimeMs,stat.ino]);
    // Symlinks are removed themselves, never followed.
    if(stat.isDirectory()) for(const name of (await fs.readdir(file)).sort()) await inspect(path.join(file,name));
  }
  for(const target of targets) await inspect(target);
  return {id, name:item.name, wholeFolder, paths:targets.map(file=>path.relative(base,file)),
    token:hash(JSON.stringify([item.prompt,inventory])), targets};
}

export async function deletePresentation(root, id, token) {
  const plan = await deletionPlan(root,id);
  if(token !== plan.token) throw Object.assign(new Error('Files changed since you opened the confirmation. Cancel and try deleting again.'),{status:409});
  for(const target of plan.targets) await fs.rm(target,{recursive:true,force:true});
}

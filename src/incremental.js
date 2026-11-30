import fs from 'node:fs/promises';
import path from 'node:path';

// Read editable deck code, never copied assets, vendor code, or symlink targets.
export async function previousSource(output) {
  let stat;
  try {stat = await fs.lstat(output);} catch (error) {if (error.code === 'ENOENT') return null; throw error;}
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('The existing deck must be a regular directory.');
  const files = [];
  let bytes = 0;
  async function walk(dir, prefix = '') {
    for (const entry of await fs.readdir(dir, {withFileTypes:true})) {
      if (entry.name.startsWith('.') || (!prefix && ['vendor','assets','build.json'].includes(entry.name))) continue;
      const name = prefix + entry.name;
      if (entry.isSymbolicLink()) throw new Error('The existing deck contains a symlink. Remove it before rebuilding.');
      if (entry.isDirectory()) await walk(path.join(dir,entry.name), name + '/');
      else if (/\.(html|css|js|json)$/.test(name)) {
        const file = path.join(dir,entry.name);
        bytes += (await fs.stat(file)).size;
        if (bytes > 2000000 || files.length >= 200) throw new Error('The existing deck is too large for an incremental build (maximum 2 MB of source and 200 files).');
        files.push({path:name, content:await fs.readFile(file,'utf8')});
      }
    }
  }
  await walk(output);
  if (!files.some(file => file.path === 'index.html')) throw new Error('The existing deck is missing index.html. Restore it before rebuilding.');
  let state = {};
  const revision = path.join(output,'.revision.json');
  try {
    if (!(await fs.lstat(revision)).isFile()) throw new Error('Invalid deck revision file.');
    state = JSON.parse(await fs.readFile(revision,'utf8'));
  } catch (error) {if (error.code !== 'ENOENT') throw error;}
  return {files, brief:state.brief ?? null, sessions:state.sessions || {}};
}

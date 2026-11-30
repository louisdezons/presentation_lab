import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const run = promisify(execFile);
const historyName = '.history';
const patchName = /^\d{8}\.diff$/;

async function historyEntries(deck) {
  const dir = path.join(deck, historyName);
  try {
    if (!(await fs.lstat(dir)).isDirectory()) throw new Error('Invalid presentation history directory.');
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const entries = await fs.readdir(dir, {withFileTypes:true});
  if (entries.some(entry => !entry.isFile() || !patchName.test(entry.name))) throw new Error('Unexpected file in presentation history.');
  return entries.map(entry => entry.name).sort();
}

export async function readHistory(deck) {
  const names = await historyEntries(deck);
  let recent = '';
  if (names.length) {
    const latest = await fs.readFile(path.join(deck, historyName, names.at(-1)), 'utf8');
    recent = latest.length > 12000 ? latest.slice(0, 12000) + '\n[patch excerpt ends]' : latest;
  }
  return {names, recent};
}

// Compare two code-only trees. Their names also give git apply its a/ and b/ prefixes.
async function codeDiff(temp, before, after) {
  const work = await fs.mkdtemp(path.join(temp, 'diff-'));
  for (const [side, files] of [['a', before], ['b', after]]) {
    await fs.mkdir(path.join(work, side));
    for (const file of files.filter(file => /\.(html|js)$/.test(file.path))) {
      const target = path.join(work, side, file.path);
      await fs.mkdir(path.dirname(target), {recursive:true});
      await fs.writeFile(target, file.content);
    }
  }
  try {
    await run('git', ['diff', '--no-index', '--no-prefix', '--no-renames', '--no-ext-diff', '--no-textconv', '--no-color', '--text', '--', 'a', 'b'], {cwd:work, maxBuffer:32 * 1024 * 1024});
    return '';
  } catch (error) {
    if (error.code === 1 && error.stdout.startsWith('diff --git ')) return error.stdout;
    throw error;
  }
}

export async function writeHistory({deck, output, temp, history, baseline, legacy, files, builtAt}) {
  const dest = path.join(output, historyName);
  await fs.mkdir(dest);
  for (const name of history.names) await fs.copyFile(path.join(deck, historyName, name), path.join(dest, name));
  let number = Number.parseInt(history.names.at(-1) || '0', 10);
  async function record(label, before, after) {
    const diff = await codeDiff(temp, before, after);
    const filename = String(++number).padStart(8, '0') + '.diff';
    await fs.writeFile(path.join(dest, filename), label + '\n\n' + (diff || 'No HTML or JavaScript changes.\n'));
  }
  if (!number && baseline) {
    if (legacy) await record('Imported previous deck', [], legacy.files);
    await record('Imported current deck', legacy?.files || [], baseline.files);
  }
  await record('Built ' + builtAt, baseline?.files || [], files);
}

import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {hash} from './library.js';

const run = promisify(execFile);

// PDF viewers do not work inside the deck sandbox. Package ordinary images and
// provide extracted text to the generator without giving it filesystem access.
export async function preparePdfAssets(output, names, job, execute = run) {
  const documents = [];
  let totalPages = 0;
  for (const name of names.filter(name => /\.pdf$/i.test(name))) {
    if (job.cancelled) throw new Error('Build cancelled.');
    const file = path.join(output, 'assets', name);
    const controller = new AbortController();
    job.cancel = () => controller.abort();
    const options = {signal:controller.signal, timeout:120000, maxBuffer:4 * 1024 * 1024, env:{...process.env, LC_ALL:'C'}};
    try {
      const {stdout:info} = await execute('pdfinfo', [file], options);
      const count = Number(info.match(/^Pages:\s+(\d+)/m)?.[1]);
      if (!count || count > 40 || totalPages + count > 100) throw new Error('PDF limit is 40 pages per file and 100 pages per build. Supply a shorter excerpt.');
      totalPages += count;
      const directory = `vendor/pdf/${hash(name).slice(0,16)}`;
      await fs.mkdir(path.join(output, directory), {recursive:true});
      await execute('pdftoppm', ['-png', '-scale-to', '2000', file, path.join(output, directory, 'page')], options);
      if (job.cancelled) throw new Error('Build cancelled.');
      const pages = (await fs.readdir(path.join(output, directory)))
        .filter(name => /^page-\d+\.png$/.test(name))
        .sort((a,b) => a.localeCompare(b, 'en', {numeric:true}))
        .map((name, index) => ({page:index + 1, path:`${directory}/${name}`}));
      if (pages.length !== count) throw new Error('Not all PDF pages were rendered.');
      const {stdout:text} = await execute('pdftotext', ['-layout', file, '-'], options);
      documents.push({source:name, original:`assets/${name}`, pages, text:text.slice(0,80000), truncated:text.length > 80000});
      job.log = (job.log + `Prepared ${name}: ${count} PDF page(s).\n`).slice(-60000);
    } catch (error) {
      if (job.cancelled) throw new Error('Build cancelled.');
      if (error.code === 'ENOENT') throw new Error('PDF assets require Poppler (pdfinfo, pdftoppm, pdftotext). Rebuild the Docker image or install Poppler locally.');
      throw new Error(`Could not prepare ${name}: ${error.message}`);
    } finally {
      delete job.cancel;
    }
  }
  return documents;
}

export async function validateAssetReferences(output, files) {
  for (const file of files.filter(file => /\.html$/i.test(file.path))) {
    if (/<(?:object|embed|iframe)\b[^>]*(?:application\/pdf|\.pdf(?:[?#"'\s>]))/i.test(file.content) || /<img\b[^>]*(?:src|data-src)=["'][^"']*\.pdf(?:[?#"'])/i.test(file.content)) {
      throw new Error('Generated slides embed a PDF. Use the supplied PDF page images instead.');
    }
    for (const match of file.content.matchAll(/\b(?:src|href|data-src|data-background-image)\s*=\s*["']([^"']+)["']/gi)) {
      const url = match[1].replace(/&amp;/g, '&').split(/[?#]/)[0];
      if (/^(?:[a-z]+:|\/\/|\/)/i.test(url)) continue;
      const relative = decodeURIComponent(url);
      const target = path.resolve(output, path.dirname(file.path), relative);
      const packaged = path.relative(output, target).split(path.sep).join('/');
      if (!/^(assets|vendor\/pdf)\//.test(packaged)) continue;
      if (!(await fs.stat(target).catch(() => null))?.isFile()) throw new Error(`Generated slides reference a missing asset: ${match[1]}`);
    }
  }
}

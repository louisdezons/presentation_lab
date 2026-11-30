import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {assetLimit} from '../public/asset-types.js';

function invalid(message, status = 400) {
  return Object.assign(new Error(message), {status});
}

export async function saveAsset(markdownFile, name, stream, contentLength) {
  if (typeof name !== 'string' || !name || name.startsWith('.') || /[\\/\x00-\x1f\x7f]/.test(name) || Buffer.byteLength(name) > 200 || name.trim() !== name)
    throw invalid('Choose a filename without folders, leading dots, or control characters (maximum 200 bytes).');
  const limit = assetLimit(name);
  const tooLarge = () => invalid(`This file must be ${limit.label} or smaller.`, 413);
  if (Number(contentLength) > limit.bytes) throw tooLarge();

  const parent = await fs.realpath(path.dirname(markdownFile));
  const folder = path.join(parent, 'assets');
  try {
    await fs.mkdir(folder);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  if (!(await fs.lstat(folder)).isDirectory())
    throw invalid('The assets path must be a regular folder beside the Markdown file.', 409);

  let bytes = 0;
  async function* checkedChunks() {
    for await (const chunk of stream.iterator({destroyOnReturn: false})) {
      bytes += chunk.length;
      if (bytes > limit.bytes) throw tooLarge();
      yield chunk;
    }
    if (!bytes) throw invalid('The uploaded file is empty.');
  }

  // Keep partial uploads out of library scans, including those of sibling briefs.
  const temp = path.join(folder, `.upload-${randomUUID()}`);
  const handle = await fs.open(temp, 'wx');
  try {
    try {
      await handle.writeFile(checkedChunks());
    } finally {
      await handle.close();
    }
    const extension = path.extname(name);
    const stem = path.basename(name, extension);
    for (let suffix = 1; suffix <= 1000; suffix++) {
      const filename = suffix === 1 ? name : `${stem} (${suffix})${extension}`;
      const dest = path.join(folder, filename);
      let reservation;
      try {
        reservation = await fs.open(dest, 'wx');
      } catch (error) {
        if (error.code === 'EEXIST') continue;
        throw error;
      }
      try {
        await reservation.close();
        await fs.rename(temp, dest);
      } catch (error) {
        await fs.rm(dest, {force: true});
        throw error;
      }
      return {name: filename, path: `assets/${filename}`, bytes, renamed: filename !== name};
    }
    throw invalid('Too many files with this name. Rename the file and try again.', 409);
  } finally {
    await fs.rm(temp, {force: true});
  }
}

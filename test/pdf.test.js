import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {preparePdfAssets, validateAssetReferences} from '../src/pdf.js';

async function output(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lab-pdf-test-'));
  t.after(() => fs.rm(dir, {recursive:true, force:true}));
  await fs.mkdir(path.join(dir, 'assets/assets'), {recursive:true});
  return dir;
}

test('PDF preparation supplies ordered page images and text with exact nested asset paths', async t => {
  const dir = await output(t);
  const source = 'assets/paper with spaces.pdf';
  const calls = [];
  const execute = async (command, args) => {
    calls.push([command, args]);
    if (command === 'pdfinfo') return {stdout:'Pages: 12\n'};
    if (command === 'pdftotext') return {stdout:'Table 1\nMethod  Success\nOurs    97.5\n'};
    for (let i = 1; i <= 12; i++) await fs.writeFile(`${args.at(-1)}-${i}.png`, 'rendered page');
    return {stdout:''};
  };
  const [pdf] = await preparePdfAssets(dir, [source, 'photo.png'], {log:''}, execute);
  assert.equal(pdf.original, `assets/${source}`);
  assert.equal(pdf.pages.length, 12);
  assert.match(pdf.pages[9].path, /page-10\.png$/);
  assert.match(pdf.text, /Ours    97\.5/);
  assert.equal(calls[0][1][0], path.join(dir, 'assets', source));
  for (const page of pdf.pages) await fs.access(path.join(dir, page.path));
  await validateAssetReferences(dir, [{path:'index.html',content:`<img src="${pdf.pages[0].path}">`}]);
});

test('PDF preparation reports unavailable tools, corrupt files, limits and cancellation', async t => {
  const dir = await output(t);
  await assert.rejects(preparePdfAssets(dir, ['bad.pdf'], {log:''}, async () => {throw Object.assign(new Error('missing'), {code:'ENOENT'});}), /require Poppler/);
  await assert.rejects(preparePdfAssets(dir, ['bad.pdf'], {log:''}, async () => {throw new Error('Invalid PDF');}), /Could not prepare bad.pdf: Invalid PDF/);
  await assert.rejects(preparePdfAssets(dir, ['long.pdf'], {log:''}, async () => ({stdout:'Pages: 41\n'})), /40 pages/);
  await assert.rejects(preparePdfAssets(dir, ['paper.pdf'], {log:'',cancelled:true}), /cancelled/);
});

test('HTML validation catches the phd_day missing prefix and PDF embeds while allowing original links', async t => {
  const dir = await output(t);
  await fs.writeFile(path.join(dir, 'assets/assets/figure.pdf'), 'original');
  const check = content => validateAssetReferences(dir, [{path:'index.html', content}]);
  await check('<a href="assets/assets/figure.pdf">Original</a>');
  await assert.rejects(check('<a href="assets/figure.pdf">Original</a>'), /missing asset/);
  for (const tag of ['<object data="assets/assets/figure.pdf#page=1"></object>', '<embed src="assets/assets/figure.pdf">', '<iframe src="assets/assets/figure.pdf"></iframe>', '<img src="assets/assets/figure.pdf">']) {
    await assert.rejects(check(tag), /embed a PDF/);
  }
  await fs.writeFile(path.join(dir, 'assets/assets/figure & result.png'), 'image');
  await check('<img data-src="assets/assets/figure%20%26%20result.png">');
});

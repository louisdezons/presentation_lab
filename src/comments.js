import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const commentsPath = file => path.join(path.dirname(file), `.${path.basename(file)}.comments.json`);
export async function readComments(file) {
  let handle;
  try {
    handle = await fs.open(commentsPath(file), constants.O_RDONLY | constants.O_NOFOLLOW);
    const comments = JSON.parse(await handle.readFile('utf8'));
    if (!Array.isArray(comments) || comments.some(c => typeof c.id !== 'string' || typeof c.text !== 'string' || typeof c.createdAt !== 'string')) throw new Error('Invalid presentation comments file.');
    return comments;
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  } finally {await handle?.close();}
}

export async function addComment(file, {id, text} = {}) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{16,80}$/.test(id) || typeof text !== 'string' || !text.trim() || text.length > 8000) {
    throw Object.assign(new Error('Enter a comment between 1 and 8,000 characters with a valid message ID.'), {status:400});
  }
  const comments = await readComments(file);
  const existing = comments.find(c => c.id === id);
  if (existing) {
    if (existing.text !== text.trim()) throw Object.assign(new Error('This comment ID is already in use.'), {status:409});
    return comments; // A retry after a lost response must not duplicate the comment.
  }
  if (comments.length >= 500 || Buffer.byteLength(JSON.stringify(comments)) + Buffer.byteLength(text) > 1000000) {
    throw Object.assign(new Error('This presentation has reached its comment history limit.'), {status:400});
  }
  comments.push({id, text:text.trim(), createdAt:new Date().toISOString()});
  const target = commentsPath(file), temp = `${target}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.writeFile(temp, JSON.stringify(comments, null, 2), {flag:'wx'});
    await fs.rename(temp, target);
  } finally {await fs.rm(temp, {force:true});}
  return comments;
}

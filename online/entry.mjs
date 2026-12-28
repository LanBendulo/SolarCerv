/* Connects the online version to Vercel: private Blob storage, the shared cache, background work and Google Gemini. */
import { get, put, BlobPreconditionFailedError } from '@vercel/blob';
import { getCache, waitUntil } from '@vercel/functions';
import site from './site.js';
import sol from './sol.js';

const store = {
  async get(name) {
    const r = await get(name, { access: 'private', useCache: false });
    return r && r.statusCode === 200 ? { body: Buffer.from(await new Response(r.stream).arrayBuffer()), tag: r.blob.etag } : null;
  },
  async put(name, body, tag) {
    try {
      return (await put(name, body, { access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/octet-stream', ...(tag ? { ifMatch: tag } : {}) })).etag;
    } catch (e) { if (e instanceof BlobPreconditionFailedError) e.conflict = true; throw e; }
  }
};
const cache = { get: async k => getCache().get(k), set: async (k, v, ttl) => getCache().set(k, v, { ttl }) };
/* Without a key Sol's buttons still work, and typed questions say they are not switched on. */
const ai = process.env.GEMINI_API_KEY ? sol.gemini(process.env.GEMINI_API_KEY.trim()) : undefined;

export const { handle, keep, watch } = site.createSite({ env: process.env, store, cache, later: waitUntil, ai, log: m => console.error(m) });

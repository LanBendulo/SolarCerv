/* Connects the online version to Vercel: private Blob storage, the shared cache, background work and the AI Gateway. */
import Anthropic from '@anthropic-ai/sdk';
import { getVercelOidcToken } from '@vercel/oidc';
import { get, put, BlobPreconditionFailedError } from '@vercel/blob';
import { getCache, waitUntil } from '@vercel/functions';
import site from './site.js';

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
/* Vercel's AI Gateway knows this project by its own short-lived token, so there is no AI key to keep. */
const ai = async params => new Anthropic({ apiKey: await getVercelOidcToken(), baseURL: 'https://ai-gateway.vercel.sh', timeout: 60000, maxRetries: 1 }).messages.create(params);

export const { handle, keep } = site.createSite({ env: process.env, store, cache, later: waitUntil, ai, log: m => console.error(m) });

/* Where uploaded photos are kept: a folder on disk (your own computer, or a host with a persistent disk),
   or a Vercel Blob store, for a host that has no disk of its own. Everything else sees the same few
   methods. Photo names are always the ones images.js makes: a random id, a width and ".webp". */
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { AppError } from './errors.js';

export const PHOTO_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-(480|768|1200|1920)\.webp$/;
const FOLDER = 'uploads';
const A_YEAR = 365 * 24 * 3600;

/** a folder on disk. The web server hands the files out itself (see routes/site.js). */
export function diskStorage(dir) {
  return {
    kind: 'disk',
    dir,
    prepare: () => fs.mkdir(dir, { recursive: true }),
    async put(name, buffer) {
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, name), buffer);
    },
    async remove(names) {
      for (const name of names) await fs.rm(path.join(dir, name), { force: true });
    },
  };
}

/* A Vercel Blob store (public). `open` fetches a photo from it, so that photos keep the shop's own
   address, /uploads/..., and the page's security rules need no other site named in them. */
export function blobStorage(token, { blob, fetch = globalThis.fetch } = {}) {
  // the Blob package is loaded when it is first needed, so the shop starts even where it cannot be loaded
  let sdk = blob ? Promise.resolve(blob) : null;
  const loadBlob = () => (sdk ??= import('@vercel/blob'));
  let base = null; // https://<store>.public.blob.vercel-storage.com/, learned from the first answer
  const pathname = (name) => `${FOLDER}/${name}`;
  const learn = (url, name) => {
    if (url.endsWith(pathname(name))) base = url.slice(0, url.length - pathname(name).length);
  };
  return {
    kind: 'blob',
    prepare: async () => {},
    async put(name, buffer) {
      const stored = await (await loadBlob()).put(pathname(name), buffer, {
        access: 'public',
        token,
        contentType: 'image/webp',
        addRandomSuffix: false,
        cacheControlMaxAge: A_YEAR,
      });
      learn(stored.url, name);
    },
    async remove(names) {
      if (names.length) await (await loadBlob()).del(names.map(pathname), { token });
    },
    /** the photo as { stream, size }, or null if there is no such photo */
    async open(name) {
      if (!PHOTO_NAME.test(name)) return null;
      let url = base && base + pathname(name);
      if (!url) {
        const sdk = await loadBlob();
        try {
          url = (await sdk.head(pathname(name), { token })).url;
        } catch (err) {
          if (err instanceof sdk.BlobNotFoundError) return null;
          throw err;
        }
        learn(url, name);
      }
      const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(8000) });
      if (res.status === 404) return null;
      if (!res.ok || !res.body) throw new Error(`The photo store answered ${res.status}.`);
      return { stream: Readable.fromWeb(res.body), size: Number(res.headers.get('content-length')) || null };
    },
  };
}

/** a live host with no photo store set up: the shop works, and an upload says what is missing */
export const missingStorage = {
  kind: 'missing',
  prepare: async () => {},
  put() {
    throw new AppError(503, 'PHOTOS_UNAVAILABLE', 'Photo uploads are not set up yet. In Vercel, add a Blob store to this project (Storage tab).');
  },
  remove: async () => {},
  open: async () => null,
};

/** the storage for this setup: Blob when its token is set, a folder on disk otherwise (and none on Vercel without Blob) */
export function chooseStorage(env) {
  if (env.storage) return env.storage;
  if (env.blobToken) return blobStorage(env.blobToken);
  return env.vercel ? missingStorage : diskStorage(env.uploadDir);
}

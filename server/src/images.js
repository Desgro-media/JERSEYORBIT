/* Turns an uploaded photo into the two WebP sizes the storefront uses. */
import crypto from 'node:crypto';
import { invalid } from './errors.js';

const PHOTO_SIZES = { small: 480, large: 1200, quality: 82 };
// the home page banner is shown much bigger, and often has words in it
export const BANNER_SIZES = { small: 768, large: 1920, quality: 86 };
const MAX_PIXELS = 60e6; // stops a tiny file that expands into a huge image
const UPLOAD_NAME = /^uploads\/([0-9a-f-]{36}-(?:480|768|1200|1920)\.webp)$/;

/* sharp has a native part. It is loaded when the first photo is processed, not when the server starts, so a
   host where it cannot load still runs the shop, and only a photo upload says why it failed.
   Only the JPEG, PNG and WebP decoders may run. Otherwise a file posing as a photo (SVG, TIFF, GIF…)
   is opened by its own decoder before it can be refused, and a flaw in any of those could be reached. */
let loading;
const loadSharp = () =>
  (loading ??= import('sharp').then(
    ({ default: sharp }) => {
      sharp.block({ operation: ['VipsForeignLoad'] });
      sharp.unblock({ operation: ['VipsForeignLoadJpeg', 'VipsForeignLoadPng', 'VipsForeignLoadWebp'] });
      return sharp;
    },
    (err) => {
      loading = undefined; // try again on the next photo
      throw err;
    }
  ));

/** `storage` is where the photos go (see storage.js) */
export async function saveImage(buffer, storage, { quality, ...sizes } = PHOTO_SIZES) {
  const sharp = await loadSharp();
  const open = () => sharp(buffer, { limitInputPixels: MAX_PIXELS });
  const bad = () => invalid('That file isn’t a photo we can read. Use a JPG, PNG or WebP image.');

  let meta;
  try {
    meta = await open().metadata();
  } catch {
    throw bad();
  }
  // trust the decoded content, not the file name or the type the browser claims
  if (!['jpeg', 'png', 'webp'].includes(meta.format)) throw bad();

  const id = crypto.randomUUID();
  const files = Object.fromEntries(Object.entries(sizes).map(([key, width]) => [key, `${id}-${width}.webp`]));
  // encode everything first, so a file that cannot be read stores nothing
  const encoded = {};
  try {
    for (const [key, width] of Object.entries(sizes)) {
      // rotate() applies the camera's orientation; re-encoding drops EXIF data, including location
      encoded[key] = await open().rotate().resize({ width, withoutEnlargement: true }).webp({ quality }).toBuffer();
    }
  } catch {
    throw bad();
  }
  try {
    for (const key of Object.keys(sizes)) await storage.put(files[key], encoded[key]);
  } catch (err) {
    await removeImageFiles(Object.values(files).map((f) => `uploads/${f}`), storage);
    throw err;
  }
  const sideways = (meta.orientation || 1) >= 5;
  return {
    width: sideways ? meta.height : meta.width,
    height: sideways ? meta.width : meta.height,
    small: `uploads/${files.small}`,
    large: `uploads/${files.large}`,
  };
}

/* Only ever deletes files this server created; the photos committed with the website are left alone.
   It never fails: it runs after the change that made the files unused has been saved, and a photo left
   behind by a store that could not be reached costs nothing. */
export async function removeImageFiles(urls, storage) {
  const names = urls.map((url) => UPLOAD_NAME.exec(url)?.[1]).filter(Boolean);
  if (names.length) await storage.remove(names).catch(() => {});
}

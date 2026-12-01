/* Turns an uploaded photo into the two WebP sizes the storefront uses. */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { invalid } from './errors.js';

const PHOTO_SIZES = { small: 480, large: 1200, quality: 82 };
// the home page banner is shown much bigger, and often has words in it
export const BANNER_SIZES = { small: 768, large: 1920, quality: 86 };
const MAX_PIXELS = 60e6; // stops a tiny file that expands into a huge image
const UPLOAD_NAME = /^uploads\/([0-9a-f-]{36}-(?:480|768|1200|1920)\.webp)$/;

/* Only the JPEG, PNG and WebP decoders may run. Otherwise a file posing as a photo (SVG, TIFF, GIF…)
   is opened by its own decoder before it can be refused, and a flaw in any of those could be reached. */
sharp.block({ operation: ['VipsForeignLoad'] });
sharp.unblock({ operation: ['VipsForeignLoadJpeg', 'VipsForeignLoadPng', 'VipsForeignLoadWebp'] });

export async function saveImage(buffer, uploadDir, { quality, ...sizes } = PHOTO_SIZES) {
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

  await fs.mkdir(uploadDir, { recursive: true });
  const id = crypto.randomUUID();
  const files = Object.fromEntries(Object.entries(sizes).map(([key, width]) => [key, `${id}-${width}.webp`]));
  try {
    for (const [key, width] of Object.entries(sizes)) {
      // rotate() applies the camera's orientation; re-encoding drops EXIF data, including location
      await open().rotate().resize({ width, withoutEnlargement: true }).webp({ quality }).toFile(path.join(uploadDir, files[key]));
    }
  } catch {
    await removeImageFiles(Object.values(files).map((f) => `uploads/${f}`), uploadDir);
    throw bad();
  }
  const sideways = (meta.orientation || 1) >= 5;
  return {
    width: sideways ? meta.height : meta.width,
    height: sideways ? meta.width : meta.height,
    small: `uploads/${files.small}`,
    large: `uploads/${files.large}`,
  };
}

/** only ever deletes files this server created; the photos committed with the website are left alone */
export async function removeImageFiles(urls, uploadDir) {
  for (const url of urls) {
    const m = UPLOAD_NAME.exec(url);
    if (m) await fs.rm(path.join(uploadDir, m[1]), { force: true });
  }
}

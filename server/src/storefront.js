/* The home page banner and the catalog thumbnails. The banner is a list of pictures: with the
   slideshow off the shop shows only the first, and the others are kept for later. A picture place
   holds either nothing (the website's own banner, or an "automatic" thumbnail) or a reference:
   { kind: 'upload' | 'product', id }. The banner takes uploads only. References are looked up each
   time the catalog is built, so a deleted photo, or a hidden product, falls back by itself. */
import { record } from './audit.js';
import { invalid, notFound } from './errors.js';
import { deleteSetting, readSetting, writeSetting } from './settings.js';
import { shopConfig, storefrontCode } from './storefront-data.js';

const LOCK = 727204; // one storefront change at a time, so unused uploads are worked out correctly
export const MAX_PICTURES = 6;
const PHOTO_PAGE = 24;

const keyOf = (ref) => `${ref.kind}:${ref.id}`;
const tidy = (text) => String(text || '').replace(/\s+/g, ' ').trim();

/* The saved banner is { slideshow, pictures: [{ image: a reference or null, alt, collection }] }.
   The slideshow of product photos that came before it saved `slides`, and counts as nothing saved. */
const savedBanner = (value) => (Array.isArray(value?.pictures) ? value : null);

/** the banner in config.js, as the admin screen shows it before anything is saved */
const websiteBanner = () => {
  const { alt, collection } = shopConfig().hero;
  return { slideshow: false, pictures: [{ image: null, alt, collection }] };
};

/** what each reference points at: the photo, or why it cannot be shown */
export async function resolvePhotos(q, refs) {
  const ids = (kind) => refs.filter((r) => r?.kind === kind).map((r) => r.id);
  const found = new Map();
  const photo = (r) => ({ s: r.url_small, l: r.url_large, w: r.width, h: r.height });
  for (const r of (await q.query('SELECT * FROM site_images WHERE id = ANY($1::bigint[])', [ids('upload')])).rows) found.set(`upload:${r.id}`, photo(r));
  const products = await q.query(
    `SELECT i.*, p.handle, p.title, p.is_published FROM product_images i JOIN products p ON p.id = i.product_id WHERE i.id = ANY($1::bigint[])`,
    [ids('product')]
  );
  for (const r of products.rows) {
    found.set(`product:${r.id}`, r.is_published ? { ...photo(r), p: r.handle, t: r.title } : { ...photo(r), problem: 'hidden', t: r.title });
  }
  for (const ref of refs) if (ref && !found.has(keyOf(ref))) found.set(keyOf(ref), { problem: 'gone' });
  return found;
}

// every banner picture counts as used, shown or not, so switching the slideshow off deletes nothing
const savedRefs = (banner, thumbnails) => [...(banner?.pictures || []).map((p) => p.image), ...Object.values(thumbnails?.images || {})].filter(Boolean);

/* ---------- what the shop receives ---------- */

export async function storefrontFeed(db) {
  const banner = savedBanner((await readSetting(db, 'hero')).value);
  const thumbnails = (await readSetting(db, 'thumbnails')).value;
  const found = await resolvePhotos(db, savedRefs(banner, thumbnails));
  const shown = (ref) => {
    const photo = ref && found.get(keyOf(ref));
    return photo && !photo.problem ? photo : null;
  };
  const feed = {
    categoryImages: Object.fromEntries(
      Object.entries(thumbnails?.images || {})
        .map(([key, ref]) => [key, shown(ref)])
        .filter(([, photo]) => photo)
    ),
  };
  // the shop gets only what it shows. Without a saved banner, or if its pictures have gone, it uses config.js's
  if (banner) {
    const pictures = (banner.slideshow ? banner.pictures : banner.pictures.slice(0, 1))
      .map((p) => ({ image: p.image ? shown(p.image) : shopConfig().hero.image, alt: p.alt, collection: p.collection }))
      .filter((p) => p.image);
    if (pictures.length) feed.hero = { pictures };
  }
  return feed;
}

/* ---------- what the admin screen shows ---------- */

/* Every category, built-in and the admin's own. `inShop` says whether the shop knows it: the
   built-in ones, and own collections switched on for the menu. A banner pointing anywhere
   else would silently open "All products". */
async function allCategories(db) {
  const fixed = shopConfig().categories;
  const known = new Set(fixed.map((c) => c.key));
  const own = (await db.query('SELECT key, title, in_menu AS "inShop" FROM collections ORDER BY lower(title), key')).rows.filter((r) => !known.has(r.key));
  return [...fixed.map((c) => ({ key: c.key, title: c.title, inShop: true })), ...own];
}

/** `catalog` is the shop's catalog without any of these choices, to work out the automatic photos */
export async function storefrontState(db, catalog) {
  const hero = await readSetting(db, 'hero');
  const thumbnails = await readSetting(db, 'thumbnails');
  const saved = savedBanner(hero.value);
  const banner = saved || websiteBanner();
  const found = await resolvePhotos(db, savedRefs(banner, thumbnails.value));
  const categories = await allCategories(db);
  const targets = new Set(categories.filter((c) => c.inShop).map((c) => c.key));
  // the website's own code picks the automatic photos, so the preview matches the shop
  const site = storefrontCode(catalog);
  const small = (img) => (img ? img.s : null);

  const usable = (ref) => {
    const photo = ref && found.get(keyOf(ref));
    return photo && !photo.problem ? photo : null;
  };
  const place = (ref, automatic) => ({
    ref: ref || null,
    preview: usable(ref)?.s || automatic,
    automatic,
    problem: ref && !usable(ref) ? found.get(keyOf(ref)).problem : null,
    from: usable(ref)?.t || null,
  });
  /** one banner picture, ready to show on the admin screen */
  const picture = ({ image, alt, collection }) => {
    const upload = usable(image);
    return {
      image: upload ? image : null, // null: the website's own picture
      preview: (upload || shopConfig().hero.image).l,
      alt,
      collection,
      // the collection was deleted, or taken out of the shop menu, since the banner was saved
      targetLost: !targets.has(collection),
    };
  };

  return {
    hero: { version: hero.version, custom: !!saved, slideshow: banner.slideshow, pictures: banner.pictures.map(picture) },
    maxPictures: MAX_PICTURES,
    thumbnails: categories.map((c) => {
      const ref = thumbnails.value?.images?.[c.key] || null;
      const listed = site.cfg.categories.some((x) => x.key === c.key);
      return { key: c.key, title: c.title, ...place(ref, listed ? small(site.catImage(c.key)) : null) };
    }),
    categories,
  };
}

/** published products' photos, for "Choose from products" */
export async function listProductPhotos(db, { q, page = 1 }) {
  const params = [];
  const add = (value) => `$${params.push(value)}`;
  const search = q ? `AND p.title ILIKE ${add(`%${q.replace(/[\\%_]/g, '\\$&')}%`)}` : '';
  const from = `FROM product_images i JOIN products p ON p.id = i.product_id WHERE p.is_published ${search}`;
  const total = (await db.query(`SELECT count(*) AS n ${from}`, params)).rows[0].n;
  const { rows } = await db.query(
    `SELECT i.id, i.url_small, p.title ${from} ORDER BY p.sort_order, p.id, i.position, i.id LIMIT ${add(PHOTO_PAGE)} OFFSET ${add((page - 1) * PHOTO_PAGE)}`,
    params
  );
  return { total, page, pageSize: PHOTO_PAGE, photos: rows.map((r) => ({ id: r.id, small: r.url_small, title: r.title })) };
}

/* ---------- changing things ---------- */

export async function addSiteImage(db, image) {
  const { rows } = await db.query('INSERT INTO site_images (width, height, url_small, url_large) VALUES ($1, $2, $3, $4) RETURNING id', [
    image.width, image.height, image.small, image.large,
  ]);
  return { id: rows[0].id, small: image.small, large: image.large, width: image.width, height: image.height };
}

const usedUploads = async (c) => {
  const banner = savedBanner((await readSetting(c, 'hero')).value);
  const thumbnails = (await readSetting(c, 'thumbnails')).value;
  return new Set(savedRefs(banner, thumbnails).filter((r) => r.kind === 'upload').map((r) => r.id));
};

/* Runs `change`, then deletes uploads it stopped using, and uploads never saved for a day.
   Returns the files to delete once the transaction is saved. */
export async function cleaningUploads(c, change) {
  await c.query('SELECT pg_advisory_xact_lock($1)', [LOCK]);
  const before = await usedUploads(c);
  await change();
  const after = await usedUploads(c);
  const dropped = [...before].filter((id) => !after.has(id));
  const { rows } = await c.query(
    `DELETE FROM site_images WHERE id = ANY($1::bigint[]) OR (created_at < now() - interval '1 day' AND NOT (id = ANY($2::bigint[])))
     RETURNING url_small, url_large`,
    [dropped, [...after]]
  );
  return rows.flatMap((r) => [r.url_small, r.url_large]);
}

async function assertPhotosExist(c, refs) {
  const found = await resolvePhotos(c, refs);
  if (refs.some((ref) => ref && found.get(keyOf(ref)).problem === 'gone')) {
    throw invalid('One of the chosen photos no longer exists. Choose it again.');
  }
}

export async function saveHero(db, input, by) {
  const targets = new Set((await allCategories(db)).filter((c) => c.inShop).map((c) => c.key));
  const pictures = input.pictures.map((p, i) => {
    const picture = { image: p.image ? { kind: 'upload', id: p.image.id } : null, alt: tidy(p.alt), collection: p.collection };
    const which = input.pictures.length > 1 ? `Picture ${i + 1}` : 'The banner';
    if (!picture.alt) throw invalid(`${which} needs a description, for people who can’t see it.`);
    if (!targets.has(picture.collection)) {
      throw invalid(`${which} must open a collection that is in the shop menu. Choose another, or switch on “In shop menu” in Collections.`);
    }
    return picture;
  });
  const banner = { slideshow: input.slideshow, pictures };

  const removed = await db.tx((c) =>
    cleaningUploads(c, async () => {
      await assertPhotosExist(c, pictures.map((p) => p.image).filter(Boolean));
      await writeSetting(c, 'hero', banner, input.version);
      const count = pictures.length === 1 ? '1 picture' : `${pictures.length} pictures`;
      await record(c, by, 'storefront.banner', { summary: `Saved the home page banner: ${count}, slideshow ${banner.slideshow ? 'on' : 'off'}` });
    })
  );
  return { removed };
}

/** back to the banner in config.js */
export async function resetHero(db, version, by) {
  const removed = await db.tx((c) =>
    cleaningUploads(c, async () => {
      await deleteSetting(c, 'hero', version);
      await record(c, by, 'storefront.banner', { summary: 'Put the home page banner back to the website’s own' });
    })
  );
  return { removed };
}

async function setThumbnail(c, key, photo) {
  const { value, version } = await readSetting(c, 'thumbnails', { lock: true });
  const images = { ...(value?.images || {}) };
  if (photo) images[key] = { kind: photo.kind, id: photo.id };
  else delete images[key];
  await writeSetting(c, 'thumbnails', { images }, version);
}

export async function saveThumbnail(db, key, photo, by) {
  const category = (await allCategories(db)).find((c) => c.key === key);
  if (!category) throw notFound('Category');
  const removed = await db.tx((c) =>
    cleaningUploads(c, async () => {
      if (photo) await assertPhotosExist(c, [photo]);
      await setThumbnail(c, key, photo);
      await record(c, by, 'storefront.thumbnail', {
        target: `collection:${key}`,
        summary: `Category thumbnail for “${category.title}”: ${photo ? 'new photo chosen' : 'back to automatic'}`,
      });
    })
  );
  return { removed };
}

/** drop the thumbnail of a collection being deleted. Call inside its transaction. */
export const forgetThumbnail = (c, key) =>
  cleaningUploads(c, async () => {
    if ((await readSetting(c, 'thumbnails')).value?.images?.[key]) await setThumbnail(c, key, null);
  });

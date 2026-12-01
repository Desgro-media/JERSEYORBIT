/* The home page: its banner (one picture, or a slideshow), and the thumbnail of every catalog category. */
import { $, $$, api, busy, esc, options, photoSrc, tag, toast, unsaved, view } from './lib.js';
import { pickProductPhoto, uploadSitePhoto } from './picker.js';

const PROBLEMS = { hidden: 'That product is hidden, so the automatic photo shows instead.', gone: 'That photo was deleted, so the automatic photo shows instead.' };
const source = (ref) => (!ref ? tag('hidden', 'Automatic') : tag('confirmed', ref.kind === 'upload' ? 'Your upload' : 'From a product'));
const tools = (place) => `<span class="row">
  <button type="button" class="btn btn--outline btn--xs" data-thumb="upload">Upload</button>
  <button type="button" class="btn btn--outline btn--xs" data-thumb="pick">Choose from products</button>
  ${place.ref ? '<button type="button" class="btn btn--outline btn--xs" data-thumb="auto">Automatic</button>' : ''}
</span>`;
const problem = (place) => (place.problem ? `<span class="small error-text">${PROBLEMS[place.problem]}</span>` : '');

/** asks for a new thumbnail. Returns its reference, or null if the admin changed their mind. */
async function choosePhoto(action, button) {
  if (action === 'pick') {
    const photo = await pickProductPhoto();
    return photo && { kind: 'product', id: photo.id };
  }
  const photo = await uploadSitePhoto(() => (button.textContent = 'Uploading…'));
  return photo && { kind: 'upload', id: photo.id };
}

/** things worth knowing about a new banner picture before saving it */
function pictureAdvice({ width, height }) {
  const advice = ['Check its description, then press Save banner.'];
  if (width < 1200) advice.push(`It is only ${width} pixels wide, so it may look blurry on a computer.`);
  if (width / height < 1.2) advice.push('It isn’t a wide picture. It is shown whole, so computers will show empty space at its sides.');
  return advice.join(' ');
}

export default async function storefront(draw) {
  let data = await api('GET', '/storefront');
  let banner; // what is on screen, saved or not
  const reset = () => (banner = { slideshow: data.hero.slideshow, pictures: data.hero.pictures.map((p) => ({ ...p })) });
  reset();

  const inShop = (key) => data.categories.some((c) => c.key === key && c.inShop);
  /** what tapping a picture may open: collections the shop knows, plus its current choice if lost */
  const targets = (key) => {
    const known = data.categories.filter((c) => c.inShop).map((c) => [c.key, c.title]);
    if (inShop(key)) return known;
    const lost = data.categories.find((c) => c.key === key);
    return [[key, lost ? `${lost.title} (not in the shop menu)` : `${key} (deleted)`], ...known];
  };

  const pictureHtml = (p, i) => {
    const many = banner.pictures.length > 1;
    const name = many ? `Picture ${i + 1}` : 'The banner picture';
    return `<div class="banner-picture" role="group" aria-label="${name}" data-picture="${i}">
      ${
        many
          ? `<div class="banner-picture__head">
              <span class="row"><h3>Picture ${i + 1}</h3>${i && !banner.slideshow ? tag('hidden', 'Not shown while the slideshow is off') : ''}</span>
              <span class="row">
                <button type="button" class="btn btn--outline btn--xs" data-move="-1" aria-label="Move picture ${i + 1} earlier"${i ? '' : ' disabled'}>▲</button>
                <button type="button" class="btn btn--outline btn--xs" data-move="1" aria-label="Move picture ${i + 1} later"${i < banner.pictures.length - 1 ? '' : ' disabled'}>▼</button>
                <button type="button" class="btn btn--danger btn--xs" data-remove aria-label="Remove picture ${i + 1}">Remove</button>
              </span>
            </div>`
          : ''
      }
      <figure>
        <img src="${esc(photoSrc(p.preview))}" alt="${name}">
        <figcaption class="row">${p.image ? tag('confirmed', 'Your upload') : tag('hidden', 'Website’s own picture')}<button type="button" class="btn btn--outline btn--sm" data-replace>Upload a new picture</button></figcaption>
        ${p.advice ? `<p class="note" role="status">${esc(p.advice)}</p>` : ''}
      </figure>
      <div class="stack">
        ${inShop(p.collection) ? '' : '<p class="note">Tapping this picture points to a collection that was deleted or taken out of the shop menu. Choose another one, then save.</p>'}
        <label class="field">Describe the picture<textarea data-f="alt" maxlength="200" rows="4">${esc(p.alt)}</textarea></label>
        <p class="small muted">Read out to people who can’t see the picture, and used by search engines. Include the words in the picture.</p>
        <label class="field">Tapping it opens<select data-f="collection">${options(targets(p.collection), p.collection)}</select></label>
      </div>
    </div>`;
  };

  const thumbHtml = (t) => `<figure class="thumb-tile" data-key="${esc(t.key)}">
    ${t.preview ? `<img src="${esc(photoSrc(t.preview))}" alt="" loading="lazy">` : '<span class="slot__empty">Not in the shop menu yet</span>'}
    <figcaption><b>${esc(t.title)}</b>${source(t.ref)}${problem(t)}${tools(t)}</figcaption>
  </figure>`;

  const drawn = draw(
    'Storefront',
    `<div class="head"><h1>Storefront</h1><a class="btn btn--outline" href="/index.html" target="_blank" rel="noopener">View home page</a></div>
    <section class="card"><h2>Home page banner</h2>
      <p class="small muted">The large picture at the top of the home page. Pictures are always shown whole, so nothing is cut off. Wide ones of about 1536 × 1024 pixels look best, all the same shape for a slideshow. Words inside a picture look small on phones, so keep them large.</p>
      <label class="check"><input type="checkbox" data-slideshow> <b>Slideshow</b></label>
      <p class="small muted" role="status" data-slideshow-help></p>
      <div data-pictures></div>
      <div class="row"><button type="button" class="btn btn--outline btn--sm" data-add>Add a picture for the slideshow</button></div>
    </section>
    <div class="savebar">
      <button type="button" class="btn btn--outline btn--sm" data-defaults>Use the website’s own banner</button>
      <span class="small muted" role="status" data-status></span>
      <button type="button" class="btn" data-save>Save banner</button>
    </div>
    <section class="card"><h2>Category thumbnails</h2>
      <p class="small muted">The picture for each category in the Category menu and on the home page. Changes here save at once.</p>
      <div class="thumbs" data-thumbs></div>
    </section>`
  );
  if (!drawn) return;

  const list = $('[data-pictures]', view);
  const thumbs = $('[data-thumbs]', view);
  const status = $('[data-status]', view);
  const slideshowBox = $('[data-slideshow]', view);
  const addButton = $('[data-add]', view);
  const defaultsButton = $('[data-defaults]', view);

  const paintHelp = () => {
    const count = banner.pictures.length;
    $('[data-slideshow-help]', view).textContent = !banner.slideshow
      ? `Off: the home page shows ${count > 1 ? 'only the first picture. The others are kept here for later.' : 'this one picture.'}`
      : count > 1
        ? 'On: the pictures take turns in this order, about every 6 seconds.'
        : 'On, but there is only one picture, so nothing moves yet. Add another one.';
  };
  const paintBanner = () => {
    slideshowBox.checked = banner.slideshow;
    list.innerHTML = banner.pictures.map(pictureHtml).join('');
    addButton.disabled = banner.pictures.length >= data.maxPictures;
    defaultsButton.hidden = !data.hero.custom;
    paintHelp();
  };
  const paintThumbs = () => (thumbs.innerHTML = data.thumbnails.map(thumbHtml).join(''));
  const touch = () => {
    unsaved.dirty = true;
    status.textContent = 'Unsaved changes to the banner';
  };
  const redraw = () => {
    paintBanner();
    touch();
  };
  paintBanner();
  paintThumbs();

  slideshowBox.addEventListener('change', () => {
    banner.slideshow = slideshowBox.checked;
    redraw();
  });

  // typing only updates what is held, without redrawing, so the cursor stays where it is
  list.addEventListener('input', (e) => {
    const field = e.target.dataset.f;
    if (!field) return;
    banner.pictures[Number(e.target.closest('[data-picture]').dataset.picture)][field] = e.target.value;
    touch();
  });

  /** asks for a picture and uploads it at banner size. `done` gets what to show. */
  const uploadPicture = (button, done) => {
    const label = button.textContent;
    busy(button, async () => {
      const photo = await uploadSitePhoto(() => (button.textContent = 'Uploading…'), '/site-images/banner');
      if (photo && list.isConnected) done({ image: { kind: 'upload', id: photo.id }, preview: photo.large, advice: pictureAdvice(photo) });
    }).finally(() => {
      button.textContent = label;
      addButton.disabled = banner.pictures.length >= data.maxPictures;
    });
  };

  list.addEventListener('click', (e) => {
    const box = e.target.closest('[data-picture]');
    if (!box) return;
    const i = Number(box.dataset.picture);
    const picture = banner.pictures[i];
    const move = e.target.closest('[data-move]');
    const replace = e.target.closest('[data-replace]');
    if (move) {
      const to = i + Number(move.dataset.move);
      [banner.pictures[i], banner.pictures[to]] = [banner.pictures[to], banner.pictures[i]];
      redraw();
    } else if (e.target.closest('[data-remove]')) {
      banner.pictures.splice(i, 1);
      redraw();
    } else if (replace) {
      uploadPicture(replace, (uploaded) => {
        Object.assign(picture, uploaded);
        redraw();
      });
    }
  });

  addButton.addEventListener('click', () =>
    uploadPicture(addButton, (uploaded) => {
      banner.pictures.push({ ...uploaded, alt: '', collection: 'all' });
      redraw();
      $('[data-picture]:last-child [data-f=alt]', list).focus();
    })
  );

  /** show what the server now has */
  const accept = (next, message) => {
    data = next;
    reset();
    unsaved.dirty = false;
    status.textContent = '';
    paintBanner();
    paintThumbs();
    toast(message);
  };

  $('[data-save]', view).addEventListener('click', (e) =>
    busy(e.currentTarget, async () => {
      const body = {
        version: data.hero.version,
        slideshow: banner.slideshow,
        pictures: banner.pictures.map(({ image, alt, collection }) => ({ image, alt, collection })),
      };
      accept(await api('PUT', '/storefront/hero', body), 'Banner saved. The home page is updated.');
    })
  );
  defaultsButton.addEventListener('click', (e) => {
    if (!confirm('Go back to the website’s own banner? Your uploaded banner pictures are removed and the slideshow is switched off.')) return;
    busy(e.currentTarget, async () => accept(await api('DELETE', `/storefront/hero?version=${data.hero.version}`), 'The website’s own banner is back.'));
  });

  thumbs.addEventListener('click', (e) => {
    const button = e.target.closest('[data-thumb]');
    if (!button) return;
    const key = button.closest('[data-key]').dataset.key;
    const label = button.textContent;
    busy(button, async () => {
      let ref = null;
      if (button.dataset.thumb !== 'auto') {
        ref = await choosePhoto(button.dataset.thumb, button);
        if (!ref) return;
      }
      const next = await api('PUT', `/storefront/thumbnails/${encodeURIComponent(key)}`, { photo: ref });
      // only the thumbnails are redrawn, so unsaved banner changes stay
      data = { ...data, thumbnails: next.thumbnails };
      paintThumbs();
      toast('Thumbnail saved. The website is updated.');
      $$('[data-key]', thumbs)
        .find((t) => t.dataset.key === key)
        ?.querySelector('button')
        ?.focus();
    }).finally(() => (button.textContent = label));
  });
}

/* Jersey Orbit — home page */
(function () {
  'use strict';
  const JO = window.JO,
    CFG = JO.cfg,
    ic = JO.ic,
    esc = JO.esc,
    $ = JO.$,
    $$ = JO.$$,
    money = JO.money;
  const main = $('#main');

  /* ---------- hero ---------- */
  // what the admin panel saved, or the one picture in config.js. More than one picture makes a slideshow.
  const pictures = (JO.data.hero && JO.data.hero.pictures) || [CFG.hero];
  const sliding = pictures.length > 1;
  const heroPicture = (picture, i) => {
    const photo = picture.image;
    return `<a class="hero__banner" href="${JO.url.shop(picture.collection)}"${sliding && i ? ' tabindex="-1"' : ''}>
        <img src="${esc(photo.l)}" srcset="${esc(photo.s)} ${Math.min(768, photo.w)}w, ${esc(photo.l)} ${Math.min(1920, photo.w)}w" sizes="(min-width: 1320px) 1290px, 100vw" width="${Number(photo.w)}" height="${Number(photo.h)}" alt="${esc(picture.alt)}" ${i ? 'loading="lazy"' : 'fetchpriority="high"'} decoding="async">
      </a>`;
  };
  const slideshowHtml = () => `
      <div class="hero__stage">${pictures
        .map((picture, i) => `<div class="hero__slide${i ? '' : ' is-active'}" role="group" aria-roledescription="slide" aria-label="${i + 1} of ${pictures.length}"${i ? ' aria-hidden="true"' : ''}>${heroPicture(picture, i)}</div>`)
        .join('')}</div>
      <div class="hero__ui">
        <button class="hero__arrow" type="button" data-hero="-1" aria-label="Previous picture">${ic('chevL')}</button>
        <div class="hero__dots" role="group" aria-label="Choose picture">${pictures.map((picture, i) => `<button class="hero__dot${i ? '' : ' is-active'}" type="button" aria-label="Picture ${i + 1}" aria-current="${!i}" data-dot="${i}"></button>`).join('')}</div>
        <button class="hero__arrow" type="button" data-hero="1" aria-label="Next picture">${ic('chevR')}</button>
      </div>`;
  const heroHtml = `
    <section class="hero${sliding ? ' hero--slides' : ''}" aria-label="Featured"${sliding ? ' aria-roledescription="carousel"' : ''}>
      <h1 class="sr-only">Jersey Orbit: your world of football</h1>
      ${sliding ? slideshowHtml() : heroPicture(pictures[0], 0)}
    </section>`;

  /* ---------- category tiles ---------- */
  const tilesHtml = `
    <section class="section section--tight" aria-labelledby="cat-t">
      <div class="wrap">
        <div class="sec-head"><div><h2 id="cat-t">Shop by category</h2></div><a class="link-arrow" href="shop.html">View all ${ic('arrow')}</a></div>
        <div class="tiles">
          ${CFG.categories
            .map((c, i) => {
              const im = JO.catImage(c.key);
              return `<a class="tile" href="${JO.url.shop(c.key)}" data-reveal style="--i:${i % 6}">
                <div class="tile__img">${im ? JO.imgTag(im, { widths: [260, 400, 560], sizes: '(min-width:1100px) 17vw, (min-width:700px) 25vw, 33vw', alt: c.title }) : ''}<span class="tile__count pill">${JO.catCount(c.key)}</span></div>
                <span class="tile__name">${esc(c.title)}</span>
              </a>`;
            })
            .join('')}
        </div>
      </div>
    </section>`;

  /* ---------- product rails ---------- */
  const railSection = (id, title, sub, key, n, extraCls = '') => {
    const list = JO.catProducts(key, n);
    if (!list.length) return '';
    return `
    <section class="section section--tight ${extraCls}" aria-labelledby="${id}">
      <div class="wrap">
        <div class="sec-head"><div><h2 id="${id}">${esc(title)}</h2>${sub ? `<p>${esc(sub)}</p>` : ''}</div>
          <div class="sec-head__r">${JO.railNav()}<a class="link-arrow" href="${JO.url.shop(key)}">View all ${ic('arrow')}</a></div></div>
        ${JO.rail(list.map((p, i) => JO.card(p, { reveal: false, sizes: JO.RAIL_SIZES })).join(''))}
      </div>
    </section>`;
  };

  const bandItems = ['New season', 'Retro classics', 'World Cup 2026', 'Embroidery', 'Fast delivery', 'Limited stock'];
  const bandHtml = (() => {
    const one = bandItems.map((t) => `<span class="band__item"><span>${esc(t)}</span><i></i></span>`).join('');
    return `<div class="band" aria-hidden="true"><div class="band__track">${one.repeat(2)}${one.repeat(2)}</div></div>`;
  })();

  /* ---------- surprise jersey ---------- */
  const W = CFG.wildcard;
  // The admin panel sets whether it takes orders, the price and the places per day. Without the order
  // server (plain static hosting) it shows as "coming soon".
  const WS = JO.data.wildcard || { state: 'soon', dailyLimit: W && W.dailyLimit };
  const wildHtml =
    W && WS.state !== 'off'
      ? `
    <section class="wild" aria-labelledby="wild-t">
      <div class="wild__art"><img src="${W.image}" alt="An open gift box with a surprise jersey rising out of it" width="600" height="500" loading="lazy" decoding="async"></div>
      <div class="wild__copy" data-reveal>
        <p class="eyebrow">${esc(W.name)}</p>
        <h2 id="wild-t">${esc(W.title)}</h2>
        <p>One <strong>random jersey</strong> inside. We pick the kit, you enjoy the surprise. Limited to <strong>${esc(WS.dailyLimit)} customer${WS.dailyLimit === 1 ? '' : 's'} a day</strong>!</p>
        ${WS.state === 'open' ? `<p class="wild__status" data-wild-status role="status"><b>${money(WS.price)}</b> · one per person per day</p>` : ''}
        <button class="btn" type="button" data-wild>${esc(W.button)} ${ic('arrow')}</button>
      </div>
    </section>`
      : '';

  const retroPicks =JO.catProducts('retro', 20).filter((p) => p.i[0].w / p.i[0].h < 0.8).slice(2, 4);
  const bannerHtml = `
    <section class="section section--tight">
      <div class="wrap">
        <div class="banner" data-reveal>
          <div class="banner__copy">
            <p class="eyebrow" style="color:var(--lime)">Retro &amp; classic</p>
            <h2>Looking for <em>retro</em> classics?</h2>
            <p>${JO.catCount('retro')} vintage-inspired shirts — from the golden eras of Milan, Madrid, Brazil, Argentina and more.</p>
            <a class="btn btn--lime" href="${JO.url.shop('retro')}">Shop retro ${ic('arrow')}</a>
          </div>
          <div class="banner__media" aria-hidden="true">${retroPicks.map((p) => `<div>${JO.imgTag(p.i[0], { widths: [300, 450], sizes: '22vw', alt: '' })}</div>`).join('')}</div>
        </div>
      </div>
    </section>`;

  const uspsHtml = `
    <section class="section section--tight" aria-label="Why Jersey Orbit">
      <div class="wrap"><div class="usps">
        <div class="usp" data-reveal style="--i:0"><div class="usp__ic">${ic('sparkle')}</div><h3>Premium quality</h3><p>Dot-knit fabric and detailed stitching — made to look as good in the street as on the pitch.</p></div>
        <div class="usp" data-reveal style="--i:1"><div class="usp__ic">${ic('truck')}</div><h3>Fast delivery</h3><p>Kerala in 2–5 days, rest of India in 5–9 days. Dispatched within 24 hours.</p></div>
        <div class="usp" data-reveal style="--i:2"><div class="usp__ic">${ic('bag')}</div><h3>Easy ordering</h3><p>${JO.data.payOnline ? 'Pick your jerseys, add your address, then pay online or order on WhatsApp.' : 'Pick your jerseys, add your address and send the order to us on WhatsApp.'}</p></div>
        <div class="usp" data-reveal style="--i:3"><div class="usp__ic">${ic('whatsapp')}</div><h3>Real human support</h3><p>Questions about size or stock? Chat with us on WhatsApp — we’re happy to help.</p></div>
      </div></div>
    </section>`;

  const reviewsHtml = `
    <section class="section section--soft" aria-labelledby="rev-t">
      <div class="wrap">
        <div class="sec-head"><div><h2 id="rev-t">What our customers say</h2><p>Real messages from our WhatsApp and Instagram chats, plus Google reviews.</p></div><div class="sec-head__r">${JO.railNav()}<a class="link-arrow" href="reviews.html">All reviews ${ic('arrow')}</a></div></div>
        ${JO.rail(CFG.chatReviews.map(JO.chatCard).join('') + CFG.reviews.map((r, i) => (r.slider ? JO.revSlide(r, i) : '')).join(''), 'rail--chats')}
      </div>
    </section>`;

  const storyHtml = `
    <section class="section">
      <div class="wrap story">
        <div data-reveal><p class="eyebrow">About Jersey Orbit</p><h2>The centre of your <em>football</em> universe.</h2></div>
        <div data-reveal style="--i:1">
          <p>Football isn’t just a game. It’s the 90th-minute winner, the roar of the stadium, the badge over your heart. We believe the kit you wear should match the passion you feel.</p>
          <p>Based in Kerala — a land where football is a religion — we bring you jerseys that look and feel professional, delivered fast across India.</p>
          <div class="hero__cta"><a class="btn" href="about.html">Our story ${ic('arrow')}</a><a class="btn btn--outline" href="${CFG.contact.instagram}" target="_blank" rel="noopener">${ic('instagram')} ${esc(CFG.contact.instagramHandle)}</a></div>
        </div>
      </div>
    </section>`;

  main.innerHTML =
    heroHtml +
    tilesHtml +
    railSection('nd-t', 'New drops', 'Fresh in — grab your size before it’s gone.', 'new-drops', 12) +
    wildHtml +
    bandHtml +
    railSection('kit-t', '2026/27 kits', 'The new season’s home, away & third shirts.', '2026-27', 12) +
    bannerHtml +
    railSection('emb-t', 'The embroidery edit', 'Stitched crests and details, premium finish.', 'embroidery', 12) +
    uspsHtml +
    reviewsHtml +
    storyHtml +
    JO.newsBand();

  if (matchMedia('(max-width:699px)').matches) {
    const usps = $('.usps');
    usps.tabIndex = 0;
    usps.setAttribute('role', 'group');
    usps.setAttribute('aria-label', 'Why shop with us, swipe sideways');
  }
  JO.initRails(main);
  JO.reveal(main);
  JO.markLoaded(main);

  const wildBtn = $('[data-wild]');
  if (wildBtn && WS.state === 'open') {
    wildBtn.addEventListener('click', () => (location.href = 'checkout.html?wildcard=1'));
    // today's places left, asked from the server; if it can't answer, the checkout checks again
    JO.getJson('api/wildcard').then((live) => {
      if (!live) return;
      const status = $('[data-wild-status]');
      const closed = live.state !== 'open' ? 'Not taking orders right now.' : !live.left ? 'All of today’s wildcards are gone. Come back tomorrow!' : !live.sizes.length ? 'No surprise jerseys are available right now.' : '';
      if (closed) {
        status.textContent = closed;
        wildBtn.disabled = true;
        return;
      }
      status.innerHTML = `<b>${money(live.price)}</b> + ${live.shipping ? `${money(live.shipping)} shipping` : 'free shipping'} · <b>${esc(live.left)} of ${esc(live.dailyLimit)}</b> left today · one per person`;
    });
  } else if (wildBtn) wildBtn.addEventListener('click', () => JO.toast(`${W.name} ordering opens soon`, 'sparkle'));

  /* ---------- hero slideshow ---------- */
  const hero = $('.hero--slides');
  if (hero) {
    const slides = $$('.hero__slide', hero),
      dots = $$('.hero__dot', hero);
    // for people who ask for less motion, it only moves when they press something
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let cur = 0;
    const go = (i) => {
      cur = (i + slides.length) % slides.length;
      slides.forEach((s, k) => {
        const on = k === cur;
        s.classList.toggle('is-active', on);
        s.setAttribute('aria-hidden', String(!on));
        $('a', s).tabIndex = on ? 0 : -1;
      });
      dots.forEach((d, k) => {
        d.classList.remove('is-active');
        void d.offsetWidth; // restart the progress animation
        d.classList.toggle('is-active', k === cur);
        d.setAttribute('aria-current', String(k === cur));
      });
    };
    // the active dot filling up is the timer, so pausing the animation pauses the slideshow
    if (!reduced) hero.addEventListener('animationend', (e) => e.target.classList.contains('hero__dot') && e.target.classList.contains('is-active') && go(cur + 1));
    hero.addEventListener('click', (e) => {
      const a = e.target.closest('[data-hero]'),
        d = e.target.closest('[data-dot]');
      if (a) go(cur + Number(a.dataset.hero));
      else if (d) go(Number(d.dataset.dot));
    });
    const pause = (v) => hero.classList.toggle('is-paused', v);
    hero.addEventListener('pointerenter', () => pause(true));
    hero.addEventListener('pointerleave', () => pause(false));
    hero.addEventListener('focusin', () => pause(true));
    hero.addEventListener('focusout', () => pause(false));
    document.addEventListener('visibilitychange', () => pause(document.hidden));
    // swipe
    let x0 = null,
      y0 = 0;
    hero.addEventListener('touchstart', (e) => ((x0 = e.touches[0].clientX), (y0 = e.touches[0].clientY)), { passive: true });
    hero.addEventListener('touchend', (e) => {
      if (x0 == null) return;
      const dx = e.changedTouches[0].clientX - x0,
        dy = e.changedTouches[0].clientY - y0;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) go(cur + (dx < 0 ? 1 : -1));
      x0 = null;
    }, { passive: true });
  }
})();

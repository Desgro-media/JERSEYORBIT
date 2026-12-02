/* Policy text: the simple way the owner writes a policy in the admin panel, and how it is shown on the page.
   The shop's policy page and the admin panel's preview both use this file, so what the owner sees is what customers see.

     ## A heading
     A paragraph. A new line inside it starts a new line on the page.
     - A list item
     **bold words**    [link text](https://example.com)

   Nothing typed here can become HTML or a script: the text is only ever added to the page as text. A link is made only
   for an https:// address, a mailto: address, a tel: number or one of the shop's own pages (for example track);
   anything else is shown exactly as it was typed. */
(() => {
  // one of the shop's own pages: track, track.html, policies/privacy, product/<name>, with an optional ?query and #part
  const SHOP_PAGE = /^[a-z0-9-]+(\.html)?(\/(?!\.)[a-z0-9._-]+)?(\?[\w=&.%-]*)?(#[\w-]*)?$/i;
  const safeLink = (href) =>
    /^https:\/\/[^\s<>"']+$/i.test(href) || /^mailto:[^\s<>"',;@]+@[^\s<>"',;@]+$/i.test(href) || /^tel:\+?\d{5,15}$/.test(href) || SHOP_PAGE.test(href);

  /** one line of text as pieces: { text }, { text, bold: true } or { text, href } */
  function inline(text) {
    const pieces = [];
    const marks = /\*\*([^*\n]+?)\*\*|\[([^\]\n]+?)\]\(([^)\s]+)\)/g;
    let last = 0;
    let found;
    while ((found = marks.exec(text))) {
      if (found.index > last) pieces.push({ text: text.slice(last, found.index) });
      if (found[1] !== undefined) pieces.push({ text: found[1], bold: true });
      else if (safeLink(found[3])) pieces.push({ text: found[2], href: found[3] });
      else pieces.push({ text: found[0] }); // a link to anywhere else stays as typed
      last = marks.lastIndex;
    }
    if (last < text.length) pieces.push({ text: text.slice(last) });
    return pieces;
  }

  /** the text as blocks: { type: 'h', pieces }, { type: 'p', lines: [pieces] } and { type: 'ul', items: [pieces] } */
  function parse(source) {
    const blocks = [];
    let paragraph = null;
    let list = null;
    for (const raw of String(source || '').replace(/\r\n?/g, '\n').split('\n')) {
      const line = raw.trim();
      let match;
      if (!line) {
        paragraph = list = null;
      } else if ((match = /^##\s+(.+)$/.exec(line))) {
        paragraph = list = null;
        blocks.push({ type: 'h', pieces: inline(match[1]) });
      } else if ((match = /^-\s+(.+)$/.exec(line))) {
        paragraph = null;
        if (!list) blocks.push((list = { type: 'ul', items: [] }));
        list.items.push(inline(match[1]));
      } else {
        list = null;
        if (!paragraph) blocks.push((paragraph = { type: 'p', lines: [] }));
        paragraph.lines.push(inline(line));
      }
    }
    return blocks;
  }

  /** the text as page elements, built with the browser's own text methods (never as HTML) */
  function render(source, doc = document) {
    const fragment = doc.createDocumentFragment();
    const fill = (parent, pieces) => {
      for (const piece of pieces) {
        if (piece.href) {
          const a = doc.createElement('a');
          a.textContent = piece.text;
          a.setAttribute('href', piece.href);
          if (/^https:/i.test(piece.href)) {
            a.setAttribute('target', '_blank');
            a.setAttribute('rel', 'noopener');
          }
          parent.appendChild(a);
        } else if (piece.bold) {
          const b = doc.createElement('b');
          b.textContent = piece.text;
          parent.appendChild(b);
        } else {
          parent.appendChild(doc.createTextNode(piece.text));
        }
      }
    };
    for (const block of parse(source)) {
      if (block.type === 'h') {
        const h = doc.createElement('h3');
        fill(h, block.pieces);
        fragment.appendChild(h);
      } else if (block.type === 'ul') {
        const ul = doc.createElement('ul');
        for (const item of block.items) {
          const li = doc.createElement('li');
          fill(li, item);
          ul.appendChild(li);
        }
        fragment.appendChild(ul);
      } else {
        const p = doc.createElement('p');
        block.lines.forEach((pieces, i) => {
          if (i) p.appendChild(doc.createElement('br'));
          fill(p, pieces);
        });
        fragment.appendChild(p);
      }
    }
    return fragment;
  }

  window.JO_POLICY_TEXT = { parse, render };
})();

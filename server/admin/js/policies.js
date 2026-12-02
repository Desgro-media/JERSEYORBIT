/* The shop's policies: shipping, return & refund, privacy and terms. The owner reads and edits the text here, and
   customers see it in the shop's footer links. Everyone signed in can read; only an owner can change them. */
import { $, api, busy, esc, isOwner, tag, toast, unsaved, view } from './lib.js';
import { titled } from './help.js';

const dateOf = (day) => new Date(`${day}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
const liveUrl = (key) => `/policies.html?p=${encodeURIComponent(key)}`;

function list(data, canEdit) {
  return `<div class="head">${titled('h1', 'Policies', 'policies')}</div>
  <p class="muted">The Shipping, Return &amp; Refund, Privacy and Terms pages in your shop’s footer. They start with the original text we wrote from how your shop works. ${canEdit ? 'Change any of them here whenever your rules change.' : 'Only an owner can change them.'}</p>
  <div class="card table-wrap"><table>
    <thead><tr><th>Policy</th><th>Text</th><th>Last updated</th><th></th></tr></thead>
    <tbody>${data.policies
      .map(
        (p) => `<tr><td><b>${esc(p.title)}</b></td>
          <td>${p.edited ? tag('confirmed', 'Edited by you') : tag('hidden', 'Original')}</td>
          <td class="nowrap">${esc(dateOf(p.updated))}</td>
          <td class="nowrap"><a class="btn btn--outline btn--xs" href="#/policies/${esc(p.key)}">${canEdit ? 'Edit' : 'Read'}</a> <a class="small" href="${liveUrl(p.key)}" target="_blank" rel="noopener">View on website</a></td></tr>`
      )
      .join('')}</tbody>
  </table></div>
  <section class="card small"><h2>Good to know</h2>
    <ul>
      <li>A policy is a promise to your customers. Check any change carefully, and have a legal adviser look at the privacy policy and terms if you can.</li>
      <li>The shipping fee, free-shipping offer and delivery days are also written in the shop’s settings. If you change those, change the Shipping Policy text here too.</li>
      <li>Customers see a saved change within a minute. “Restore the original text” undoes all your edits to one policy.</li>
    </ul>
  </section>`;
}

const HOW_TO = `<details class="card"><summary>How to write it</summary>
  <div class="small stack">
    <p>Write it as plain text. A few marks make it look right:</p>
    <table><tbody>
      <tr><td><code>## A heading</code></td><td>A section heading.</td></tr>
      <tr><td>An empty line</td><td>Starts a new paragraph. A new line inside a paragraph starts a new line on the page.</td></tr>
      <tr><td><code>- An item</code></td><td>A bullet point. Put each one on its own line.</td></tr>
      <tr><td><code>**important words**</code></td><td>Bold.</td></tr>
      <tr><td><code>[words to click](https://example.com)</code></td><td>A link. It can go to an https:// address, a <code>mailto:</code> email address, a <code>tel:</code> phone number, or a page of your shop such as <code>track.html</code>. Any other kind of link is shown as typed.</td></tr>
    </tbody></table>
    <p>Nothing else is needed: anything you type is shown as text, so it can’t break the page. The box on the right shows how it will look.</p>
  </div>
</details>`;

function editor(data, p, canEdit) {
  const locked = canEdit ? '' : ' readonly';
  return `<div class="head">${titled('h1', p.title, 'policies')}
    <span class="row"><a class="btn btn--outline" href="#/policies">All policies</a> <a class="btn btn--outline" href="${liveUrl(p.key)}" target="_blank" rel="noopener">View on website</a></span></div>
  ${canEdit ? '' : '<p class="note">Only an owner can change policies. You can read the text and the preview.</p>'}
  <p class="muted small">${p.edited ? `Edited by you · last updated ${esc(dateOf(p.updated))}` : `Original text · last updated ${esc(dateOf(p.updated))}`}. The date shown to customers changes when you save.</p>
  <form data-policy novalidate>
    <div class="policy-edit">
      <section class="card"><label class="field">Text
        <textarea class="policy-text" name="text" spellcheck="true" aria-describedby="policy-count"${locked}>${esc(p.text)}</textarea></label>
        <p class="small muted" id="policy-count" data-count></p>
        ${
          canEdit
            ? `<div class="row"><button class="btn" type="submit">Save</button>${p.edited ? '<button type="button" class="btn btn--outline" data-restore>Restore the original text</button>' : ''}</div>`
            : ''
        }
      </section>
      <section class="card"><h2>Preview</h2><div class="policy-preview" data-preview aria-live="polite"></div></section>
    </div>
  </form>
  ${HOW_TO}`;
}

export default async function policies(draw, params, key) {
  let data = await api('GET', '/policies');
  const canEdit = isOwner();
  const current = () => data.policies.find((p) => p.key === key);

  if (!key || !current()) {
    if (!draw('Policies', list(data, canEdit))) return;
    return;
  }

  const paint = () => {
    const p = current();
    if (!draw(p.title, editor(data, p, canEdit))) return;
    const form = $('[data-policy]', view);
    const box = form.elements.text;
    const preview = $('[data-preview]', view);
    const count = $('[data-count]', view);

    const refresh = () => {
      preview.textContent = '';
      if (window.JO_POLICY_TEXT) preview.appendChild(window.JO_POLICY_TEXT.render(box.value));
      else preview.textContent = 'The preview is not available.';
      const n = box.value.trim().length;
      count.textContent = `${n.toLocaleString('en-IN')} of ${data.maxChars.toLocaleString('en-IN')} characters`;
      count.classList.toggle('error-text', n > data.maxChars);
    };
    refresh();
    box.addEventListener('input', () => {
      unsaved.dirty = true;
      refresh();
    });

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!canEdit) return;
      busy($('[type=submit]', form), async () => {
        const text = box.value.trim();
        if (!text) throw new Error('A policy cannot be empty. To go back to the original text, use “Restore the original text”.');
        if (text.length > data.maxChars) throw new Error(`Too long: at most ${data.maxChars.toLocaleString('en-IN')} characters.`);
        data = await api('PUT', `/policies/${key}`, { text, version: p.version });
        unsaved.dirty = false;
        toast('Saved. Customers see the new text within a minute.');
        paint();
      });
    });

    const restore = $('[data-restore]', view);
    restore?.addEventListener('click', () => {
      if (!confirm(`Replace your text with the original ${p.title}? Your edits to this policy are lost.`)) return;
      busy(restore, async () => {
        data = await api('POST', `/policies/${key}/restore`, { version: p.version });
        unsaved.dirty = false;
        toast('The original text is back.');
        paint();
      });
    });
  };
  paint();
}

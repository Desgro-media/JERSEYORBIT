# JERSEYORBIT

The Jersey Orbit shop: a plain HTML, CSS and JavaScript storefront with no build step, and a backend in [`server/`](server/) that adds saved orders, online payment, order tracking, stock and an admin panel.

| Part | Built with |
| --- | --- |
| Storefront | HTML, CSS, JavaScript |
| Backend | Node.js and Fastify |
| Database | PostgreSQL |

The design decisions are in [`specs/backend_design.md`](specs/backend_design.md). The 20-point security checklist, roles and activity log are in [`specs/security_and_admin_design.md`](specs/security_and_admin_design.md).

## Run it with the backend

You need Node.js 22.12 or newer, and Docker Desktop (or any PostgreSQL 14+ database).

```sh
cd server
npm install
cp .env.example .env     # then edit it if you use your own database
npm run db:up            # starts PostgreSQL in Docker (skip with your own database)
npm run db:setup         # creates the tables and imports the catalog
npm run admin:create     # choose your admin username and password
npm start
```

- Shop: <http://localhost:4000>
- Admin panel: <http://localhost:4000/admin/>

Keep `NODE_ENV=development` in `.env` on your own computer. Without it the server runs in live mode, which refuses the local database password.

There is no default admin account. Run `npm run admin:create` again to reset a password. New database changes are applied automatically when the server starts. Admins that already existed become owners, and their password hashes are strengthened at their next sign-in.

## Web addresses

The shop's pages have clean addresses, with no `.html` and no `?name=` part:

| Page | Address |
| --- | --- |
| Home, cart, checkout, about, contact, FAQ, tracking, reviews | `/`, `/cart`, `/checkout`, `/about`, `/contact`, `/faq`, `/track`, `/reviews` |
| A category | `/shop` and `/shop/<collection>`, for example `/shop/new-drops` |
| A product | `/product/<web address>`, for example `/product/real-madrid-26-27-third-kit` |
| A policy | `/policies/shipping`, `/policies/refund`, `/policies/privacy`, `/policies/terms` |

- The old addresses (`product.html?p=…`, `shop.html?c=…`, `policies.html?p=…`, and any `.html` page) still open, so saved and shared links keep working.
- Every page has `<base href="/">`, so a page at a deep address such as `/product/<name>` finds its styles, scripts and photos. A bare `href="#x"` link would leave the page under that tag, so the code never uses one.
- On Vercel, `"cleanUrls": true` and the rewrites in [`vercel.json`](vercel.json) do this; the backend has the same routes in `server/src/routes/site.js`.
- A product's web address is made from its name when the product is created, and can be changed in the admin panel. When it changes, the old address is kept and forwards to the new one (table `product_old_addresses`). Migration 007 gave the products whose address was a leftover photo file name (`untitled-oct5_14-45-31`) an address made from their name.

## The admin panel

| Screen | What you can do |
| --- | --- |
| **Dashboard** | See what needs doing (refunds due, late dispatch, unpaid or waiting orders), latest orders, wildcard places, stock, and sales over 7, 30 or 90 days with charts, top jerseys, sizes and delivery areas. |
| **Storefront** | Upload a new home page banner, describe it and choose what it opens, or go back to the website’s own. Switch **Slideshow** on or off, and add, reorder or remove up to 6 pictures. With it off, only the first shows and the rest are kept. Change the thumbnail of every catalog category: upload a photo, pick one from a product, or leave it automatic. |
| **Wildcard** | Take orders, show “coming soon” or hide it. Set the price, places per day, and which jerseys can be picked (owner only). |
| **Policies** | Read and edit the Shipping, Return & Refund, Privacy and Terms pages (owner only to change). Each starts as the original text in [`assets/js/policies.js`](assets/js/policies.js); a saved change replaces it on the website within a minute, and **Restore the original text** undoes it. The text is plain, with `## headings`, `- bullets`, `**bold**` and `[links](https://…)`, and a preview beside it. Nothing typed there can become HTML or script. |
| **Products** | Search, filter (on website, hidden, sold out, low stock), sort. Add a jersey with its photos and publish it in one step. Open any product with its **Edit** button (or its photo or name) to change its name, details, sizes, prices, stock, photos, collections and web address. Duplicate it, move it in the "Featured" order, or delete it. If you change a product's web address, the old one keeps opening it. |
| **Bulk changes** | Select several products to show or hide them, set a price, take a percentage off, end a sale, mark sold out or back on sale, add to or remove from a collection, move to the top, or delete. |
| **Collections** | Add your own categories. Each one appears in the shop menu once it has a product on the website. The built-in ones are named in `config.js`. |
| **Orders** | Confirm, pack, ship and cancel, record payment, check an online payment with Razorpay, and message the customer on WhatsApp. |
| **Activity** | Who changed what, and when. |
| **Account** | Change your password, or sign out your other devices. |

### The Orbit Wildcard

It stays “coming soon” until an owner sets a price and opens it. The server picks a random jersey in the buyer's size, at most the set number a day and one per phone number. The buyer never sees which jersey it is. A place is held as soon as the order is placed, paid or not, so a fake order can hold one until you cancel it. Details: [`specs/storefront_wildcard_dashboard_design.md`](specs/storefront_wildcard_dashboard_design.md).

## Admins and roles

| Role | Can |
| --- | --- |
| **Owner** | Everything. |
| **Staff** | Manage orders, products and the storefront. Staff cannot delete products or collections, change wildcard settings, erase customer details or read the activity log. |

Accounts can only be added or removed from the command line on the server:

```sh
npm run admin:create                   # add an admin, or reset a password
npm run admin:remove -- their-name     # remove one and sign them out
```

The first account is the owner. Later ones are staff unless you choose otherwise. An admin is signed out after an hour without use, and always after 12 hours.

## Run the storefront alone

```sh
python -m http.server 8123 --bind 127.0.0.1
```

Then open <http://localhost:8123/index.html>. This only serves the home page and the plain `.html` addresses: the shop's clean addresses (`/shop`, `/product/<name>`, see [Web addresses](#web-addresses)) need the backend (`npm start --prefix server`) or Vercel. Without the backend the catalog comes from `assets/js/data.js`, there is no online payment, and orders go out on WhatsApp without being saved. Keep `--bind 127.0.0.1`: without it, other devices on your network could read files in this folder, including `server/.env`.

## How ordering works

1. The customer adds jerseys to the cart and enters delivery details on `checkout.html`.
2. The backend works out the total, saves the order, gives it a number such as `JO-1001` and [emails the owner](#order-emails-brevo).
3. The customer **pays online** (when Razorpay is set up) or sends the order on **WhatsApp**.
4. An online payment marks the order **Paid** by itself. For any other payment, check it and mark the order **Paid** yourself. Then press **Confirm order**.
5. Move it on to **Packed**, **Shipped** (add the courier and tracking ID) and **Delivered**. Each order has a **WhatsApp customer** button with an update already written.

The customer can check progress on the Order Tracking page with the order number and phone number.

### Delivery outside India

When a customer chooses **Outside India** at checkout, online payment is hidden and the order goes to WhatsApp only, on the number set as `internationalWhatsapp` in `config.js` (the FAQ answer spells the number out too). You confirm the shipping cost and take the payment in that chat. Razorpay is never used.

These orders have no order number, are **not saved in the admin panel**, take no stock and can't be tracked on the website. The server only accepts Indian addresses, phone numbers and PIN codes. For the Orbit Wildcard, the message asks whether one is available: no place is held, and it doesn't count towards the daily limit.

**Trust the admin panel, not the WhatsApp text.** A customer can edit the message before sending it. The saved order holds the real items and total. A message with no order number is for delivery outside India, or the backend could not be reached, so check its prices by hand.

If the backend refuses an order (a size sold out, or the price changed), the customer is told why and no message is sent.

## Online payments (Razorpay)

Payments need the backend, because the key secret must stay on a server. A static host, or the Vercel site before its backend is set up (see [Going live on Vercel](#going-live-on-vercel)), shows no payment button.

Put the keys in `server/.env` (or your host's settings) and restart. The start-up log says whether payments are on, and whether the keys are live.

```sh
RAZORPAY_KEY_ID=rzp_test_xxxxxxxxxxxx      # rzp_live_... takes real money
RAZORPAY_KEY_SECRET=...
RAZORPAY_WEBHOOK_SECRET=...                # see below
```

Use **test keys** on your own computer. They run the whole payment with Razorpay's test cards and UPI, and take no money.

### Before real customers pay

1. In the Razorpay dashboard, add your shop's web address under **Account & Settings** (website and app details). Live keys may be refused on an address that isn't registered.
2. Add a webhook at `https://YOUR-SHOP/api/payments/webhook` with the events `payment.authorized`, `payment.captured`, `order.paid` and `refund.processed`. Give it a new random secret, not the key secret, and put the same value in `RAZORPAY_WEBHOOK_SECRET`. It records payments even when a customer closes the page straight after paying.
3. Turn on two-step sign-in for the Razorpay account.
4. Make one small real payment, check it shows as Paid in the admin panel, then refund it.

### How payments are protected

- The **amount** comes from the saved order in the database. The payment addresses accept no amount from the browser.
- An order becomes **Paid** only after this server asks Razorpay about the payment, and the amount, currency and Razorpay order all match. A browser or webhook only says which payment to ask about.
- The browser's proof is checked with the key secret against the Razorpay order saved here, so proof for one order cannot pay for another. Webhooks are checked with the webhook secret before they are read.
- Repeated and out-of-order messages count once. An old message cannot turn a refunded order back into a paid one.
- Pressing **Pay** again first asks Razorpay whether the order is already paid.
- Card, UPI and bank details go to Razorpay only. The database keeps Razorpay's reference numbers. Razorpay gets the order number and amount from the server, and the customer's name and phone number to pre-fill its payment window.
- Only `checkout.html` may load Razorpay's code. Every other page keeps the stricter rules. Razorpay's script cannot be pinned to a fixed version, so that page trusts Razorpay.
- A payment confirmed by Razorpay cannot be marked unpaid by hand. The order screen says when an order was only marked paid by hand, so a customer's screenshot is never the proof.
- Second payments and wrong amounts are flagged on the order and in **Activity > Payments**.

Send **refunds** from the Razorpay dashboard. With the webhook set up, the order then shows **Refunded**. Without it, open the order and press **Check with Razorpay**.

A paid order still waits for **Confirm order**, and stock is taken then. If two people pay for the last jersey, one of them needs a refund.

## Order emails (Brevo)

The backend emails the owner through [Brevo](https://www.brevo.com):

- **New order**, as soon as it is saved. It says the payment has not been received yet.
- **Paid online**, once Razorpay confirms the money. For a cancelled order it says a refund is needed.

They go from and to the shop's email in `config.js` (`jerseyorbit@gmail.com`). `ORDER_EMAIL_FROM` and `ORDER_EMAIL_TO` change that.

### Set it up

1. In Brevo, add the sender address under **Senders** and verify it.
2. In the **API keys** tab, press **Generate a new API key** and copy it. It is shown once. An SMTP key will not work.
3. Put it after `BREVO_API_KEY=` in `server/.env` (or your host's settings).
4. Run `npm run email:test` in `server/`, then restart.
5. If the error mentions an IP address, authorize it in Brevo: your name > **Security** > **Authorized IPs**. A live server needs its own address there too.

**Check the Spam folder.** Brevo cannot authenticate a free address such as Gmail, so it may send from an address of its own, and Gmail may treat that as spam. Mark the first one **Not spam** and add a filter for it. An address on your own domain, authenticated in Brevo and set as `ORDER_EMAIL_FROM`, is the lasting fix.

### Good to know

- An email never delays or cancels an order. A failed one is retried, then listed in **Activity > Orders**. The admin panel is the full record.
- **No email** is sent for delivery outside India, or for orders sent only on WhatsApp because there is no backend (a static host, or the Vercel site before its backend is set up).
- Each email holds the customer's name, phone and address, so Brevo and the inbox keep a copy. **Erasing** an order in the admin panel does not delete the emails. The Privacy Policy says so.
- Every saved order sends one email, fake ones too, and they count towards your Brevo plan's sending limit.

## Stock

- A size with an **empty** stock box is not counted. Switch **On sale** off when it sells out. All imported products start this way.
- A size with a **number** is counted. It shows as sold out at 0.
- Placing an order does **not** reduce stock, so unpaid or fake orders cannot empty the shop. **Confirming** does. **Cancelling** puts it back.
- If there is not enough stock left, the order cannot be confirmed.
- For returned jerseys that are damaged, cancelling still adds them back. Correct the number afterwards.

## Editing

| To change | Where |
| --- | --- |
| Products, prices, stock, photos, your own collections | Admin panel (changes show within seconds) |
| Text, menu, FAQ, shipping fees, size chart, built-in collection names | `assets/js/config.js` (the backend reads the shipping fees from here too) |
| Customer reviews | `chatReviews` in `config.js`, with images in `assets/img/reviews/` |
| Design | `assets/css/main.css` |

Once the backend is running, the database is the catalog. `assets/js/data.js` is only used for the first import and when the storefront runs alone, so admin changes do not appear in it. `npm run db:seed` adds products that are missing from the database. It never overwrites existing ones, and never brings back one you deleted.

`tools/sync-products.mjs` and `tools/localize-images.mjs` imported the catalog from the previous store. Running the first one again replaces `data.js`. If you do, run the second one straight after.

**Review screenshots:** crop or blur phone numbers, names, profile photos, faces and addresses before adding them. This repo is public, so never commit an original screenshot.

## Tests

```sh
cd server
npm run db:up
npm test
npm run security:audit   # known problems in the packages, and their registry signatures
```

The tests use a separate database ending in `_test`, which they create and wipe. They cover pricing, stock when two orders compete, product management, and the security checklist (including a run of the whole shop with the least-privilege database login). They need a database login that may create roles, which the Docker one can.

On GitHub, [`.github/workflows/checks.yml`](.github/workflows/checks.yml) runs the tests and the package check on every push and every Monday, and Dependabot proposes package updates.

**Adding a package:** check on npmjs.com that it is the real one (publisher, source repository, age and downloads) before adding it to the approved list in `server/test/security.test.js`. Package install scripts are switched off in `server/.npmrc`.

## Going live

The backend serves the shop and the API together, so it needs a host that runs Node.js, or Vercel (see [Going live on Vercel](#going-live-on-vercel)). A static host such as GitHub Pages can only run the storefront alone. The steps below are for a host that runs Node.js with a disk.

1. Create a managed PostgreSQL database and turn on its automatic backups.
2. Deploy the **whole repository**. Install with `npm ci --prefix server` and start with `npm start --prefix server`.
3. Set `DATABASE_URL`, `NODE_ENV=production`, `HOST=0.0.0.0`, and `PORT` if the host does not set it.
4. Set `TRUST_PROXY` to your host's proxy addresses (see `server/.env.example`). If the log says `untrusted proxy`, it is still wrong, and all visitors are sharing one rate limit.
5. Give the app a **persistent disk** and point `UPLOAD_DIR` at it. Otherwise uploaded photos disappear on the next deploy. Back up that folder too.
6. Use HTTPS. In production the admin cannot stay signed in without it.
7. With `DATABASE_URL` set to the live database, run `npm run db:setup` and `npm run admin:create` once. New database changes are applied automatically when the server starts.
8. For online payment, set the three `RAZORPAY_` values and follow [Online payments](#online-payments-razorpay). For order emails, set `BREVO_API_KEY` and follow [Order emails](#order-emails-brevo).
9. Recommended: run `npm run db:app-role`. Put the connection it prints in `DATABASE_URL`, and the one you used before in `DATABASE_OWNER_URL`. The website then cannot create admins, change roles, delete orders or edit the activity log. After this, apply new database changes with `npm run db:migrate`. For the strongest separation, keep `DATABASE_OWNER_URL` only where you run those commands, not in the running website's settings.

Run one copy of the app. Rate limits are counted in its memory, and uploads are on its disk.

Never upload the `server/` folder to a static file host, and never commit `.env`.

## Going live on Vercel

The shop runs on Vercel as static pages plus **one function** ([`api/index.mjs`](api/index.mjs), which starts the same app as above). The database is Neon, the photos are in Vercel Blob. Vercel can't keep a disk or a long-running server, so these differ from the steps above:

| | Node host with a disk | Vercel |
| --- | --- | --- |
| Pages and `assets/` | the app serves them | Vercel serves `public/`, which `tools/build-public.mjs` fills (only the pages and assets, so nothing else can be reached as a file) |
| Catalog (`data.js`), checkout page, admin screens, `/api`, `/uploads` | the app | the function, through the rewrites in [`vercel.json`](vercel.json) |
| Photos | `UPLOAD_DIR` on a disk | a Blob store (`BLOB_READ_WRITE_TOKEN`). Photos over 3.5 MB are shrunk in the browser first, because Vercel refuses requests over 4.5 MB |
| Rate limits | in memory (run one copy) | in the `rate_limits` table, so every copy counts together |
| Visitor's address | `TRUST_PROXY` | trusted from `x-forwarded-for` automatically, because Vercel replaces anything the visitor sent |
| Order emails | sent in the background | the function is asked to stay alive until they are sent |
| Database changes | applied when the server starts | applied by the production **build** (the function itself never changes the database) |

**Setting it up** (nothing needs a connection from your computer to the live database: Vercel prepares it while it builds)

1. In Vercel: **Storage → Create → Neon**, and **Storage → Create → Blob** (make the Blob store **public**, and tick *Add a read-write token env var*). Connect both to the project. Connecting adds the database addresses (`DATABASE_URL` or `POSTGRES_URL`, and the direct one, `DATABASE_URL_UNPOOLED` or `POSTGRES_URL_NON_POOLING`) and `BLOB_READ_WRITE_TOKEN`.
2. In **Settings → Environment Variables**, add these (mark each *Sensitive*):
   - `APP_DB_PASSWORD`: a long random password you make up (at least 16 characters; letters and numbers are easiest). It becomes the password of the website's own limited database login `jerseyorbit_app`, so the website cannot create admins, delete orders or edit the activity log. The Neon integration also leaves the owner's addresses in the project settings, so this protects against flaws in the shop's own code, not against someone who can read your Vercel settings: keep two-step sign-in on for Vercel.
   - `ADMIN_USERNAME` and `ADMIN_PASSWORD`: only the *first* owner account. The username can be a name or an email address (it is kept in lower case, and the password may not contain it). The password needs at least 12 characters and must not be easy to guess. They are used once, while there is no admin at all, and never reset a password afterwards. **After you have signed in, change the password in the admin panel and delete these two variables.**
   - `BREVO_API_KEY`, and the Razorpay values, as in [Order emails](#order-emails-brevo) and [Online payments](#online-payments-razorpay). Put the Razorpay keys in **Production** only. The webhook address is `https://YOUR-SHOP/api/payments/webhook`.
3. Deploy. On a **production** build, `tools/vercel-build.mjs` first applies the database changes that have not run, fills an empty catalog, gives the website its limited login and creates the first owner. It prints what it did, never a password, and if it fails the build fails and the previous deployment stays live. To try the setup in a preview, add `DATABASE_SETUP=always` to the Preview settings; `DATABASE_SETUP=off` stops it everywhere.
4. In the Neon integration settings, turn off a database branch for every preview deployment, or connect only Production: Neon's branch limit has failed deploys before.
5. The function runs in Vercel's default region (Washington). If your Neon database is elsewhere (Neon shows its region), set `"regions"` in [`vercel.json`](vercel.json) to the nearest Vercel region, because the shop makes several database calls per page.

**Changing the admin password or username later.** `ADMIN_USERNAME` and `ADMIN_PASSWORD` only create the *first* account, so changing them in Vercel afterwards does nothing.
- *Change your password:* sign in and use **Account → Change your password** in the admin panel.
- *Forgotten password, or a new username:* add `ADMIN_RESET` = `yes` with `ADMIN_USERNAME` and `ADMIN_PASSWORD` (and `ADMIN_ROLE` = `owner` for a new owner account, and `ADMIN_REMOVE` = the old username to delete it), then redeploy. The production build sets that account's password, or creates it, and signs the account out everywhere. It can never remove the last owner. **Then delete those variables again**, because the reset is meant to be used once. (If one is left on, a repeat deploy with the same password changes nothing.)
- Someone who can edit your Vercel settings can do this, which is why two-step sign-in on Vercel matters.

After a deploy, check `/api/health` (it says `{"ok":true}` when the database answers), `/api/admin/login` and one photo upload.

A later change that adds a migration is applied by the next production build, before the new version goes live. A new public file at the top level (`robots.txt`, say) needs a line in `tools/build-public.mjs`.

## Before launch

- Replace the placeholder size chart in `config.js` with real garment measurements.
- Read the four policies (footer links, edited in the admin panel under **Policies**). The Shipping and Return & Refund texts are the store's own wording; the Privacy Policy and Terms of Service are drafts written from how this shop works, and are not legal advice. Check them (ideally with a legal adviser) and keep them true: if you add analytics or change where data is kept, or change the shipping fee or delivery days, update the text. The backend **stores customers' names, phone numbers and addresses**, and the activity log stores admins' IP addresses. An owner can erase the customer's details from a delivered or cancelled order. Nothing is erased automatically.
- Use a long, unique admin password, such as a few unrelated words. Ones built from the shop's name, “password” or number runs are refused.
- Turn on two-step sign-in for GitHub, Vercel, the shop's email and WhatsApp. Whoever gets into one of these can change the shop or take its orders.
- On Vercel, [`vercel.json`](vercel.json) sends the security headers for what Vercel serves; the app sends its own for the rest. Change it together with `server/src/headers.js` (a test compares them). A host that cannot send headers, such as GitHub Pages, leaves only the `<meta>` policy in the pages, which does not stop other sites framing the shop.

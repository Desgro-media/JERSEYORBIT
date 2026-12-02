// Vercel runs this file as a function. vercel.json sends /api, /admin, /uploads, the catalog (data.js)
// and the checkout page here; Vercel serves every other page and file itself. The app is in server/src.
export { default } from '../server/src/vercel.js';

// Vercel runs this file as a function. vercel.json sends /api, /admin, /uploads, the catalog (data.js)
// and the checkout page here; Vercel serves every other page and file itself. The app is in server/src.
//
// The app is loaded on the first request, not when this file loads, so that if its code cannot be loaded at all,
// the reason goes to the function's log and the answer is a plain 503, instead of Vercel's opaque
// FUNCTION_INVOCATION_FAILED.
let shop;

export default async function handler(req, res) {
  try {
    shop ??= await import('../server/src/vercel.js');
  } catch (err) {
    console.error('The shop code could not be loaded:', err);
    res.statusCode = 503;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-shop-stage', 'load'); // tells whoever is looking at the answer which step failed (the reason is in the log)
    res.end(JSON.stringify({ error: 'SERVER_ERROR', message: 'The shop is temporarily unavailable. Please try again in a moment.' }));
    return;
  }
  return shop.default(req, res);
}

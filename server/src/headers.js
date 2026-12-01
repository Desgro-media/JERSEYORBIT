/* The security headers. The storefront pages also carry a matching <meta> policy for plain static
   hosting, where no header can be sent (see tools/make-pages.mjs). */

/** Content-Security-Policy for the shop, in the form @fastify/helmet takes */
export const storefrontPolicy = (production) => ({
  defaultSrc: ["'self'"],
  scriptSrc: ["'self'"],
  scriptSrcAttr: ["'none'"], // no onclick="…" attributes
  // The shop uses style="" attributes, but never needs a <style> block, so injected ones are blocked.
  // style-src is the fallback for older browsers that do not know the two finer rules.
  styleSrc: ["'self'", "'unsafe-inline'"],
  styleSrcElem: ["'self'"],
  styleSrcAttr: ["'unsafe-inline'"],
  imgSrc: ["'self'", 'data:'],
  fontSrc: ["'self'"],
  connectSrc: ["'self'"],
  objectSrc: ["'none'"],
  frameSrc: ["'none'"],
  baseUri: ["'self'"],
  formAction: ["'self'"],
  frameAncestors: ["'none'"],
  ...(production ? { upgradeInsecureRequests: [] } : {}),
});

/* Razorpay's payment window needs its own script, frame and a few addresses. Only the checkout page is
   allowed them, and only when online payments are on. Every other page keeps the rules above. */
export const RAZORPAY_SOURCES = {
  scriptSrc: ['https://checkout.razorpay.com', 'https://cdn.razorpay.com'],
  frameSrc: ['https://api.razorpay.com', 'https://checkout.razorpay.com'],
  connectSrc: ['https://api.razorpay.com', 'https://lumberjack.razorpay.com', 'https://lumberjack-cx.razorpay.com', 'https://lumberjack-metrics.razorpay.com'],
  imgSrc: ['https://cdn.razorpay.com'],
  formAction: ['https://api.razorpay.com'], // some phone browsers pay by moving to Razorpay's page
  styleSrcElem: ["'unsafe-inline'"], // the payment window adds its own <style> block
};

export const checkoutPolicy = (production) => {
  const policy = storefrontPolicy(production);
  for (const [name, sources] of Object.entries(RAZORPAY_SOURCES)) policy[name] = [...policy[name].filter((s) => s !== "'none'"), ...sources];
  return policy;
};

/** a policy object as the text of the header */
export const policyText = (policy) =>
  Object.entries(policy)
    .map(([name, values]) => [name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`), ...values].join(' '))
    .join('; ');

/* The admin panel needs less than the shop, so it is allowed less. blob: is for previewing photos
   chosen on the computer before they are uploaded. */
export const adminPolicy = (production) =>
  [
    "default-src 'none'",
    "script-src 'self'",
    "script-src-attr 'none'",
    "style-src 'self'",
    "img-src 'self' blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(production ? ['upgrade-insecure-requests'] : []),
  ].join('; ');

// browser features the shop and the admin panel never use
export const PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()';
// the checkout page also lets Razorpay's window use the browser's payment feature
export const CHECKOUT_PERMISSIONS_POLICY = PERMISSIONS_POLICY.replace('payment=()', 'payment=(self "https://api.razorpay.com" "https://checkout.razorpay.com")');

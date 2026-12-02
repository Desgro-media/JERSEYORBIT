/* Sends one test email with the Brevo settings in server/.env:  npm run email:test
   It goes to the same address as the order emails, and holds no customer details. */
import { loadEnv } from './env.js';
import { createBrevo } from './order-mail.js';
import { shopConfig } from './storefront-data.js';

const { brevo } = loadEnv();
if (!brevo) {
  console.error('BREVO_API_KEY is not set. Add it to server/.env, then run this again.');
  process.exit(1);
}
const shop = shopConfig().contact.email;
const from = brevo.from || shop;
const to = brevo.to || shop;

try {
  await createBrevo(brevo)({
    from,
    to,
    subject: 'Jersey Orbit: test email',
    text: 'This is a test from your Jersey Orbit server.\n\nIf you can read it, order emails will reach this inbox.\nIf you found it in Spam, mark it "Not spam".',
  });
  console.log(`Brevo accepted a test email from ${from} to ${to}.`);
  console.log('Check that inbox, including Spam. It can take a minute to arrive.');
} catch (err) {
  console.error(`Not sent. ${err.message}`);
  console.error('Check that the key is an API key, that the sender address is verified in Brevo (Senders),');
  console.error('and, if the message mentions an IP address, authorize it in Brevo: your name > Security > Authorized IPs.');
  process.exit(1);
}

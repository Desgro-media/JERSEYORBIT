/* The original text of the shop's four policies, written in the format described in policy-text.js.
   This is what customers read until the owner edits a policy in the admin panel (Policies); "Restore the original
   text" there brings it back. The server reads this file too, so the admin panel starts from the same words.
   Shipping fees and delivery days are also in config.js: if you change one, change the other. `updated` is the
   date shown on the page while a policy has not been edited. */
window.JO_POLICIES = {
  shipping: {
    title: 'Shipping Policy',
    updated: '2026-12-02',
    text: `At **Jersey Orbit**, we want your order to reach you quickly and safely.

## 1. Delivery times
We send orders with reliable courier partners. Delivery times are counted in business days from dispatch. They are estimates, not guarantees.
- **Kerala:** usually 2 – 5 business days.
- **Rest of India:** usually 5 – 9 business days.
- **Outside India:** arranged on WhatsApp (see section 6).

## 2. Shipping charges
We charge one flat rate across India:
- **All India, including Kerala:** ₹49.
- **Free shipping:** orders with **3 or more jerseys** ship free. Socks do not count towards the three.
The shipping charge is added at checkout, before you pay.

## 3. Order processing
All orders are processed and dispatched within 24 hours of placement (excluding Sundays and public holidays). We start processing an order once its payment has been received. You will get a confirmation once your order is packed and ready to ship.

## 4. Tracking your order
Once your order ships, we share a tracking ID on WhatsApp or email. You can also check its status on the [Order Tracking](track.html) page, using your order number and the phone number on the order.

## 5. Delivery address and delays
Please check your address, PIN code and phone number before you order, because the courier needs them to reach you. If a courier cannot reach you, we will contact you on the phone number or WhatsApp number you gave us. We are not responsible for delays caused by the courier, the weather, strikes or other events outside our control.

## 6. Delivery outside India
We also send jerseys abroad. At checkout choose **Outside India** and send us your order on WhatsApp at +91 89434 78770. We confirm the shipping cost, the delivery time and how to pay there. Nothing is paid on this website for an order outside India. Import duties, customs fees and taxes charged by your country are not included in our prices, and you are responsible for them.

## 7. Contact us
For any question about shipping, contact us:
- **WhatsApp:** +91 89434 78770
- **Email:** [jerseyorbit@gmail.com](mailto:jerseyorbit@gmail.com)`,
  },

  refund: {
    title: 'Return & Refund Policy',
    updated: '2026-12-02',
    text: `At **Jersey Orbit**, we want you to be happy with your jersey. Please read how returns, exchanges and refunds work.

## 1. General policy
We do not accept returns or exchanges for size issues, “change of mind” or dislike of the product. All sales are final unless the product you received is **damaged** or **incorrect** (a wrong size or design sent by us). Please check the size guide before you order, and message us on WhatsApp if you are unsure.

## 2. When you can return or exchange
You can ask for a return or an exchange only in these two cases:
- **Defective or damaged product:** the jersey arrived torn, stained or with a manufacturing defect.
- **Wrong product sent:** you received a different size, colour or design from the one you ordered.

## 3. Unboxing video (required)
To keep things fair for everyone, **an unboxing video is required** for every claim:
- Record a video while you open the package for the first time.
- The video must be continuous and unedited, and must clearly show the label and the defect or error.
- **We cannot process a return or exchange without this video.**

## 4. Report within 48 hours
Tell us about the problem within **48 hours** of delivery. We cannot accept claims made after that.

## 5. How to ask for a return
If your case fits the points above, send your order details and the unboxing video to us:
- **WhatsApp:** +91 89434 78770
- **Email:** [jerseyorbit@gmail.com](mailto:jerseyorbit@gmail.com)

## 6. Replacements and refunds
Once we have checked your claim, we will send a replacement or give a refund, as fits the case. A replacement depends on the jersey being in stock. A refund for an online payment goes back to the payment method you used, through Razorpay. For a payment made some other way, we refund to the account you tell us. Your bank or payment provider may take a few business days to show it.

## 7. Orbit Wildcard
The Orbit Wildcard is a surprise jersey: one jersey, picked at random in your size. As with all our jerseys, there are no exchanges for fit, or because you would have liked a different one. A damaged, defective or wrong item (including a wrong size) is handled under this policy.

## 8. If we cancel your order
If we cancel an order (for example because an item is out of stock), we will tell you, and we will refund any payment you have made for it.`,
  },

  privacy: {
    title: 'Privacy Policy',
    updated: '2026-12-02',
    text: `**Jersey Orbit** (“we”, “us”) sells football jerseys from Kerala, India. This policy explains what personal information we collect when you use this website, order from us or message us, why we collect it, who sees it, and what you can ask us to do. By using the website or placing an order, you accept this policy.

## 1. Information we collect
**What you give us when you order.** Your name, phone number, delivery address, town or city, PIN code, delivery area and, if you write one, an order note. For an order outside India we also ask for your country, and the order itself is sent to us on WhatsApp.

**Payment information.** An online payment is made in Razorpay’s secure payment window. Your card, UPI and bank details go to Razorpay, not to us, and never pass through this website. We keep only the payment’s reference numbers, its status, the kind of payment (for example UPI or card) and any refund. If you pay another way, such as on WhatsApp, we see only that the payment arrived.

**Order tracking.** On the Order Tracking page you type an order number and a phone number. We use them only to find your order.

**Messages.** When you contact us on WhatsApp, Instagram, Facebook or email, we receive what you send: your name or handle, your number or address, your message and any photos or videos, such as an unboxing video.

**Technical information.** When you visit, our servers and hosting provider record your IP address, the kind of device and browser you use, the pages you ask for and the time, to keep the website working and secure. To limit repeated requests, we keep a scrambled (hashed) form of your address for a short time.

**On your own device.** Your cart and the jerseys you looked at are saved in your browser’s local storage. They stay on your device and are not sent to us. You can clear them at any time by clearing this site’s data in your browser.

We do not use advertising cookies or third-party analytics on this website. Razorpay’s payment window may use its own cookies, under its own policy.

## 2. How we use it
- To take, confirm, pack and deliver your order, and to contact you about it by phone, WhatsApp or email.
- To take payments, give refunds and deal with returns and claims.
- To keep records that we need for accounting, tax and the law.
- To keep the website secure, and to stop fake or repeated orders.
- To answer your questions.

We do not sell your personal information. We do not send marketing messages unless you ask for them.

## 3. Who we share it with
Only as far as is needed for the purposes above:
- **Courier partners** get your name, phone number and delivery address, so they can deliver.
- **Razorpay** processes online payments and refunds.
- **Service providers that run this website.** Vercel hosts the website and stores uploaded photos. Neon stores our database, including orders. Brevo sends our team an email about each new order, and that email contains the order details.
- **WhatsApp, Instagram and Facebook** (Meta) handle the messages you send us there, under their own policies.
- **Authorities**, if the law requires us to share information.

Some of these providers may store or process information on servers outside India, for example in the United States.

## 4. How long we keep it
We keep order records for as long as we need them for delivery, returns, accounting, tax and legal reasons. If you ask, we will erase your name, phone number and address from your delivered or cancelled orders. We may keep the items and amounts, without your personal details, for our accounts. The order notification emails in our inbox, and the email service’s own records, may still hold your details after an order is erased. We will delete the emails in our inbox if you ask. We keep messages for as long as we need them to help you. Server logs are kept for a limited time.

## 5. How we protect it
The website uses an encrypted connection (HTTPS). Only our team can sign in to the admin panel, with a password, and the website’s own access to the database is limited. No system is completely secure, but we work to protect your information.

## 6. Your choices
You can ask us to show you the personal information we hold about you, to correct it, or to erase it. You can also object to how we use it. We will reply within a reasonable time. We may have to keep some information if the law requires it. If you are not happy with our reply, you may take your complaint to the authority responsible under Indian law.

## 7. Children
This website is not meant for children under 18. If a child has given us personal information, a parent or guardian can ask us to erase it.

## 8. Links to other sites
This website links to WhatsApp, Instagram, Facebook and Razorpay. They have their own privacy policies, and we are not responsible for them.

## 9. Changes to this policy
When we change this policy, we post the new version on this page and change the “last updated” date.

## 10. Contact us
For any question about your information, contact us:
- **Trade name:** Jersey Orbit
- **WhatsApp and phone:** +91 89434 78770
- **Email:** [jerseyorbit@gmail.com](mailto:jerseyorbit@gmail.com)
- **Address:** Navabhavana volley ball ground, Street 3, 670142 Chuzhali, Kerala, India`,
  },

  terms: {
    title: 'Terms of Service',
    updated: '2026-12-02',
    text: `These terms are the rules for using the **Jersey Orbit** website and for buying from us. Jersey Orbit (“we”, “us”) sells football jerseys from Kerala, India. By using this website or placing an order, you agree to these terms. If you do not agree, please do not use the website.

## 1. Our products
We try to show our products as they are. Colours and appearance can look different on your screen. Product descriptions can change at any time, we can stop selling a product, and we can limit how many of it one person may buy. Please check the size guide before you order.

## 2. Prices and payment
- Prices are in Indian rupees (INR). Prices and offers can change without notice. The price you pay is the price shown when you place your order.
- Shipping is added at checkout. Taxes, customs and import charges for orders outside India are not included.
- You can pay online through Razorpay (for example by card, UPI or net banking), or pay another way that we agree with you on WhatsApp. When you pay, you confirm that you are allowed to use that payment method.

## 3. Orders
When you place an order, you are asking to buy. An order is accepted when we confirm it, and we confirm it after we receive your payment. We can decline or cancel an order, for example if an item is out of stock, a price was shown by mistake, we cannot deliver to your address, or we suspect fraud. If we cancel an order you have paid for, we will refund you.

Please check your order carefully. If you want to cancel, contact us as soon as you can. We cannot promise to cancel an order that has already been packed or sent.

You agree that you are buying for your own use, and not to sell the jerseys again.

## 4. Shipping and delivery
Delivery times, shipping charges and orders outside India are explained in our [Shipping Policy](policies.html?p=shipping). Delivery times are estimates.

## 5. Returns and refunds
Returns, exchanges and refunds follow our [Return & Refund Policy](policies.html?p=refund).

## 6. Orbit Wildcard
The Orbit Wildcard is a surprise jersey. We pick one jersey at random in your size, and you do not choose which. The number of Wildcard orders we take each day is limited. A Wildcard order can be placed once per phone number per day. The Return & Refund Policy explains what happens if the jersey is damaged, defective or wrong.

## 7. Using the website
You agree not to:
- use the website for anything unlawful;
- place fake or false orders, or give false details;
- try to get into parts of the website that are not meant for you, or to disturb how it works;
- copy the website’s content automatically (for example with a scraper).

We can refuse service, or cancel orders, if you break these rules.

## 8. Our content
The website’s text, design, photos, logo and other content belong to Jersey Orbit or the people who allowed us to use them. You may use them to look at the website and to place orders, but you may not copy, share or sell them without our written permission. Names, badges and logos of clubs, national teams and brands that appear on the jerseys belong to their owners. We show them only to describe the products, and we are not linked to those clubs, teams or brands.

## 9. Other websites
The website links to other services, such as WhatsApp, Instagram, Facebook and Razorpay. They have their own terms, and we are not responsible for them.

## 10. Mistakes
We try to keep the website correct, but it can contain mistakes, for example in a price, a description or stock. We can correct them, and we can cancel an order that was placed because of one. If you have paid, we will refund you.

## 11. Our responsibility
We provide the website “as it is”, and we cannot promise that it will always work without a break. As far as the law allows, we are not responsible for loss that we could not reasonably have expected, and our responsibility for a problem with an order is limited to the amount you paid for that order. Nothing in these terms takes away any right that you have under the law, including consumer protection law, and that cannot be taken away by agreement.

## 12. Your information
How we use your personal information is explained in our [Privacy Policy](policies.html?p=privacy).

## 13. Governing law
These terms follow the laws of India. Courts in Kerala, India, can decide any dispute about them, except where the law gives you the right to go to another court.

## 14. Changes to these terms
We can change these terms. The new version is posted on this page with a new “last updated” date, and it applies from then. If you keep using the website after that, you accept the new terms. An order you have already placed stays under the terms that applied when you placed it.

## 15. Contact us
For any question about these terms, contact us:
- **Trade name:** Jersey Orbit
- **WhatsApp and phone:** +91 89434 78770
- **Email:** [jerseyorbit@gmail.com](mailto:jerseyorbit@gmail.com)
- **Address:** Navabhavana volley ball ground, Street 3, 670142 Chuzhali, Kerala, India`,
  },
};

-- Online payments through Razorpay. No new tables, so the row-level security rules are unchanged.
-- Card, UPI and bank details never reach this database: only Razorpay's reference ids do.

ALTER TABLE orders
  -- made when the customer chooses to pay online; unique, so one payment can never settle two orders
  ADD COLUMN razorpay_order_id   text CONSTRAINT orders_razorpay_order_key UNIQUE CHECK (razorpay_order_id ~ '^order_[A-Za-z0-9]+$'),
  -- set only once Razorpay itself has said the money was taken
  ADD COLUMN razorpay_payment_id text CONSTRAINT orders_razorpay_payment_key UNIQUE CHECK (razorpay_payment_id ~ '^pay_[A-Za-z0-9]+$'),
  ADD COLUMN payment_method      text NOT NULL DEFAULT '' CHECK (char_length(payment_method) <= 30),
  ADD COLUMN paid_online_at      timestamptz,
  ADD COLUMN refunded_paise      integer NOT NULL DEFAULT 0 CHECK (refunded_paise >= 0);

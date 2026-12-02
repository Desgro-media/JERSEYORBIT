-- Old web addresses of products. When a product's address changes, the old one is kept here, so a link that was
-- saved or shared (on WhatsApp, say) still opens the product.
CREATE TABLE product_old_addresses (
  handle     text PRIMARY KEY CHECK (handle ~ '^[a-z0-9]+([_-]+[a-z0-9]+)*$'),
  product_id bigint NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX product_old_addresses_product_idx ON product_old_addresses (product_id);
ALTER TABLE product_old_addresses ENABLE ROW LEVEL SECURITY;

-- Some products came with an address that is a leftover photo file name, such as "untitled-oct5_14-45-31", which shows in
-- the link to the product. Each gets an address made from its name instead (the same rule as the admin panel uses for
-- a new product), and the old address keeps forwarding to it.
DO $$
DECLARE
  r record;
  base text;
  candidate text;
  n integer;
BEGIN
  FOR r IN SELECT id, handle, title FROM products WHERE handle ~ '^untitled[-_]' ORDER BY id LOOP
    base := regexp_replace(left(trim(both '-' from regexp_replace(lower(r.title), '[^a-z0-9]+', '-', 'g')), 80), '-+$', '');
    IF base = '' THEN base := 'jersey'; END IF;
    candidate := base;
    n := 2;
    WHILE EXISTS (SELECT 1 FROM products WHERE handle = candidate AND id <> r.id)
       OR EXISTS (SELECT 1 FROM product_old_addresses WHERE handle = candidate) LOOP
      candidate := base || '-' || n;
      n := n + 1;
    END LOOP;
    INSERT INTO product_old_addresses (handle, product_id) VALUES (r.handle, r.id);
    UPDATE products SET handle = candidate WHERE id = r.id;
  END LOOP;
END $$;

-- An admin's username may now be an email address (letters, numbers and . _ + - before one @, then a domain).
-- The same rule is checked by the server (validUsername in src/auth.js). Every existing name still passes.
ALTER TABLE admins DROP CONSTRAINT admins_username_check;
ALTER TABLE admins ADD CONSTRAINT admins_username_check
  CHECK (char_length(username) BETWEEN 3 AND 80 AND username ~ '^[a-z0-9._+-]+(@[a-z0-9.-]+)?$');

-- Request counters for the rate limits, shared by every copy of the website.
-- On a host that runs the app as many short-lived copies (Vercel), a counter kept in one copy's memory
-- would not see the visitor's requests to the other copies. The key is a hash, so no address is stored.

CREATE TABLE rate_limits (
  key      text PRIMARY KEY,
  hits     integer NOT NULL CHECK (hits > 0),
  reset_at timestamptz NOT NULL
);
CREATE INDEX rate_limits_reset_idx ON rate_limits (reset_at);

ALTER TABLE rate_limits ENABLE ROW LEVEL SECURITY;

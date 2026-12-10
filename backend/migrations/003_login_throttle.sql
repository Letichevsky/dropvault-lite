-- Brute-force protection for login: one counter row per key, in a fixed time window.
--   key = 'ip:<address>'        failed attempts from one IP (any username)
--   key = 'user:<username>'     failed attempts against one username (any IP)
-- Kept in Postgres rather than process memory, so limits hold across restarts and
-- across several backend instances, and use the injected clock like everything else.
CREATE TABLE login_throttle (
  key          text PRIMARY KEY CHECK (length(key) <= 200),
  failures     integer NOT NULL CHECK (failures >= 0),
  window_start timestamptz NOT NULL
);
CREATE INDEX login_throttle_window_idx ON login_throttle (window_start);

-- Periodic cleanup of expired sessions scans by expiry.
CREATE INDEX sessions_expires_idx ON sessions (expires_at);

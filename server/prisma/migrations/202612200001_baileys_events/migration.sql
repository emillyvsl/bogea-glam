CREATE TABLE baileys_connection_events (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  status TEXT NOT NULL,
  reason TEXT NOT NULL,
  code INTEGER,
  attempt INTEGER NOT NULL,
  retry_at TIMESTAMPTZ,
  bad_mac INTEGER NOT NULL DEFAULT 0,
  decrypt_failures INTEGER NOT NULL DEFAULT 0
);

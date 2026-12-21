CREATE TABLE baileys_dispatch (
  operation TEXT PRIMARY KEY,
  sid TEXT UNIQUE NOT NULL,
  state TEXT NOT NULL DEFAULT 'uncertain',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX baileys_dispatch_updated_idx ON baileys_dispatch(updated_at);

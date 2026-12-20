ALTER TABLE baileys_connection_events
  ADD COLUMN recovery_required BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN last_manual_at TIMESTAMPTZ;
UPDATE baileys_connection_events SET recovery_required = true WHERE status = 'invalid';
CREATE INDEX baileys_connection_events_created_at_idx ON baileys_connection_events(created_at);

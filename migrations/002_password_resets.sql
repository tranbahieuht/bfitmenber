CREATE TABLE IF NOT EXISTS bfit_member.password_resets (
  member_id text PRIMARY KEY REFERENCES bfit_member.members(id) ON DELETE CASCADE,
  digest text NOT NULL UNIQUE,
  expires bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS password_resets_expires ON bfit_member.password_resets(expires);
ALTER TABLE bfit_member.password_resets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE bfit_member.password_resets FROM PUBLIC;

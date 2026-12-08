CREATE SCHEMA IF NOT EXISTS bfit_member;
REVOKE ALL ON SCHEMA bfit_member FROM PUBLIC;

CREATE TABLE IF NOT EXISTS bfit_member.members (
  id text PRIMARY KEY, email text NOT NULL UNIQUE, salt text NOT NULL, verifier text NOT NULL,
  state text NOT NULL, revision integer NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS bfit_member.sessions (
  digest text PRIMARY KEY,
  member_id text NOT NULL REFERENCES bfit_member.members(id) ON DELETE CASCADE,
  expires bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expires ON bfit_member.sessions(expires);
CREATE INDEX IF NOT EXISTS sessions_member ON bfit_member.sessions(member_id);
CREATE TABLE IF NOT EXISTS bfit_member.auth_attempts (
  identifier text PRIMARY KEY, count integer NOT NULL, until bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS bfit_member.member_action_receipts (
  member_id text NOT NULL REFERENCES bfit_member.members(id) ON DELETE CASCADE,
  request_id text NOT NULL, fingerprint text NOT NULL, action text NOT NULL, at bigint NOT NULL,
  PRIMARY KEY (member_id, request_id)
);
CREATE INDEX IF NOT EXISTS receipts_at ON bfit_member.member_action_receipts(at);

ALTER TABLE bfit_member.members ENABLE ROW LEVEL SECURITY;
ALTER TABLE bfit_member.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE bfit_member.auth_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE bfit_member.member_action_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA bfit_member FROM PUBLIC;

-- BFit Member Beta: body tracking, coach administration and BANA monitoring.
-- Statements before the "PostgreSQL only" marker are also applied to local SQLite.

-- Account lifecycle managed by admins. Members without a row are active accounts
-- created before this migration.
CREATE TABLE IF NOT EXISTS bfit_member.member_access (
  member_id TEXT PRIMARY KEY REFERENCES bfit_member.members(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('active', 'invited', 'locked')),
  created_at BIGINT NOT NULL,
  created_by TEXT,
  updated_at BIGINT NOT NULL,
  deletion_requested_at BIGINT
);
CREATE INDEX IF NOT EXISTS member_access_status ON bfit_member.member_access(status);

-- Derived, transactionally maintained index of each member's state for admin lists.
CREATE TABLE IF NOT EXISTS bfit_member.member_summaries (
  member_id TEXT PRIMARY KEY REFERENCES bfit_member.members(id) ON DELETE CASCADE,
  summary TEXT NOT NULL,
  updated_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS member_summaries_updated ON bfit_member.member_summaries(updated_at);

-- Private body photo storage. Bytes are only served through an authorised, signed,
-- short-lived route. One photo per member, week and angle; earlier weeks are kept.
CREATE TABLE IF NOT EXISTS bfit_member.body_photos (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES bfit_member.members(id) ON DELETE CASCADE,
  week TEXT NOT NULL CHECK (length(week) = 10),
  angle TEXT NOT NULL CHECK (angle IN ('front', 'back')),
  at BIGINT NOT NULL,
  size INTEGER NOT NULL CHECK (size > 0 AND size <= 2000000),
  bytes BYTEA NOT NULL,
  UNIQUE (member_id, week, angle)
);
CREATE INDEX IF NOT EXISTS body_photos_member_week ON bfit_member.body_photos(member_id, week);

-- Admin identities are separate from Members. Passwords are scrypt verifiers and
-- every admin signs in with a TOTP second factor.
CREATE TABLE IF NOT EXISTS bfit_member.admin_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'coach')),
  salt TEXT NOT NULL,
  verifier TEXT NOT NULL,
  mfa TEXT NOT NULL,
  last_step BIGINT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS bfit_member.admin_sessions (
  digest TEXT PRIMARY KEY,
  admin_id TEXT NOT NULL REFERENCES bfit_member.admin_users(id) ON DELETE CASCADE,
  expires BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS admin_session_expiry ON bfit_member.admin_sessions(expires);
CREATE INDEX IF NOT EXISTS admin_session_admin ON bfit_member.admin_sessions(admin_id);

-- Coaches see only the members assigned to them. Owners see every member.
CREATE TABLE IF NOT EXISTS bfit_member.admin_assignments (
  admin_id TEXT NOT NULL REFERENCES bfit_member.admin_users(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES bfit_member.members(id) ON DELETE CASCADE,
  PRIMARY KEY (admin_id, member_id)
);
CREATE INDEX IF NOT EXISTS assignments_by_member ON bfit_member.admin_assignments(member_id);

-- Every programme change keeps the affected days before and after, for audit and restore.
CREATE TABLE IF NOT EXISTS bfit_member.program_versions (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES bfit_member.members(id) ON DELETE CASCADE,
  revision BIGINT NOT NULL CHECK (revision > 0),
  actor TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('MEMBER', 'BANA', 'ADMIN')),
  reason TEXT NOT NULL,
  at BIGINT NOT NULL,
  before_state TEXT NOT NULL,
  after_state TEXT NOT NULL,
  UNIQUE (member_id, revision)
);

-- Operational and audit events. Summaries never contain passwords, tokens, image data
-- or conversation text. Rows survive account deletion without the member reference.
CREATE TABLE IF NOT EXISTS bfit_member.operational_log (
  id TEXT PRIMARY KEY,
  member_id TEXT REFERENCES bfit_member.members(id) ON DELETE SET NULL,
  actor TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('MEMBER', 'BANA', 'ADMIN')),
  event TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('ok', 'rejected', 'error', 'pending', 'info')),
  summary TEXT NOT NULL,
  at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS operational_by_member ON bfit_member.operational_log(member_id, at);
CREATE INDEX IF NOT EXISTS operational_by_event ON bfit_member.operational_log(source, event, at);
CREATE INDEX IF NOT EXISTS operational_by_time ON bfit_member.operational_log(at);

-- Server-generated signing keys, created on first use. Never sent to the browser.
CREATE TABLE IF NOT EXISTS bfit_member.app_keys (
  name TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- PostgreSQL only
-- The application connects with the schema owner role. Row Level Security is enabled
-- without policies, so any other role is denied; authorisation is enforced on the server.
ALTER TABLE bfit_member.member_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE bfit_member.member_summaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE bfit_member.body_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE bfit_member.admin_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE bfit_member.admin_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE bfit_member.admin_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE bfit_member.program_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE bfit_member.operational_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE bfit_member.app_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bfit_member.member_access, bfit_member.member_summaries, bfit_member.body_photos, bfit_member.admin_users,
  bfit_member.admin_sessions, bfit_member.admin_assignments, bfit_member.program_versions, bfit_member.operational_log,
  bfit_member.app_keys FROM PUBLIC;

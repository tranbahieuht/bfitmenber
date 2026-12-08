-- Records which migration files have been applied, so the application can apply
-- missing ones at start-up and skip the work once the schema is current.
CREATE TABLE IF NOT EXISTS bfit_member.schema_migrations (
  name TEXT PRIMARY KEY,
  applied_at BIGINT NOT NULL
);

-- PostgreSQL only
ALTER TABLE bfit_member.schema_migrations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bfit_member.schema_migrations FROM PUBLIC;

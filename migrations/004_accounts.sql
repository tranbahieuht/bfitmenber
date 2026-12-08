-- BFit Member Beta: username sign-in and controlled test accounts.
-- Usernames are stored lower-case and validated by the application
-- (3–32 characters: a–z, 0–9, dot, underscore, hyphen). Members and admins
-- keep separate identities; a username never grants access across the two.
ALTER TABLE bfit_member.members ADD COLUMN IF NOT EXISTS username TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS members_username ON bfit_member.members(username);

-- Test accounts exist only for controlled testing. The server refuses their
-- sign-in and sessions on production and unless BFIT_ENABLE_TEST_ACCOUNTS=1.
ALTER TABLE bfit_member.member_access ADD COLUMN IF NOT EXISTS test_account INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS member_access_test ON bfit_member.member_access(test_account);

ALTER TABLE bfit_member.admin_users ADD COLUMN IF NOT EXISTS username TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS admin_users_username ON bfit_member.admin_users(username);

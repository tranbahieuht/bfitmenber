# Body tracking, BFit Admin and programme governance

## Data model

The member state (`bfit_member.members.state`, guarded by `revision`) stays the single source of truth. Every write goes through `saveState`, which in the same transaction refreshes the admin summary, appends operational log entries and, for programme changes, writes a version.

| Data | Where | Notes |
| --- | --- | --- |
| Body profile | `state.body.profile` | Birth date, optional gender, target/starting weight, training place, equipment notes, work nature, photo-sharing consent and its time. |
| Weekly check-ins | `state.body.weeks[monday]` | Weeks start on Monday in Asia/Ho_Chi_Minh. Re-updating a week merges into the same entry; earlier weeks are never rewritten. |
| Current weight | `state.life.profile.weightKg` | `recordWeight` writes the week entry and this value together, so profile, progress, BANA and admin read one number. |
| Coach governance | `state.coach` | Mode (AUTO/HYBRID/MANUAL), locks, BANA proposals, instructions. |
| Coach detail on activities | `activity.detail`, `activity.adminLock` | Exercise, sets, reps, intensity, rest, note; the lock stamp. Members can read but not change them. |
| Photos | `bfit_member.body_photos` | JPEG bytes, one per member, week and angle (`UNIQUE`). ≤ 2 MB. |
| Admin list index | `bfit_member.member_summaries` | Derived; rebuilt on every write. |
| History | `program_versions`, `operational_log` | Actor, time, source (MEMBER/BANA/ADMIN), outcome, reason, before/after snapshots. |

BMI is shown only for members aged 18 or over, as a reference. Nothing is inferred from photos.

## Photos and privacy

- Uploads are re-encoded in the browser (≤ 1600 px, JPEG). The server bounds the multipart body, decodes and resizes only valid JPEGs, and writes new JPEG bytes with metadata and trailing input removed. Uploads and private reads are rate limited. Photo mutations and their audit events share a transaction.
- Photos are never public. `/api/body/photo` requires an HMAC signature valid for 5 minutes **and** either the owner's session or an admin with access to that member whose member has enabled sharing. Every admin view is logged as `access.photo`. Responses are `private, no-store`.
- Retention: a photo stays until the member replaces it for the same week and angle, deletes it, or the account is deleted (rows cascade). Photos and personal data are not used to train AI; the optional external BANA adapter receives only minimal schedule data and only after the member opts in.

## Admin access

- Admin identities live in `admin_users`, separate from members. Passwords are scrypt verifiers. The sign-in form requests TOTP after a valid password, and each code is accepted once. Sessions last 12 hours in an `HttpOnly`, `SameSite=Strict` cookie, are deleted on sign-out and on password change.
- A database operator can explicitly enable password-only access for a specific owner via the private `app_keys` entry `admin-password-only:<admin-id>` with value `enabled`. This exception applies to Production and isolated local runs. Preview and coach accounts require TOTP. Resetting an owner with `--reset-admin` removes their exception and revokes sessions.
- Roles: **owner**, shown as *Super admin* (all members, coach management, permanent deletion, BANA intervention) and **coach** (assigned members only). Unassigned and unknown members both return 404.
- Admins and members sign in with a username or an email. Usernames are lower-case, 3–32 characters (a–z, 0–9, `.`, `_`, `-`), unique per table. Username-only accounts get a `*.bfit.invalid` placeholder address that never receives mail; invitations and resets for them return a single-use link to the admin instead.
- Every admin page checks the session on the server before reading data. Every admin API checks origin, session, rate limit (240/min), role and member access.
- Admins never see passwords. Members are created as *invited* with a random verifier; the member sets a password through a single-use link valid 7 days. Without mail configuration the link is shown once to the admin.
- Admins do not receive private BANA conversations, journal reflections or decision tokens (`adminView`).
- Locking an account ends its sessions and pending reset links. Permanent deletion needs a recorded deletion request, the owner role and the member's email as confirmation; the audit entry is kept without the member reference.

## Programme governance

- **AUTO** – BANA builds and optimises. **HYBRID** (default once a coach intervenes) – BANA optimises around locks and instructions. **MANUAL** – BANA drafts proposals that wait for review.
- Locks cover an activity, a day, a category for a week, or a whole week, with an optional expiry. Locked activities are stamped `locked`, so every existing BANA path refuses to change them; expired locks are released on the next read. Locks never bypass safety checks.
- `checkPlan` validates admin edits: no overlaps, no removed or shortened sleep (7 h, 8 h under 18), no fewer meals, no hard intensity when the member reported limits, at most 120 minutes of movement per day. Warnings cover new sessions with limits, low-recovery weeks and long work days.
- Proposals and regenerations never touch the live schedule until approved. If building fails, the last valid programme stays in place and the error is logged for BANA Monitoring.
- Every admin save carries `expectedRevision`. A newer change by the member or BANA returns 409 with the latest data; nothing is overwritten.
- Restoring a version re-applies its "before" snapshot for today and later days and records a new version.

## Weekly check-in and BANA

`weeklyReview` reads weight history, energy, sleep, programme fit, difficulties, completion and limits. It changes the next week's intensity only on sustained or combined signals, never on one weigh-in, never changes the weight target, and flags rapid weight change for human support instead of reacting. In MANUAL mode or a frozen week the result is a pending proposal.

## Test accounts

`npm run db:seed -- --test-accounts` creates `test1`…`test5` (password `TEST_ACCOUNT_PASSWORD`, default `pass123`), each a normal member with its own state, programme, progress, photos and BANA memory, flagged `member_access.test_account = 1`. The server refuses their sign-in and ends their sessions unless `BFIT_ENABLE_TEST_ACCOUNTS=1`, and always on production (`VERCEL_ENV=production`). Re-running the seed keeps their data; `--reset-test-passwords` restores the default password. Members with no programme start in onboarding after signing in.

## Bootstrap and operations

1. Migrations apply themselves on the first database query of each deployment (recorded in `schema_migrations`, serialised by advisory lock 294827/1). `BFIT_POSTGRES_URL=… npm run db:migrate` does the same by hand.
2. Create the super admin: `BFIT_POSTGRES_URL=… ADMIN_INITIAL_PASSWORD=… npm run db:seed`. If the authenticator is lost, run it again with `--reset-admin`. Further owners can be created with `npm run admin:create -- --email … --allow-additional-owner`.
3. Optional: set `BFIT_MEDIA_SECRET` (32+ characters) in Vercel; otherwise a key is generated in `app_keys`.
4. Configure `BFIT_APP_ORIGIN`, `BFIT_RESET_MAIL_KEY` and `BFIT_RESET_MAIL_FROM` so invitations and resets are mailed.

PostgreSQL row-level security is enabled on the new tables with no policies, and `PUBLIC` privileges are revoked: only the application's owning role can read them. Keep that role server-side.

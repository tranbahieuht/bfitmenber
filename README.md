# BFit Member · BANA Beta

BANA connects the BFit Member programme, daily schedule, conversations, and personal data in one application.

## Run locally

Use Node.js 22.13 or newer.

```sh
npm ci
npm run dev
```

Open [BFit Member](http://localhost:3000). Register a local account and finish onboarding to create your first programme. The signed-out shell opens the account form.

Copy `.env.example` to `.env.local` when you need configuration. With no AI provider configured, the authenticated application uses the same scheduling and safety rules with local Vietnamese intent recognition. To use an LLM, configure either the HTTPS adapter or the OpenAI Responses API on the server. Each member controls whether BFit can send their messages and a limited scheduling context to that provider.

## Account storage

Local development defaults to SQLite in `.bfit`. On Vercel the runtime accepts the Neon integration's `DATABASE_URL` or an explicit `BFIT_POSTGRES_URL` override. Apply the schema with `npm run db:migrate` using an explicit `BFIT_POSTGRES_URL`, or run `migrations/001_member_postgres.sql` in the PostgreSQL console for the intended environment. Use a database role that owns the private `bfit_member` schema. Keep the connection string server-side and enable TLS for a hosted database.

To transfer a persistent SQLite installation, set `BFIT_SQLITE_IMPORT_FILE` to the absolute path of a consistent SQLite snapshot and run `npm run db:import-sqlite` against the migrated destination. The transfer preserves Member IDs, password verifiers, schedules, account revisions and action receipts. It rolls back on conflicting destination records. Members sign in again after the transfer.

## Password recovery

Apply migration `002_password_resets.sql` to the intended PostgreSQL database. The migration command applies both SQL files in order. Configure the canonical HTTPS `BFIT_APP_ORIGIN`, a Resend server key in `BFIT_RESET_MAIL_KEY` and a verified sender in `BFIT_RESET_MAIL_FROM`. The app uses an expiring single-use link and revokes prior sessions after a successful reset. The mail fixture in the local browser suite receives synthetic messages on loopback. [Resend Send Email API](https://resend.com/docs/api-reference/emails/send-email)

## Body tracking and BFit Admin

Migrations `003_body_admin.sql`, `004_accounts.sql` and `005_migration_ledger.sql` are applied automatically: on first use each server instance applies any file in `migrations/` not yet recorded in `bfit_member.schema_migrations`, under the same advisory lock as `npm run db:migrate` (local SQLite migrates itself too). The database role must own the `bfit_member` schema. It adds access status, summaries, private body photos, admin identities, assignments, programme versions and the operational log.

Create the initial accounts from a trusted machine against the intended database. No password is hard-coded:

```sh
BFIT_POSTGRES_URL=postgres://… npm run db:migrate   # optional; the server also does this
BFIT_POSTGRES_URL=postgres://… ADMIN_INITIAL_PASSWORD=… npm run db:seed                    # super admin tranbahieu
BFIT_POSTGRES_URL=postgres://… ADMIN_INITIAL_PASSWORD=… npm run db:seed -- --test-accounts  # plus test1…test5
```

The seed can run again safely: existing accounts are kept unchanged. It prints the super admin's TOTP secret once, on creation (or with `--reset-admin`, which also replaces the password from `ADMIN_INITIAL_PASSWORD`). Add the secret to an authenticator app and sign in at `/admin/login` with the username, password and 6-digit code. Owners (shown as **Super admin**) create coach accounts in **Cài đặt** and assign members from each member's profile. The member interface never links to `/admin`.

Members sign in with a username or an email. Test accounts `test1`…`test5` sign in only where the server sets `BFIT_ENABLE_TEST_ACCOUNTS=1`, and never on the production deployment (`VERCEL_ENV=production`): set the variable for the Preview environment only.

## Verify

```sh
npm run lint
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

The browser suite runs the production build on localhost against local SQLite and a PostgreSQL engine accessed through TCP using PGlite. It creates isolated databases, restarts the application, and uses separate browser profiles. Set `BFIT_TEST_BROWSER` to use an installed Chromium browser.

- [Architecture, TimeLife and API contracts](docs/bana-beta.md)
- [Feature matrix, verification and operational checklist](docs/bana-quality.md)
- [Body tracking, admin and governance](docs/body-admin.md)

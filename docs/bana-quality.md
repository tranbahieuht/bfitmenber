# BANA Beta verification and feature matrix

## Product refinement acceptance, 8 December 2026

This release keeps the existing Next.js application, account API, and SQLite/PostgreSQL storage. The sidebar has five destinations. Account controls open from the avatar and group profile, BANA preferences, general settings, and support. Hôm nay shows up to three upcoming activities and keeps its four-pillar summary. Hành trình uses a single trend chart and a collapsed check-in. Approved task batches and their undo links stay in the original BANA conversation.

| Area | Status | Evidence |
| --- | --- | --- |
| Account menu and responsive navigation | PASS | Edge opens the menu using the keyboard, restores focus on Escape, closes on outside click, and opens Settings from a mobile viewport. Six views pass horizontal overflow checks at 320, 375, 390, 768, 1024, 1280, 1440 and 1920 px. |
| Registration, sessions, account isolation and profiles | PASS | Both browser runs exercise sign-up, onboarding, denied cross-account writes, conflicting revisions, invalid origin, logout, re-login and persistence in a fresh browser context after a server restart. |
| Password recovery and migration | PASS | Both databases run the full flow using a loopback mail fixture. A valid link changes the password, invalidates the old session, rejects replay, and permits sign-in with the new password. Unknown addresses receive the same acknowledgement. |
| Real recovery-email delivery | BLOCKED | Requires a Resend API key, verified sender and canonical HTTPS origin in the target environment. |
| Journey and shared activity state | PASS | The browser records a completion and opens Journey. It changes the chart to 30 days and saves energy, programme fit and a note. Service tests distinguish zero from missing data and exclude recorded recovery holds. |
| TimeLife, chat, and unexpected meetings | PASS | Edge applies a task proposal in chat and sees its committed state after reload. It also applies a 17:00–20:00 meeting, verifies dinner moves to 20:00 and bedtime stays at 22:15. Service tests cover undo, deadlines, repeated tasks, travel, dependencies and overload. |
| Movement, meals and recovery | PASS | Service tests cover 45-minute gym to 10-minute at-home activity, low-energy holds, approved workout moves, nutrition filters, music and journaling breaks, and differences when two profiles submit the same work. Estimates and menu guidance have the scope described in the existing feature matrix. |
| Vietnamese memory and model safety | PASS | Tests cover a confirmed afternoon preference, removing a memory, structured request validation, invalid provider output and attempts to override server instructions. |
| Credentialed AI requests | BLOCKED | The provider contract and failure handling were verified with controlled responses. Live calls require credentials and a configured model. |
| Hosted rollout of this refinement | NOT TESTED | Production serves the previous deployment. The new application and migration were exercised locally. |
| Database per-Member policies independent of the backend role | NOT TESTED | RLS is enabled on the private tables. The trusted owner connection relies on backend session checks to enforce Member isolation. |
| Frame pacing and production latency on real devices | NOT TESTED | The local suite checks layout and interaction in Edge with reduced motion, and the production build generates lazy-loaded chunks. |

The QA loop found two regressions in the new interfaces. The Journey check-in selector included option text in its accessible label, so the fields now expose a dedicated label. The chat completion message and its undo button shared a text node in the test locator, so the status now has its own element and the browser test also checks the API decision. Both browser runs passed after the fixes. A parser regression that treated “không thích tập buổi sáng” as a positive preference was covered and corrected before the final service run.

Latest local results passed with **36 unit and service tests**, **2 Edge end-to-end journeys**, lint, type checking and build. `npm audit --omit=dev` returned zero known production dependency advisories. The source scan looked for common secret formats and tracked credential files. It found the environment template. Runtime access checks, hashed reset tokens, additive migrations, revision checks and transaction behavior were verified in the targeted tests.

Visual inspection used the built app with a synthetic account on a 1440 px desktop and a 375 px mobile viewport. The empty Journey chart reserves less space while keeping the date controls accessible.

To roll out this refinement, approve the target deployment, apply [migration 002](../migrations/002_password_resets.sql) to that target, then configure the verified sender if enabling password recovery. The [setup guide](../README.md#password-recovery) lists the required variables.

## Audit of the existing Member product

| Area | Finding | Account-backed implementation |
| --- | --- | --- |
| Hôm nay | The guest seed supplied completed activities, an upcoming activity and progress. Guest edits wrote to browser storage. | Uses the signed-in civil date, execution plan, completion and check-ins. The signed-out shell leads to the account form. |
| BANA | Guest chat generated scripted replies and schedule changes in the browser. | Conversations and proposals are created by the server, checked against the account schedule and saved under the authenticated Member. |
| Lịch trình | The guest timeline and work adjustments relied on seed activities. The flexible-task planner treated every approved meal and work frame as permanently occupied. | The simple work form uses the same fixed-work planning operation as chat. Batch planning combines work and travel with eligible meal and workout windows, adds appropriate breaks, and preserves protected items. |
| Chương trình | The guest view synthesized three sample weeks. Onboarding committed the programme before receiving the optional Life Profile. | Week and day selectors read approved Member weeks plus changes to daily execution. Initial onboarding saves the relevant Life Profile fields with the programme in one write. |
| Hành trình | The guest seed generated progress and the browser held reflections. | Progress and reflections use the account’s baseline, actual completion and notes. The coaching section saves preparation notes for the Member. |
| Cài đặt | The guest name and preferences were seeded and persisted locally. | Identity, permissions, data export, profile, allergies, memory and notification preferences read the authenticated account. Browser storage only signals a change to other tabs. |

## Feature matrix

| Feature | Status | Coverage or limit |
| --- | --- | --- |
| Member registration and 4-pillar onboarding | Implemented and tested | Two Member records produce different meals, movement, sleep and breaks from confirmed profiles. |
| Optional Life Profile, allergens, settings and consent | Implemented and tested | Confirmed metadata and optional activity and nutrition inputs are stored with per-field provenance. |
| TimeLife fixed work, preview/diff, history and undo | Implemented and tested | The calendar form and work changes through chat share the fixed-work scheduler. Flexible meals and movement can be reorganized around work. |
| Flexible and recurring tasks | Implemented and tested | Day-level preview and apply with travel, deadlines, dependencies, splitting and infeasibility. A recurring task is evaluated when an eligible date is planned. The bounded optimizer may need a different input for tightly coupled fixed tasks. |
| Vietnamese intent and multiple-task intake | Implemented and tested | Built-in rules cover supported phrases. Natural language outside that vocabulary needs a configured provider or clarification. |
| Direct LLM adapter | Implemented but not verified | Direct OpenAI wiring and structured schema are present. A credentialed call is required to validate the live provider. Adapter failures and invalid payloads are tested locally. |
| Workout design and short alternatives | Implemented and tested | Light-to-moderate planning with declared equipment and conservative alternatives. Detailed progression across seasons and wearable-based adjustment are outside this implementation. |
| Nutrition intelligence | Partially implemented | Uses a tagged meal catalog, allergen filtering, adult energy estimates and meal logging. A comprehensive Vietnamese food database and individualized nutrient targets would require additional evidence and validation. |
| Mood, energy, stress, recovery and safety routing | Implemented and tested | Self-reported data and conservative response guards. Recovery is an estimate and the safety trigger list cannot cover every wording. |
| Weekly adaptation | Implemented and tested | Current pending workouts can be moved or shortened. Transfers within the same week retain a single completion credit. An approved work schedule in the next eligible week can establish its baseline from the saved profile and feedback. |
| Memory and behavioral learning | Partially implemented | View, edit, delete and expire confirmed memory. Movement-time guidance uses opt-in completion history. Learning about meals, task duration and other preferences is limited. |
| Proactive recommendations | Implemented and tested | In-app triggers run on updates and while Member is open. Delivery while the application is closed is not implemented. |
| Conversation, streaming, retries and permission controls | Implemented and tested | Processing stages stream to the browser, with a persisted final result, idempotent retries and structured cards. |
| Full natural-language write tool catalog | Partially implemented | Direct Member UI covers most edits. Only supported chat actions are enabled, and the provider can only propose validated intents. |
| Account-backed persistence | Implemented and tested | SQLite and PostgreSQL through PGlite on localhost retain Member data and replay receipts. A read-only SQLite transfer imports Member records into a migrated PostgreSQL schema and aborts if a destination record differs. |
| Application security and privacy | Implemented and tested | Ownership, revision and origin checks, request limits, account removal, memory deletion and export. Private PostgreSQL tables enable RLS. The application authorizes the owning Member before the schema owner executes a query. |
| Push notifications and wearable ingestion | Not implemented | The current application uses active-session in-app notifications and self-reported data. |
| Live provider, hosted PostgreSQL and external review | Blocked | Hosted credentials and deployment access were unavailable for the verification run. Provider behavior with live credentials, production data retention and production latency need operational verification. |

## Automated coverage

- `npm test` exercises the existing weekly and fixed-work flows and adds Life Profile, consent and safety behavior, typed task capture, constrained planning, preview verification, timezones, notice rules and protected health slots.
- `npm run test:e2e` runs the built Next.js app against SQLite and the PostgreSQL wire protocol with PGlite. It checks additive migrations, onboarding, chat edits and undo, a calendar work block, weekly workout transfers, queued task previews, completion, isolation, concurrency, idempotency, account deletion and sign-in from a clean browser profile after an application restart.
- `npm run lint`, `npm run typecheck` and `npm run build` verify the production application.

### Results for the 8 December 2026 local run

Lint, type checking, the production build and all 30 unit and service checks passed. Both Edge end-to-end runs passed against isolated SQLite and PostgreSQL through PGlite. Each run exercised two distinct Member profiles, six screens at widths of 320, 390, 768, 1024 and 1440 pixels, and recovery of account data in a new browser profile after an application restart. PostgreSQL migration and a repeated SQLite transfer passed locally. The provider contract was exercised with controlled responses. `npm audit --omit=dev` returned zero known production dependency advisories.

| Acceptance case | Local evidence |
| --- | --- |
| 01 · New member | Browser onboarding creates a confirmed profile and four-pillar programme. |
| 02 · Unexpected meeting | Existing scheduling tests cover a conflicting meeting and preserve fixed commitments. The browser exercises overtime from chat through review and apply. |
| 03 · Ten-minute session | Service tests verify a shortened exercise and a bounded fallback around a conflict. |
| 04 · Overload | Solver tests and the browser show why an impossible day cannot be applied. |
| 05 · Little sleep | A Vietnamese sleep report becomes a check-in and eligible future movement is paused. |
| 06 · Allergies | Catalog tests exclude flagged ingredients, and the browser saves the declared restriction. |
| 07 · Workout cancellation | A verified move uses an available later day, preserves the weekly denominator and supports undo before the affected slots change. |
| 08 · Profile update | Service tests verify revised workout duration and timing, with protected sleep unchanged. |
| 09 · Memory | A confirmed avoid-morning preference affects scheduling and can be deleted. |
| 10 · Duplicate action | The same request and chat entry are replayed without creating duplicates. |
| 11 · Separate members | Independent accounts use different physical profiles, goals, work, meals and breaks. A session from one Member cannot act on the other Member’s account. |
| 12 · Provider failure | Transport fixtures cover invalid structured data and a local fallback. |
| 13 · Undo | Service and browser tests restore earlier schedules after a work change and a workout transfer. |
| 14 · Midnight and timezone | Tests cover midnight, Monday rollover, overnight sleep and conversion in Vietnam and Los Angeles. |
| 15 · Locked events | Scheduling tests preserve locked dates, protected sleep and existing commitments. |
| 16 · UI synchronization | Browser goes from chat to TimeLife after apply, and the programme projection reads the same schedule changes. |
| 17 · Concurrent modification | Two requests with the same revision produce one successful write and one conflict. |
| 18 · Untrusted input | Unsupported provider actions and prompt-override requests fail before execution. |
| 19 · Proactive recommendations | Trigger tests verify opt-in, quiet hours and deduplication. |
| 20 · Natural Vietnamese | Tests cover relative dates, explicit times, minutes, multiple tasks and missing duration. Unrecognized phrasing can ask for clarification. |

## Security and deployment checks

- Configure an explicit HTTPS origin and private hosted `BFIT_POSTGRES_URL` for Vercel. Run the additive PostgreSQL migration on an approved staging database first. Transfer a vetted SQLite snapshot only when there is an existing persistent store to transfer. Keep provider secrets on the server. [Vercel runtime filesystem](https://vercel.com/docs/functions/runtimes)
- Review provider retention, account settings and legal terms before enabling provider consent for members. `store: false` controls Responses storage, with provider monitoring and retention dependent on the account and product settings. [OpenAI data controls](https://developers.openai.com/api/docs/guides/your-data)
- Confirm data export and deletion with a disposable account. Database deletion cascades to sessions and receipts. Separately manage retention and encryption of backups and provider records.
- Run the credentialed provider smoke test with synthetic data. Confirm intent schema, latency and refusal handling.
- Review the classifier and all user-facing health guidance with a qualified reviewer before use with real members. Add an operational process for safety reports and monitor quality after launch. The code offers conservative escalation for explicit symptoms and self-harm phrases. [MedlinePlus emergency guidance](https://medlineplus.gov/ency/patientinstructions/000593.htm)

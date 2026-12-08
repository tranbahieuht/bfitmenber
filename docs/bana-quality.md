# BANA Beta verification and feature matrix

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

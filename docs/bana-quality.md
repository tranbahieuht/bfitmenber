# BANA Beta verification and feature matrix

## Feature matrix

| Feature | Status | Coverage or limit |
| --- | --- | --- |
| Member registration and 4-pillar onboarding | Implemented and tested | Creates an approved programme and reuses the Member date picker and schedule. |
| Optional Life Profile, allergens, settings and consent | Implemented and tested | Confirmed metadata and optional activity and nutrition inputs are stored with per-field provenance. |
| TimeLife fixed work, preview/diff, history and undo | Implemented and tested | The calendar form and chat share the fixed-work scheduler. Flexible meals and movement can be reorganized around work. |
| Flexible and recurring tasks | Implemented and tested | Day-level preview and apply with travel, deadlines, dependencies, splitting and infeasibility. A recurring task is evaluated when an eligible date is planned. |
| Vietnamese intent and multiple-task intake | Implemented and tested | Built-in rules cover supported phrases. Natural language outside that vocabulary needs a configured provider or clarification. |
| Direct LLM adapter | Implemented but not verified | Direct OpenAI wiring and structured schema are present. A credentialed call is required to validate the live provider. Adapter failures and invalid payloads are tested locally. |
| Workout design and short alternatives | Implemented and tested | Light-to-moderate planning with declared equipment and conservative alternatives. Detailed progression across seasons and wearable-based adjustment are outside this implementation. |
| Nutrition intelligence | Partially implemented | Uses a tagged meal catalog, allergen filtering, adult energy estimates and meal logging. A comprehensive Vietnamese food database and individualized nutrient targets would require additional evidence and validation. |
| Mood, energy, stress, recovery and safety routing | Implemented and tested | Self-reported data and conservative response guards. Recovery is an estimate and the safety trigger list cannot cover every wording. |
| Weekly adaptation | Implemented and tested | Current pending workouts can be moved or shortened. A member can approve a transfer to a later day in the same week with a single weekly completion credit. Broader reprioritization is done in the next weekly review. |
| Memory and behavioral learning | Partially implemented | View, edit, delete and expire confirmed memory. Movement-time guidance uses opt-in completion history. Learning about meals, task duration and other preferences is limited. |
| Proactive recommendations | Implemented and tested | In-app triggers run on updates and while Member is open. Delivery while the application is closed is not implemented. |
| Conversation, streaming, retries and permission controls | Implemented and tested | Processing stages stream to the browser, with a persisted final result, idempotent retries and structured cards. |
| Full natural-language write tool catalog | Partially implemented | Direct Member UI covers most edits. Only supported chat actions are enabled, and the provider can only propose validated intents. |
| Security and privacy | Implemented and tested | Ownership, revision checks, origin checks, limits, account removal, memory deletion and export. Deployment security and data retention require operational verification. |
| Push notifications and wearable ingestion | Not implemented | The current application uses active-session in-app notifications and self-reported data. |
| Live provider, production infrastructure and external review | Blocked | Requires provider credentials, approved deployment configuration and the operating team’s sign-off. |

## Automated coverage

- `npm test` exercises the existing weekly and fixed-work flows and adds Life Profile, consent and safety behavior, typed task capture, constrained planning, preview verification, timezones, notice rules and protected health slots.
- `npm run test:e2e` runs the built Next.js app with real SQLite and two separate sessions. It checks an additive migration, onboarding, streaming chat edits and undo, weekly workout transfers, queued task drafts, account isolation, concurrent requests, idempotency, browser layout and account deletion.
- `npm run lint`, `npm run typecheck` and `npm run build` verify the production application.

### Results for the 8 December 2026 local run

Lint, type checking and the production build passed. All 27 automated unit and service checks passed. The Edge end-to-end suite passed against an isolated SQLite store and verified layout widths from 320 to 1440 px. The provider contract was exercised with controlled test responses. `npm audit --omit=dev` returned zero known production dependency advisories during this run. Production credentials and deployment were outside the local run.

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
| 10 · Duplicate action | The same request and chat entry are replayed through SQLite without creating duplicates. |
| 11 · Separate members | Two browser contexts validate isolation and reject an account ID from the wrong session. |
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

- Configure an explicit HTTPS origin and private persistent `BFIT_DATA_DIR`. Keep provider secrets on the server. SQLite application authorization is by session and ownership checks.
- Review provider retention, account settings and legal terms before enabling provider consent for members. `store: false` controls Responses storage, with provider monitoring and retention dependent on the account and product settings. [OpenAI data controls](https://developers.openai.com/api/docs/guides/your-data)
- Confirm data export and deletion with a disposable account. Database deletion cascades to sessions and receipts. Separately manage retention and encryption of backups and provider records.
- Run the credentialed provider smoke test with synthetic data. Confirm intent schema, latency and refusal handling.
- Review the classifier and all user-facing health guidance with a qualified reviewer before use with real members. Add an operational process for safety reports and monitor quality after launch. The code offers conservative escalation for explicit symptoms and self-harm phrases. [MedlinePlus emergency guidance](https://medlineplus.gov/ency/patientinstructions/000593.htm)

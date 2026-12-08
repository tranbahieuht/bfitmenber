# BANA Beta architecture

## Responsibilities

| Layer | Implementation |
| --- | --- |
| User understanding | The first programme and onboarding inputs share one account write. Goals, working times, meals, and sleep come from the primary profile. The Life Profile adds age, physical measurements, exercise capacity, travel, food restrictions and preferred breaks. Each saved Life Profile field records source, confidence and update time. |
| Orchestration | The BANA service checks explicit safety phrases and structured Vietnamese input first. Ambiguous messages may go to a configured AI provider when the member has opted in. |
| Context and memory | The current civil date, bounded recent conversation and minimal event descriptors form the provider context. Confirmed planning memories are available to local scheduling. Learned rotation of workout times uses prior completions and skips only when enabled. |
| Intent recognition | Local Vietnamese rules, an HTTPS intent adapter and a direct OpenAI Responses adapter produce validated intent objects. The provider returns an interpretation, with the server deciding what the member can review or apply. |
| Action execution | Authenticated handlers check ownership, revision, request identity, and tool constraints before transaction commit. Timed work uses TimeLife and health data remains in the account store. |
| Wellness and feedback | Deterministic helpers choose movement, nutrition and recovery guidance, generate a weekly baseline, and read daily execution, check-ins, meal logs and activity feedback. |
| Proactive recommendations | Member mutations and an active-tab scan evaluate triggers without using the LLM. In-app notices honor category preferences, quiet hours and deduplication. |

## TimeLife

Dates are civil dates in the selected member timezone. Event times use integer minutes after local midnight. Sleep can continue into the following civil day. A time change affects the interpretation of subsequent requests, while saved events retain their civil date and wall time.

### A fixed job entered now

The work block from the calendar or chat becomes the anchor. Protected sleep, recovery, external commitments, member-locked events, ongoing activities and finished activities constrain the rest of the day. A generic programme work frame can be trimmed around a concrete job and a moved meal or workout while the rest of that frame remains available in the schedule.

The solver searches eligible windows around the current times. It first preserves duration. If an exercise conflict remains and the member’s recovery and declared limits allow it, it tries 15, 10, 5, or 3 minutes of light movement. A meal retains its duration. When there is no valid solution, the operation returns an explanation and preserves the current schedule.

### Flexible and recurring tasks

A task can carry fixed or flexible timing, an optional duration, a same-day deadline, priority, energy demand, minimum segment size, travel before the task, and dependencies. Daily occurrences are derived from a weekly weekday pattern and optional end date. Missing duration is surfaced for review. The engine uses stable occurrence IDs when projecting work into the calendar.

The day planner starts with the approved programme and any saved events. It places independent fixed tasks and their travel first, reusing the same optimizer as the calendar block and chat. The next pass builds three candidate schedules ordered by deadline, priority, or duration. It checks prerequisites, time windows, overnight carry and protected sleep. It can split permitted tasks. Scoring in `lib/timelife.ts` accounts for priority, timing, event count, splits and low energy. For open slots after a longer job it can add up to two short breaks suited to the member’s preference and recovery. A required task with missing duration, unmet dependencies or insufficient capacity makes the result infeasible.

Preview is read-only. The link from a saved chat task draft opens the date and requests the preview automatically. Apply requires the account revision and a fingerprint of the preview. The server recomputes the plan, checks every affected activity against protected intervals and conflicts, and commits the version with its history and undo entry. The bounded search can leave work for review when it finds no safe arrangement.

### Weekly care

Each approved week keeps its baseline. A date’s execution plan can supersede the baseline while retaining activity identifiers and completion records. The Member UI shows the selected day and the four pillars. Relevant preferences and recent feedback influence subsequent weeks. A lower duration limit or a change to the preferred time can adjust pending workouts in the current week. Explicit constraints and a low-recovery check-in pause eligible upcoming movement without altering locked or completed events. A member can preview and approve a move to an available later day in the same week, or undo it while the relevant slots remain valid. The deferred activity retains a link to the original so that the weekly total counts it once.

If the Member schedules work in the next eligible week before reviewing that week, the planner prepares a baseline from the saved profile and feedback. It saves the baseline only when the work schedule succeeds. Existing approved weeks keep their baselines.

Onboarding validates a confirmed sleep target before building the week. It accepts recorded short sleep separately in check-ins. The sleep target requires at least seven hours, or eight hours for members aged 13–17. Scheduling keeps the approved sleep interval intact. [CDC recommendations by age](https://www.cdc.gov/sleep/about/index.html#getting-enough-sleep)

## Account data

The server resolves the Member from the session cookie. Account state contains the approved weeks, execution by civil date, tasks, settings, conversations, health preferences and completion records. The application reads daily execution by date and falls back to an approved weekly baseline for dates with no execution record. The six views use this same resolution.

SQLite and PostgreSQL use the same API. PostgreSQL stores state in a private schema with foreign keys, a unique email, indexed sessions, and one receipt per Member and request ID. The receipt and revision update commit in a single transaction. PostgreSQL enables RLS and denies public table access. The trusted backend connects as the schema owner. The application enforces per-account authorization with session and ownership checks.

Nutrition suggestions use a small catalog with tagged ingredients, preparation time, dietary preference, and budget bands. Unspecified ingredient restrictions use a general safety response. An optional adult energy estimate uses Mifflin–St Jeor and broad activity bands from FAO/WHO/UNU. The result is approximate and rounded. When asked about macros, BANA can show the general adult reference ranges for the distribution of energy. [Mifflin–St Jeor study](https://pubmed.ncbi.nlm.nih.gov/2305711/) · [FAO energy requirements](https://www.fao.org/4/Y5686e/y5686e07.htm) · [National Academies macronutrient ranges](https://www.ncbi.nlm.nih.gov/books/NBK610333/)

## API contracts

All private writes use the session cookie and a matching origin, with request-size and input-schema limits. The server derives identity from the session and verifies it against the request. A concurrent edit returns `409` with the latest snapshot when appropriate.

| Endpoint | Contract |
| --- | --- |
| `POST /api/session` | Register, log in, log out, confirm account deletion, request a password reset, or redeem a password-reset link. |
| `GET /api/member` | Read the current authorized account, revision and personal state. |
| `PUT /api/member` | Update allowed editable fields and daily completion. Server-managed life data, conversations, programmes and audit history are carried forward from stored state. |
| `PATCH /api/member` | Save onboarding, approve a week, place a work block, accept or dismiss a BANA proposal, or undo a valid schedule version. |
| `POST /api/bana` | Submit a message with account ID, civil date, thread and entry ID. Returns one persisted reply and any structured proposal or task draft. The optional `Accept: application/x-ndjson` streams processing stages followed by a committed result envelope. |
| `POST /api/life` | Invoke one action with `{ accountId, revision, requestId, action }`. Actions cover Life Profile, consent, check-ins, memory, task CRUD/import, preview/apply, meal logs, feedback and notice preferences. |

`tasks.preview` returns proposed changes, unscheduled tasks and `planKey`. `tasks.apply` expects `expectedRevision` and `expectedPlan`. `movement.preview` and `movement.defer` use the same preview verification for a workout transfer. `movement.undo` restores a valid previous schedule. A BANA task draft may be imported once by its owner during its validity window. Member actions and provider output are validated against separate schemas.

The chat workspace applies an accepted single-date task draft through the same preview and apply commands as TimeLife. It records the resulting proposal ID so the confirmation and undo link survive a reload. When an unexpected meeting needs a limited adjustment outside the original meal window, BANA proposes a one-day exception and preserves meal duration, protected rest and locked commitments.

Journey uses the current execution plan and the approved daily baseline. An observed day with zero completed activities stays distinct from an unobserved day. A deferred workout follows its replacement date and a recorded recovery hold removes that workout from the affected denominator. Check-ins and notes are stored together and inform future weekly adjustments.

Password recovery responds uniformly for valid email inputs, rate-limits submission, and delivers an expiring link via Resend. The database stores only token hashes. A successful reset updates the password verifier and removes account sessions in one transaction. [OWASP password recovery guidance](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html)

The optional HTTPS intent adapter receives bounded JSON and returns an object accepted by `intentSchema` in `lib/server/bana-service.ts`. Direct OpenAI requests use strict structured output, `store: false` and an upstream event stream. BFit validates the completed provider event and executes locally. The Member interface receives processing stages and the persisted result, while intermediate provider content stays on the server. [Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create) · [Streaming events](https://developers.openai.com/api/reference/resources/responses/streaming-events)

## SQLite migration

`lib/server/account-storage.ts` retains the current local `members` and `sessions` tables. Migration 1 adds an account-scoped action receipt table and indexes, sets `PRAGMA user_version`, and preserves old account JSON. New fields are optional. Receipts store a request fingerprint and action type without conversation bodies, passwords or detailed health values.

Migration 2 adds hashed password-reset tokens with a foreign key and expiry index. The account JSON update uses a compare-and-swap revision. When a receipt is required, both writes share a SQLite transaction. Keep one writable, private, persistent data volume for the application instance. Back up that volume before enabling a new app build. A rollback should use a previous application build that understands the existing account format or restore a separately verified snapshot.

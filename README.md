# CarProof AI

## Earlier hosted releases

**Private app:** [Sign in or create your private workspace](https://carproof-ai-app.onrender.com/).

**Public read-only demo:** [Open the sample mileage investigation](https://carproof-ai-demo.onrender.com/demo?case=mileage). Hosted on Render Free; the first request after inactivity can take about a minute.

CarProof AI helps used-car buyers reconcile listings and service records before paying. It extracts evidence from text and scanned PDFs, shows dated odometer history, opens original source pages, and turns unresolved findings into seller questions. Private workspaces add vehicle comparison, buyer-entered purchase budgets, and printable or JSON reports. The portfolio demo is read-only and runs on synthetic fixtures without credentials.

## Run the portfolio demo locally

Use Node 24.24.0 and run these commands from a clean checkout.

```bash
npm ci
npm run build:portfolio
PORT=3005 npm run preview:portfolio
```

Open the [mileage case](http://127.0.0.1:3005/demo?case=mileage). The hosted links above point to earlier builds. For production status and verification, see the [development summary](docs/PROJECT_DEVELOPMENT_SUMMARY.md) and [staging readiness](docs/STAGING_AND_RELEASE_READINESS.md).

## Architecture

```mermaid
flowchart LR
  Browser["React + TypeScript + Vite"] --> API["Express API"]
  Browser -. lazy PDF preview .-> Viewer["PDF.js bundled viewer and worker"]
  Viewer --> API
  API --> Auth["Neon Managed Auth session"]
  API --> DB["Neon PostgreSQL: cases, jobs, facts, reports, quotas, pgvector"]
  API --> Originals["Authorized originals: local filesystem or private object storage"]
  API --> Worker["Leased PostgreSQL extraction worker"]
  Worker --> DB
  Worker --> Originals
  Worker --> Gemini["Gemini generation and embeddings"]
  API --> Gemini
  API -. portfolio mode .-> Fixtures["Read-only synthetic fixtures"]
```

```mermaid
flowchart TD
  Upload["Owned PDF upload"] --> Job["Validated upload and durable extraction job"]
  Job --> PDF["Bounded PDF child process"]
  PDF --> Text["Extracted text or scanned page"]
  Text --> Extract["Gemini structured extraction"]
  Extract --> Evidence["Validated facts and original page references"]
  Evidence --> Rules["Deterministic mileage, service, and report rules"]
  Question["Maintenance question"] --> Agent["Bounded Gemini tool-calling agent"]
  Agent --> Query["Case evidence and vehicle-filtered pgvector retrieval"]
  Evidence --> Query
  Query --> Grounding["Request-scoped citation and instruction checks"]
  Grounding --> Answer["Qualified answer with citations or insufficient evidence"]
```

The demo uses fixture extraction, answers and PDFs. Signed-in requests derive ownership from the verified session. The API scopes reads and mutations to that owner, including original files, jobs, reports and exports. Maintenance intervals require applicable references. Odometer readings come from vehicle documents. Estimates never stand in for evidence. See the [buyer decision rules](docs/BUYER_DECISION_INTELLIGENCE.md) and the [recording script](docs/PORTFOLIO_DEMO.md).

## Historical hosted verification — 2026-12-11

These checks ran against the **deployed HTTPS services**, using synthetic documents and real managed test sessions:

| Workflow | Result |
| --- | --- |
| Sign-in, private case creation, uploads, saved answers/notes, sign-out and restoration | PASS |
| Second-account and anonymous access to known foreign cases, PDFs, notes, answers and writes | PASS — rejected |
| Live RAG: Petrol, Diesel, variant clarification and no matching reference | PASS — all four in one run; retrieval scope, grounding and citation resolution checked separately |
| Live scanned PDFs: readable scan, mixed pages, unreadable mileage and mileage decrease | PASS — all four; Gemini text/vision and original-page citations checked |
| Public demo: credential-free, immutable sample, transient fixture answers and private IDs inaccessible | PASS |
| Browser: original 58,000 km scan on page 2 and 42,000 km listing on page 1 | PASS — visibly rendered in PDF.js |
| Browser: saved Buyer Report note/checklist, maintenance passage, mobile report, print-note exclusion and sign-out | PASS |
| Custom SMTP delivery and email-verification delivery | **NOT VERIFIED** — production still uses Neon's shared sender; email verification is not required yet |
| Actual native Save as PDF pagination and optional external OCR_URL service | **NOT VERIFIED** |

The earlier hosted build was verified as a beta. Email readiness remains a launch blocker. The private service runs application commit `e03283a`; repository-only evaluation/docs updates do not change the deployed application until a manual deploy. Free Render instances can cold-start after inactivity. Maintenance references are synthetic evaluation material, even when Gemini and PostgreSQL retrieval run live; they are not OEM advice.

## Evidence-grounded vehicle intelligence

The case overview groups supported odometer readings by recorded identifier, shows dated changes and source pages, and flags conflicts and missing evidence. Service mentions do not establish completion. The investigation priorities use the existing Buyer Report checklist, and calculations stay within the supplied evidence. An independent inspection remains necessary. See [Vehicle intelligence](docs/VEHICLE_INTELLIGENCE.md) for the rules and limits.

## Release verification

The [verification workflow](.github/workflows/release-verification.yml) checks pushes and pull requests on Node 24.24.0. See [CI and quality gates](docs/CI_AND_QUALITY_GATES.md) for local results, diagnostics and proposed merge requirements. For the latest local candidate, see the [final engineering audit](docs/FINAL_ENGINEERING_AUDIT.md) and [release checklist](docs/RELEASE_CHECKLIST.md). The Phase 5 hosted push passed all four gates. Phase 10 local verification covers 206 server tests, five staging-budget tests, 18 Chromium tests, 24 deterministic evaluations, both Docker images and disposable PostgreSQL. The newer build has no hosted or live staging result.

Run from a disposable checkout without an environment file. Seeding writes synthetic local data. The final two commands require Docker. Chromium requires its system libraries on Linux.

```bash
export DEMO_MODE=true PUBLIC_DEMO=false
npm ci
npm run lint && npm run typecheck && npm test
npm run test:staging-budget
npm run seed && npm run evaluate
npm run evaluate:rag -- --demo
npm run evaluate:scans -- --demo
npm run build:portfolio
npx playwright install chromium --only-shell
npm run test:browser
npm audit --audit-level=high
bash e2e/security.sh
npm run verify:images
```

The opt-in [Ford Model TT pilot](data/maintenance-pilot.json) uses two passages from Ford's 1919 U.S. manual. With development Gemini and Neon credentials configured, run `DEMO_MODE=false npm run ingest -- --pilot`, then `DEMO_MODE=false npm run evaluate:rag:pilot`. The evaluator selects the dedicated pilot dataset and checks the matching, wrong and missing variant cases.

### Staging smoke check

1. Sign in to the private staging URL with a staging test account and create a disposable case.
2. Generate the synthetic fixtures with `npm run fixtures:scans`. In **Documents**, upload `uploads/scan-fixtures/readable-scan.pdf` as a service invoice.
3. Wait for extraction to finish. Confirm the document becomes **Ready to review** and shows an odometer reading of 58,000 km.
4. Open the reading's PDF evidence. Confirm page 1 renders the original scan and visibly shows the same reading. Keep the original-file URL for the deletion check.
5. Confirm **Delete case**, refresh, and verify the case is gone. Open the original-file URL again in the same signed-in session and expect HTTP 404.

Open verification items are SMTP delivery to a real test inbox and recovery after a real S3 outage. The staging smoke check is pending.

## Durable extraction, deletion and polling (local changes)

Live uploads and explicit retries now commit their document and PostgreSQL job together before a worker can process them. Migration **005_jobs_and_deletion.sql** adds extraction jobs, deletion timestamps and a storage-cleanup outbox; original IDs, ownership and payloads are preserved. It was applied with checksum verification to the existing **development** Neon database. Synthetic SQL checks passed for claim/recovery, stale-token rejection, ownership filters, targeted fact updates, deletion cascades and shared originals; probe records were rolled back. Production has not been changed.

```sh
# Keep .env in demo mode; use overrides for the private development database.
DEMO_MODE=false npm run db:migrate
DEMO_MODE=false npm run db:verify-jobs
DEMO_MODE=false npm start
# Credential-free focused checks:
node --import tsx --test server/jobs.test.ts server/deletion.test.ts server/store-concurrency.test.ts server/polling.test.ts server/generation-retry.test.ts
npm run lint
npm run typecheck
npm run evaluate
npm run build
```

The existing Node service starts workers after listening; no Redis, additional service or deployment change is required. `EXTRACTION_WORKERS=2` (1–4) controls local worker concurrency; persistent per-user extraction slots remain authoritative across processes. `EXTRACTION_JOB_ATTEMPTS=3` (1–5) sets each new job's total attempt cap. Jobs expose pending, processing, completed and failed states alongside the existing document status. Atomic case/owner/job locks and `SKIP LOCKED` prevent duplicate claims. Fixed worker leases last the existing `AI_EXTRACTION_TIMEOUT_SECONDS` plus 30 seconds; provider deadlines start at claiming, before transaction/network delays. A replacement server recovers expired processing jobs automatically. Completed, exhausted or deleted jobs cannot be claimed. Initial attempts retain their admission-day reservation; automatic attempts and crash recovery consume a new daily extraction unit. Quota exhaustion defers recovery until the next UTC reset. Worker polling backs off to 30 seconds while idle and is woken locally when work is submitted. A forced shutdown leaves a recoverable lease; an active provider request may finish remotely, but stale tokens cannot commit results or start subsequent page requests.

Private users can delete a document or an open case through confirmation dialogs. The transaction hides records immediately, cancels their jobs and invalidates source access. Deleting a document also clears that case's saved answers and Buyer Report progress/notes, as the dialog explains; deleting a case removes all its related data. Original-file reads recheck visibility after fetching bytes. Existing active worker tokens cannot restore deleted data, and page/fact rows are removed transactionally. Cleanup removes tombstoned database rows after idempotent original removal; a shared original stays until no visible document references it. Already-running provider calls keep their concurrency slot until they stop or expire.

A cleanup intent is saved **before** a private original is uploaded. Attaching it removes that intent in the same document/job transaction. Unattached intents become eligible after two hours, covering crashes and uncertain commit acknowledgements. Original cleanup has a leased claim and bounded backoff; after eight failures it remains `failed` for operator attention. After fixing storage configuration, an operator may requeue only failed cleanup jobs:

```sql
UPDATE storage_cleanup_jobs
SET state='pending', attempts=0, available_at=now(), error=NULL
WHERE state='failed';
```

The public portfolio remains immutable and starts no database workers. The credential-free local demo uses its existing synthetic extraction adapter; deletion removes its case records but retains reusable synthetic fixture files. Local demo extraction is not a PostgreSQL durability or live-provider result.

Ordinary private mutations now use case row locks and targeted writes: report progress writes only its case, fact corrections update only changed facts, and extraction replaces only its document's pages/facts. The legacy bulk CLI adapter skips unchanged records and no longer takes a global workspace advisory lock. Case-scoped reads and an optional `GET /api/cases?summary=1` avoid loading all workspace facts for the dashboard. Explicit legacy claims lock selected cases and transfer queued-job ownership in the same transaction. Bulk imports/seed maintenance should run with workers stopped.

Dashboard polling requests only active job IDs, stops at terminal status, pauses when hidden, backs off for deferred jobs, and serializes requests. Successful actions trigger a coalesced refresh; selected case evidence is reloaded on completion, rather than every timer tick. Buyer Reports refresh when evidence changes, after saving progress, or on returning to the tab; their four-second polling loop has been removed. Abort signals and case/session generations guard stale responses; existing session revalidation and PDF.js previews remain in place.

Verification uses transactional database doubles for parallel-worker/update tests, in-process Express requests for upload/deletion ownership, and rollback-only SQL on real development Neon. Before the GitHub push, network and filesystem restrictions were lifted and the complete suite passed **86/86 tests on Node 24.24.0**, including the formerly blocked socket-based ownership, storage, Buyer Report and public-demo checks. Lint, type checking, all three credential-free demo evaluations and the production build also passed. Node 24 matches the production Docker major version; the earlier Node 26 native assertion did not occur on this supported runtime. No live Gemini calls or real-user document deletion were used. Actual browser restart behavior and a live object-storage outage remain unverified; simulated lease recovery, cleanup replay, local file deletion and development SQL checks are separate passing results.

## Local grounding, recovery and usage controls

These changes are local and are not a verification of the deployed build. Maintenance intervals are checked only against cited, vehicle-applicable reference excerpts; vehicle readings are checked against cited document excerpts. Unsupported or ambiguously attributed numerical claims fail grounding. The model is instructed to separate odometer history from maintenance recommendations. Socket startup failures now report the bind error code, return a nonzero exit status, and never print a listening success message.

For the private development app, keep `.env` defaulting to demo and use command-level overrides:

```sh
# Apply additive migration 004 before running private AI/upload routes.
DEMO_MODE=false npm run db:migrate
# Existing DATABASE_URL, GEMINI_API_KEY and NEON_AUTH_* settings remain server-only.
DEMO_MODE=false npm start
# Credential-free checks:
npm run test
npm run lint
npm run typecheck
npm run evaluate
npm run build
# Focused regression checks (also avoid the tsx CLI IPC socket):
node --import tsx --test server/reference-citations.test.ts server/startup.test.ts server/password-recovery.test.ts server/usage.test.ts server/controls-http.test.ts server/request.test.ts
```

Migration `004_usage_limits.sql` adds `app_usage_daily` and `app_extraction_leases`; it does not change existing cases, ownership or evidence. Migration 004 was applied to the existing development Neon database (`carproof-ai`, development branch) with its checksum recorded. A counter/lease SQL probe passed and its rows were rolled back. The production schema and Auth settings were not changed. The existing workspace Docker startup already applies versioned migrations. No deployment configuration change is required.

| Server variable | Default | Meaning |
| --- | --- | --- |
| `AI_UPLOADS_PER_DAY` | 10 | Accepted upload attempts per verified user |
| `AI_EXTRACTIONS_PER_DAY` | 20 | Initial extraction plus explicit retry attempts |
| `AI_QUESTIONS_PER_DAY` | 30 | Questions and direct maintenance searches combined |
| `AI_CONCURRENT_EXTRACTIONS` | 2 | Upload/extraction reservations per user, across server processes |
| `AI_EXTRACTION_TIMEOUT_SECONDS` | 600 | Whole extraction provider deadline; 30–3600 seconds |

Daily counters persist in PostgreSQL and reset at 00:00 UTC. Zero disables an operation; invalid settings fail closed. Reservations are atomic under a per-user transaction lock. An accepted attempt consumes quota even if the PDF, provider or connection subsequently fails; internal Gemini retries do not consume another extraction/question. Durable job recovery or automatic attempts consume a new extraction unit. Uploads reserve capacity before accepting a file. Rejected quota requests consume no additional counters. Active duplicate document retries are rejected. Slots are released on completion or a rejected upload, and expire after the extraction deadline plus a 30-second grace period following a crash. The same deadline bounds Gemini and optional external OCR calls across pages. Live durable jobs recover automatically; **Retry extraction** is available after a failed job. The local synthetic adapter retains **Retry stalled extraction**. Daily/concurrency denials use HTTP 429 and `Retry-After`, displayed by the existing frontend error UI. If quota storage is unavailable, live work fails closed with 503. Synthetic local/public demos require neither quota tables nor credentials.

**Password recovery:** choose **Forgot password?** on sign-in, request an email link or code, and set/confirm a new password. Links return to `/?auth=reset-password&token=…`; invalid/expired links or codes offer a new request. Tokens are removed from the address bar, kept only in component memory, and never returned in API JSON. Reloading after the token has been removed requires reopening the original email link. The server controls the callback origin using `AUTH_ALLOWED_ORIGINS`; configure that exact origin in Neon Auth's trusted origins (and allow localhost only on development). Request responses deliberately do not confirm account existence or delivery, including SMTP failures. Local auth rate limiting remains enabled.

**Email setup still needed:** the checked development and production branches use Neon's shared sender, with no custom SMTP configured. To verify real delivery, configure the branch's Neon Auth email provider as **standard/custom SMTP**, with `host`, `port`, `username`, `password`, `sender_email` and `sender_name` from your mail provider, plus its required sender/domain verification. These are Neon Auth settings, not new application environment variables. A real test inbox and an authorized test account are needed to receive the message; reserved-domain synthetic accounts cannot verify delivery. After setup, request a reset, follow the email, change the password, confirm old-password rejection/new-password sign-in, and check invalid/expired/reused tokens. Both branches currently have `revoke_sessions_on_password_reset=false`; enable this Neon Auth setting if password recovery must terminate existing sessions. No production Auth settings were changed here. Delivery and real-session password changes remain unverified until that flow runs.

The focused suite uses stubbed Auth responses and transactional quota doubles, including parallel reservations, owner isolation, rollback, rollover and stale leases. The quota SQL was also validated using temporary tables on the connected Neon development database, followed by a rolled-back probe against the migrated development tables. During the earlier restricted run, local listening sockets were denied (`EPERM`). The later complete Node 24 verification above supersedes that automated-test blocker. The final focused regression run passed 49 tests; lint, type checking, the three demo evaluations and one production build passed. The full test attempt passed 63 of 68 tests: four existing tests were denied local sockets, and the portfolio test reproducibly aborted on a Node 26.5.0 native `execution_async_id` assertion. The existing production Docker runtime remains Node 24; no deployment/runtime settings were changed. A stubbed in-process Express suite checks recovery and quota middleware without opening a port. No live Gemini evaluation is needed for these control changes; the existing credential-free agent regressions cover Petrol/Diesel answers.

## Start the credential-free demo

Use Node 24, matching CI and the two Docker images. The isolated PDF child uses native TypeScript support. Run from this directory.

```sh
npm install --cache /private/tmp/carproof-npm-cache
test -f .env || cp .env.example .env
# Keep DEMO_MODE=true in .env
npm run seed
npm run dev
```

Open http://127.0.0.1:5173. Demo mode always uses isolated local `data/demo-store.json`, deterministic PDF extraction, synthetic references and a simulated agent, even if `DATABASE_URL` is configured. It does not exercise Gemini, PostgreSQL retrieval or OCR. The seed command replaces only the three named demo cases; other records are preserved.

**The mileage mismatch** has a 58,000 km invoice dated 2025-06-14 and a 42,000 km listing dated 2026-11-20. Open both source buttons in the finding to view the original PDF page and excerpt. Create a case and upload `uploads/consistent-service.pdf` as a service invoice to exercise normal upload/processing. The default file limit is 10 MiB. A separate child process validates the PDF structure and resource budgets before storage. Demo extraction recognizes ISO dates, `Registration:`, readings in km, `Work:` and `Notes:`. Scanned and mixed PDF pages use the configured Gemini model by default; no additional OCR provider is required.

Ask **What maintenance might be due?** Maintenance citations open their exact source passage, scope metadata and supporting excerpt. Reference links are bound to case, answer request and passage, and expire after 30 minutes or server restart. Original PDF links retain stable document IDs and page numbers.

## Neon development database

This migration created a dedicated Neon project **carproof-ai** (`falling-cell-36339097`), with **development** branch and **carproof** database. Its connection string was saved to the local gitignored `.env`, mode 0600; it is not stored in this repository. The application/page/fact tables and pgvector migrations were applied. The existing nine local cases and nine documents were imported with their IDs, ownership metadata, page facts and file references preserved. Originals remain in local storage and `uploads/`; a pre-migration backup is ignored under `data/backups/`.

For a different development environment, create/reuse a dedicated Neon development database, obtain its connection string through your authenticated Neon console/integration, and set **DATABASE_URL locally**. The account needs permission to create tables and enable `vector`. A connection URL should use TLS (`sslmode=verify-full`); the app upgrades `sslmode=require` to full certificate verification. No connection strings or API keys belong in chat, fixtures or frontend code.

```sh
npm run db:migrate
npm run db:import
npm run db:verify
```

- `db:migrate` applies checksum-verified SQL files from `migrations/` inside a transaction and advisory lock. Rerunning skips applied files; never edit an applied SQL migration.
- `db:import` reads the existing `data/store.json` (or `--file=/absolute/path/export.json`). It is idempotent for identical records and aborts on different content using the same ID. It does not delete source files or replace unrelated target data.
- `db:verify` tests real case/document/page/fact storage and metadata-filtered cosine queries on Neon using **synthetic test vectors**, then rolls back its probe rows. It does not call Gemini and never counts as a live RAG pass.

Cases live in `app_cases`, documents in `app_documents`, original page relationships in `document_pages`, and ordered, schema-validated source facts in `extracted_facts`. Findings are recomputed deterministically. Existing logical owners are retained. Live HTTP reads and writes now use the server-verified Neon Auth session (`user:<id>`), never `CASE_OWNER_ID`. Legacy owners remain inaccessible to new accounts until explicitly reassigned with the documented claim command below.

See [MIGRATION.md](MIGRATION.md) for data inventory and separately migrating an older remote database. Uploaded PDFs remain on disk; copy the files as well if moving the app to another machine.

## Configure Gemini live mode

Set these in the server's local `.env`:

```dotenv
DEMO_MODE=false
DATABASE_URL=<your Neon development URL>
CASE_OWNER_ID=local
GEMINI_API_KEY=<your local Gemini API key>
GEMINI_GENERATION_MODEL=gemini-3.5-flash-lite
GEMINI_EMBEDDING_MODEL=gemini-embedding-001
```

The defaults were checked against [Google's current model documentation](https://ai.google.dev/gemini-api/docs/models) and [embedding documentation](https://ai.google.dev/gemini-api/docs/embeddings). Model access and quota still need live verification with your key. The official `@google/genai` SDK performs native Gemini structured extraction and function calling. The bounded agent preserves complete model parts, including thought signatures, between tool turns; it allows at most four read-only tool calls and six generation requests. The final-answer step requests schema-constrained JSON after the required tools run, preventing Markdown code fences from breaking answer parsing. Provider failures expose only a safe HTTP status (for example 503), never the raw error payload. Tool inputs and final answers are validated against schemas, with case scope and captured-source citation validation retained.

Embeddings use the same configurable Gemini model for documents and queries, with `RETRIEVAL_DOCUMENT` / `RETRIEVAL_QUERY` task types, **768 output dimensions** and unit normalization on both paths. The SQL column is `vector(768)`; changing dimensions requires a new versioned SQL migration and re-embedding all applicable passages. Previous provider vectors cannot be reused.

```sh
npm run db:migrate
npm run ingest
npm run evaluate:rag
npm run dev
```

Ingestion re-embeds the synthetic references with Gemini. Stable source/chunk IDs and content hashes make unchanged reruns idempotent without repeated embedding charges. Evaluation passages are isolated in `carproof_eval.maintenance_passages`, separate from user cases/documents. The table stores source ID, section in the payload, make, model, year range, variant, model/dimensions, content hash and vector. The SQL query materializes make/model/year/variant/dataset/model/dimension filters **before** exact cosine similarity ranking, avoiding ANN post-filtering. This small corpus does not require a vector ANN index.

### Synthetic reference scenarios

These intentionally different intervals are **not OEM maintenance advice**. Their synthetic warning remains visible even when real Gemini and Neon are used.

| Scenario                   | Expected result                                          |
| -------------------------- | -------------------------------------------------------- |
| Swift Petrol, 2019         | 10,000 km / 12 months; `cp-swift-petrol-1`               |
| Swift Diesel, 2019         | 7,000 km / 6 months; `cp-swift-diesel-1`                 |
| Swift, variant unspecified | Select Petrol or Diesel; no interval until selection     |
| Baleno, no matching source | Insufficient reference evidence; no unsupported interval |

There is also `cp-swift-petrol-2`, additional synthetic inspection context near 60,000 km.

`evaluate:rag` starts the actual Express app on a temporary loopback port by default. Set `APPLICATION_EVAL_BASE_URL` to target a deployed HTTPS origin instead, using the same HTTP case/question routes. Remote mode rejects demo targets and non-HTTPS URLs. It does not seed or migrate the remote database. It checks retrieval scope independently from answer grounding, with actual mode, tool calls, query-embedding/PostgreSQL-query flags, retrieved source IDs, citation checks and link resolution in JSON output. It reuses only empty synthetic evaluation cases; uploaded buyer documents are excluded. Missing configuration yields **BLOCKED**, never demo success. Exit codes: 0 pass, 1 fail, 2 blocked.

```sh
# Explicit credential-free fixture evaluation, never a live result:
npm run evaluate:rag -- --demo
```

Missing/ambiguous sources stop the agent before unsupported guidance. Invalid citations and unsupported numeric intervals are suppressed. Numeric/excerpt checks are useful validation, not a proof of every free-form sentence's semantic entailment. Parts prices always remain seeded synthetic INR estimates.

## Full verification

```sh
npm run lint
npm run typecheck
npm test
npm run evaluate
npm run evaluate:rag -- --demo
npm run build
npm run db:verify
# Requires GEMINI_API_KEY and DEMO_MODE=false:
npm run ingest
npm run evaluate:rag
```

The original three-case `evaluate` command is a demo check; run it with `DEMO_MODE=true`. Tests include Gemini native tool messages/thought signatures, mileage rules, SQL metadata filtering, case/request-scoped citations, wrong variants, unsupported intervals, missing credentials and tool budgets. Unit provider responses are mocked and never count as live service verification.

For the production build preview:

```sh
npm run build
npm start
```

Open http://127.0.0.1:3001. Development uses http://127.0.0.1:5173 with Vite's API proxy. Restart after editing `.env`. `GET /api/status` exposes only non-secret configuration status. All secrets stay on the server; `.env`, local data, backups, uploads, dependencies and builds are gitignored.

## OCR verification is separate

`OCR_URL` remains an optional HTTP provider accepting `POST {base64,mimeType}` and returning `{pages:[{page:1,text:"..."}]}`. `OCR_API_KEY` is sent as a bearer token when configured. When OCR_URL is configured, only low-text pages are sent to it as single-page PDFs; its one-page result is mapped back to the original page. When OCR_URL is unset, the native Gemini scanned-page path is used. Verify OCR separately with a synthetic scanned PDF and check its extracted fields and source pages. Text PDF tests, database tests and successful RAG checks do not verify OCR.

## Gemini availability and bounded retries

Run the four-scenario live suite against the existing development database with:

```sh
DEMO_MODE=false npm run evaluate:rag
```

Ingestion is not needed again unless reference content or embedding configuration changes. A pass requires all four scenarios in the same run: Petrol, Diesel, variant clarification and no matching reference. Retrieval scope and answer grounding remain separate checks. Provider exhaustion is a **FAIL**, with safe HTTP status, attempt count and elapsed time in the report; missing configuration is **BLOCKED**. A service availability failure is not a bad-key diagnosis, evidence-grounding success or permission to use a fixture answer.

Generation now has a single retry owner at the provider boundary. The installed SDK only activates retries when retry options are provided; its internal attempts are explicitly set to one so retry layers cannot multiply. The application makes at most four attempts per generation call, with a 60-second overall call deadline, a 20-second maximum per attempt, exponential backoff starting at one second (base capped at eight seconds), and 0.5–1.5x jitter. Transient statuses 408, 429, 500, 502, 503 and 504, connection failures and timeouts may retry. Invalid credentials/requests (including 400, 401 and 403) fail immediately. Retry-After seconds or HTTP dates take precedence when longer than backoff; a delay beyond the remaining deadline stops retries rather than sending an early request. The question's generation calls share a 120-second budget. Tools keep their existing bounded retrieval timeouts.

Each automatic retry reuses the failed generation call's existing inputs, including completed tool responses and thought signatures. It never restarts the agent or repeats a successful retrieval. JSON/schema/vehicle/citation validation is not retried or bypassed. After exhaustion, the UI displays temporary unavailability and **Retry question**, which submits that original question as a new request. This explicit user retry can refresh evidence; it is separate from the automatic provider retry.

The local `.env` remains in demo mode. Use command-level `DEMO_MODE=false` overrides for live checks. The optional external OCR_URL provider remains separately unverified; native Gemini scanned-PDF checks are described below.

For a safe, explicit UI failure/retry check, stop the normal API, then run:

```sh
npm run preview:503
# In another terminal, serve the existing UI:
npx vite --host 127.0.0.1
```

Open http://127.0.0.1:5173, select the seeded mileage case and submit a maintenance question. The first request uses a stub Gemini client and exhausts simulated 503 retries after completing fixture tools; **Retry question** returns a fixture answer and clickable reference. Every response says **SIMULATED** and never counts as live verification. This separate development harness is not loaded by `npm run dev` or `npm start`. Stop it before starting the real API again.

Verified on 2026-12-05: all four scenarios passed in one live Gemini/Neon run, with retrieval scope and answer grounding checked separately and citation links resolved. A live UI maintenance answer opened its source passage. The separate simulated-503 UI check showed exhaustion and successfully retried the original question after the input field was edited. Lint, type checks, 28 tests, three original demo cases, all four fixture RAG scenarios and the production build passed. The external OCR_URL integration is separate from the Gemini scanned-PDF verification below. This records a successful run, not a guarantee of future provider availability.

## Scanned and mixed PDFs

See [PDF security and startup checks](docs/PDF_SECURITY_AND_RELIABILITY.md) for server budgets, failure codes, the parser process and container checks. Rebuild older portfolio packages using `npm run build:portfolio` to include fixture hashes. Public mode requires the packaged working directory. Both Render blueprints now use `/api/ready`. This local change does not update deployed services.

The normal upload endpoint accepts unencrypted PDFs up to **10 MiB and 50 pages** by default, with at most 25 scanned pages and cumulative text and image limits, including image-only scans and mixed text/scanned PDFs. Images must be wrapped in a PDF; standalone JPEG/PNG uploads are not accepted. Pages with fewer than 40 usable letters/digits (or excessive replacement characters) are routed to the visual path individually. Text pages retain the existing structured text extraction. Gemini receives only each low-text page as a single-page PDF; the server assigns the original uploaded page number to its facts. Source links continue to open the unmodified original PDF at that page.

The default `GEMINI_GENERATION_MODEL` supports [PDF input and structured output](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite). Configure `GEMINI_API_KEY` server-side and `DATABASE_URL` for live storage; no new paid OCR provider is needed. Each generation uses the existing bounded retry policy. Dates, integer odometer readings, identifiers and service-item arrays are validated. Scan results include per-field readability, a transcription and supporting excerpt; uncertain/redacted values are forced to unknown rather than inferred. Such documents enter **review** with source citations. Unknown readings are excluded from deterministic mileage comparisons. Buyer corrections retain the original page/excerpt and clear only resolved review reasons.

```sh
# Generate synthetic PDFs and verify which pages have no text layer:
npm run fixtures:scans

# Explicit fixture-only upload verification; no Gemini/Neon calls:
npm run evaluate:scans -- --demo

# Real provider verification through the same normal case/upload/status routes:
DEMO_MODE=false npm run evaluate:scans

# Existing live RAG regression suite:
DEMO_MODE=false npm run evaluate:rag

# Live UI (the local .env remains DEMO_MODE=true):
DEMO_MODE=false npm run dev
```

The scan evaluator creates synthetic cases and uploads the files through `POST /api/cases/:id/documents`, waits for `ready`/`review`/`failed`, and verifies values, processing methods, findings and original-page citation links. It reports four scenarios separately: a readable image-only invoice, a two-page mixed history, an unreadable mileage plus newer listing (no false discrepancy), and a 58,000 km scanned invoice on **page 2** versus a newer 42,000 km listing on **page 1**. It never logs document contents or credentials. Live failures report the affected scenario and safe provider HTTP status where available; fixtures are never counted as live verification. Exit codes are 0 pass, 1 failed, 2 blocked.

Fixtures are generated under `uploads/scan-fixtures/`. The image-only invoices have **zero extractable text characters**; the mixed PDF has a text first page and an image-only second page. The deliberately obscured odometer contains no hidden digits to recover. These files and the generated hash manifest are ignored by Git. Demo scan facts are available only for exact hashes from this synthetic manifest, with a visible demo label; arbitrary scans remain unknown/review in demo mode. This preserves credential-free operation without pretending it performed OCR.

The optional external `OCR_URL` adapter is retained, with bounded HTTP retries and per-page remapping, but requires its own provider and separate verification. Gemini vision transcription is not a guarantee of reading accuracy. Poor scans, handwriting, missing data and uncertainty require comparison against the original page; the automatic low-text heuristic does not guarantee discovery of every raster field on a page with an otherwise substantial text layer.

Verified on 2026-12-05: `DEMO_MODE=false npm run evaluate:scans` passed all four scenarios in one run using native Gemini PDF input and Neon persistence (run `a016c4`). Image-only fixtures had zero extractable text; mixed evidence retained pages 1 and 2; obscured mileage remained unknown/review without an alert; 58,000 → 42,000 km produced a finding citing scanned page 2 and listing page 1. Citation requests returned byte-identical original PDFs. The four live RAG regression scenarios also passed together, with scope and grounding checked separately. Lint, type checks, 36 tests, three original demo cases, four demo RAG cases, four demo scan cases and the production build passed. UI checks opened both mileage source excerpts at their original page numbers and showed unknown mileage/review correctly. The in-app browser's embedded native PDF pane was blank, so visual rendering inside that pane remains a browser limitation; the original-file links and page targets were verified. The external OCR_URL service was not configured or live-verified. Local `.env` remains `DEMO_MODE=true`.


## Embedded evidence PDF viewer

Document citations now render the exact original page with the existing PDF.js dependency and a Vite-bundled worker (`pdf.worker.min-*.mjs`). The previous iframe depended on native PDF support, which displayed a blank pane in the Codex in-app browser despite a valid 200 PDF response and nonzero frame dimensions. The app now fetches private bytes through its shared same-origin `/api` request helper and unchanged authorized document route; no document is copied into public assets or logged. Deploy the complete `dist` directory, including the worker asset.

The source panel shows the filename, original page number, excerpt, loading/error state, retry action and original-file fallback. Its evidence selector switches original pages; fit-width and 150%/200% zoom work on mobile. Each selection renders into its own canvas, aborts superseded fetches, cancels render tasks and destroys PDF resources on completion/change/close. Resizing and zoom use CSS over the rendered page, avoiding repeated file loads. Maintenance references retain their excerpt panel.

Verification on 2026-12-05 in the same Codex in-app browser: visibly read **58000 km** on `mixed-history.pdf` page 2 and **Odometer: 42000 km** on `newer-listing.pdf` page 1 in development and production builds. Production was served by the normal Express app (with a temporary local forwarding proxy for fault injection). Rapid switching while the scanned-file request was delayed 2.5 seconds kept the final selected listing visible. A simulated PDF HTTP 503 showed an error with the excerpt and fallback link intact; retry recovered after removing the fault. A 390×844 viewport rendered the invoice, with 200% zoom making its mileage readable. A live maintenance question still opened its cited synthetic reference excerpt. Lint, type checks, 36 tests, the three original demo cases, four demo RAG scenarios, four demo scan scenarios and production build passed. The build reports a PDF.js bundle-size advisory; no native PDF plugin is required. The local `.env` default remains demo mode.

Repeat checks with `npm run dev`, then `npm run build` and `npm start` (open http://127.0.0.1:3001 for the production UI). Use a command-level `DEMO_MODE=false` override only to inspect the existing live synthetic cases. Click the scanned-mileage finding's service page 2 and listing page 1 citations and inspect the displayed page pixels, then switch quickly using **Evidence page**. To test failure, use a local test proxy or browser network controls to return an error for a synthetic document file request; do not remove stored documents. RAG/extraction provider evaluation commands above remain unchanged.

## Buyer Report and inspection checklist

Select **Buyer Report** inside a case. It answers “What should I verify before I pay for this car?” with document coverage, **Discrepancies**, **Missing evidence** and **Maintenance follow-up**. Seller questions come from existing backend findings; no generation call rewrites deterministic mileage checks. Every mileage item retains the backend severity and both original citations. Missing identity/variant and unreadable or unprocessed evidence remain explicit follow-ups. Consistent readings describe only the documents reviewed, without a purchase verdict or score.

Mark a follow-up addressed, add an optional private note (up to 1,000 characters), and click **Save follow-up**. Progress is stored per case in `buyerReport` within the existing case JSON payload: isolated synthetic `data/demo-store.json` in demo and `app_cases.payload` in live mode. No SQL migration is required. The live update uses the existing workspace transaction lock and owner predicate, updating only that case payload rather than rewriting documents. Evidence/vehicle changes invalidate saved fingerprints and make addressed items need review again; notes remain available. An outdated save returns HTTP 409. Case ownership is enforced for report reads, writes and reference excerpts. The sign-in update below replaces fixed live HTTP ownership with verified per-user sessions. `CASE_OWNER_ID` remains a legacy CLI import default only.

Successful grounded maintenance answers from the existing question endpoint are saved with their already-validated passages and execution mode. Reports reuse that snapshot without another LLM call. The report's source links remain available after a reload/server restart and are scoped to the case and current evidence version. Changed documents or variant hide stale intervals until a new maintenance answer is requested. Historical Q&A from before report storage was introduced needs to be asked once to create a saved snapshot. Synthetic sources remain labeled, and no estimates or service completion are inferred. Private notes are not part of the evidence sent to the maintenance agent.

**Preview printable report** hides the private checklist forms and raw PDF previews, leaving vehicle details, coverage, findings, seller questions, progress states, source filenames/pages and maintenance sections. **Print / save PDF** then invokes the browser print dialog. Print CSS also hides dashboard navigation and overlays. Notes and original uploaded PDFs are excluded by default. In the connected in-app browser and Chrome automation, native print-dialog inspection was unavailable; the in-app printable preview was visually verified, including source names/pages and hidden notes. Final native print pagination/save-to-PDF remains a manual browser check.

Verification commands (local `.env` remains `DEMO_MODE=true`):

```sh
npm run lint
npm run typecheck
npm test
DEMO_MODE=true npm run evaluate
npm run evaluate:rag -- --demo
npm run evaluate:scans -- --demo
npm run build
npm start # production UI at http://127.0.0.1:3001
# Optional configured live UI; no environment file changes:
DEMO_MODE=false PORT=3004 npm start
```

Verified on 2026-12-05: the mileage report showed the specific 58,000/42,000 km seller question; its scanned invoice page 2 and listing page 1 visibly rendered via the existing PDF.js panel. Addressed state and a synthetic private note survived reload in both local demo storage and live Neon. Missing-evidence and consistent-history wording, production UI, 390×844 mobile layout, and printable preview source labels/note exclusion were checked. A live Gemini maintenance answer was saved to the report, and its synthetic Petrol source excerpt opened through the report before and after reload. Focused tests cover persistence across app recreation, stale saves, regenerated items, case isolation, forbidden cross-owner reads/writes/citations and maintenance snapshot invalidation. Retrieval and extraction paths are unchanged; their demo suites were rerun rather than repeating unrelated live ingestion/extraction checks.


## Private beta sign-in and workspaces

The local live app now uses **Neon Managed Better Auth** through the pinned `@neon/auth` 0.8 server toolkit and a small Express adapter. Auth was enabled on the existing `carproof-ai` development branch (`br-weathered-leaf-bftco6hw`, database `carproof`); the existing database, provider keys and evidence were reused. No application was published. This follows the SDK's [framework-adapter guide](https://github.com/neondatabase/neon-pkgs/tree/main/packages/auth) and [managed auth setup](https://neon.com/docs/auth/quick-start/react).

Set these **server-side** in the ignored local `.env`:

- `DATABASE_URL`: the existing Neon development database.
- `NEON_AUTH_BASE_URL`: the branch's Managed Better Auth URL (already configured locally).
- `NEON_AUTH_COOKIE_SECRET`: at least 32 characters; a random secret has been generated locally with mode 0600. For a new environment generate one locally, never paste it in chat.
- `AUTH_ALLOWED_ORIGINS`: the exact loopback origins used by the app and Vite. Defaults in `.env.example` cover 127.0.0.1 ports 3001, 5173 and 3004, plus localhost 3001/5173. Register them in Neon Auth if localhost is disabled on another branch.

The Express proxy exposes only the supported email sign-in/sign-up, sign-out and email verification/reset methods. Managed sessions use Secure, HTTP-only, SameSite cookies. Every private API request validates the current upstream session with cookie caching bypassed, including original PDF requests. No session token is returned in app response JSON or stored in browser storage. Auth responses, PDFs and private API data use `Cache-Control: no-store`. Auth mutations and authenticated writes check the request Origin. Login attempts are bounded locally and by the provider. The SDK logs are silenced rather than logging upstream payloads. The auth toolkit is beta, pinned to `~0.8.2`; reverify the adapter when upgrading.

Ownership comes only from the verified session ID, prefixed `user:` to keep it separate from legacy owners. Async request context carries that owner through case access, background extraction, retries, original PDF reads, tools, Q&A, saved answer references, reports, progress and private notes. Client-supplied owner fields are ignored. The server's data-access queries scope cases/documents/facts/answers to that owner. Known foreign IDs return 404; anonymous private requests return 401. There is no unauthenticated live demo fallback. Saved Q&A is persisted in versioned migration **003** (`app_answers`), with case ownership checked before answers or reference excerpts are resolved. The original citation validation stays active; its final schema now also constrains document excerpts/pages to captured evidence.

Sign-out clears the entire case UI, PDF resources, answers and private notes immediately, revokes the managed session, and notifies other same-origin tabs. Page-hide clears private React state; page-show revalidates before restoring the workspace. Responses from an obsolete session are discarded. The normal request helper checks the server identity header to avoid showing data after a cookie/account switch. Browser Back cannot restore the signed-out account's private dashboard.

### Local startup and migration

```sh
npm install
# Applies only versioned application migrations; Managed Auth owns neon_auth.
npm run db:migrate
# Credential-free, synthetic-only local demo (default .env mode):
npm run dev
# Authenticated live production UI on loopback:
npm run build
DEMO_MODE=false PORT=3004 npm start
# Open http://127.0.0.1:3004 and create/sign in to your own account.
```

New environments without configured Auth show a setup error for live mode, never the legacy owner. The configured development Auth branch currently permits email/password sign-up without requiring email verification, allowing reserved-domain synthetic test accounts. The app includes an email-code verification control for a real account. Email must be verified before the legacy claim command succeeds. No OAuth, account linking or invite system was added in this focused phase.

### Legacy cases: explicit reassignment only

Existing `app_cases.owner_id`, case IDs, document relationships, report progress, private notes and original file references were **not** reassigned during sign-in setup. No new account receives `local` cases automatically. The historical `data/store.json` file is also preserved; the demo no longer opens it. New synthetic demo data is isolated in ignored `data/demo-store.json`, with newly seeded originals under `uploads/demo/`. Demo startup seeds the three synthetic cases if this isolated store is empty. Other old uploads remain untouched.

To claim only your selected legacy cases:

1. Sign in to the local live app with your real email and use **Verify email before claiming legacy cases** to complete the managed email-code flow.
2. While signed in, open `/api/session` in that same origin and obtain your own `user.id` (it contains no session tokens).
3. Run a dry run with explicit case IDs, then repeat with `--apply` only after reviewing the selection:

```sh
DEMO_MODE=false npm run claim:legacy -- --user-id YOUR_USER_ID --email YOUR_VERIFIED_EMAIL --from-owner local --case-id mileage --case-id consistent --case-id missing
# Repeat the exact reviewed command with --apply to commit the reassignment.
```

The command checks the actual `neon_auth.user` row and verified email, requires every listed case to belong to the named legacy owner, and uses the existing mutation lock plus a transaction. It refuses to transfer another `user:` workspace. It changes only owner metadata on the selected cases; documents, notes and saved answers remain attached. There is no HTTP claim endpoint. Test accounts were not used to claim any legacy data.

### Repeatable verification

```sh
npm run lint
npm run typecheck
npm test
DEMO_MODE=true npm run seed
DEMO_MODE=true npm run evaluate
npm run evaluate:rag -- --demo
npm run evaluate:scans -- --demo
npm run build
# With the local live app running on 3004:
npm run evaluate:auth
```

`evaluate:auth` creates or reuses two reserved-domain synthetic accounts and keeps random credentials only in ignored `.env.auth-test.json` (mode 0600). It uses real managed sessions and the normal HTTP endpoints for case creation, Gemini text extraction, original file access, saved Q&A, notes, cross-account denial, unauthenticated denial, CSRF and sign-out cookie replay. Provider grounding is reported independently: a failed/blocked generation is not counted as a full pass. The test never logs credentials, session cookies or original PDF text. Synthetic account/data records are retained in development for review.

Live `evaluate:rag` and `evaluate:scans` now require `AUTH_EVAL_EMAIL` and `AUTH_EVAL_PASSWORD` for an existing synthetic account (set them in an ignored local env file), in addition to provider/database/Auth configuration. They sign in to the application and scope evaluation cases to that account. Missing configuration is reported BLOCKED; there is no fixed-owner bypass. Demo commands need no credentials. `AUTH_EVAL_BASE_URL` optionally changes the auth evaluation target from 127.0.0.1:3004.

Native print controls were attempted in the connected in-app browser but were not operable through its controls. The production authenticated report's printable preview, source filename/page labels, and private-note exclusion were visually checked. **No actual printed PDF was saved or inspected**; final native pagination remains a manual browser check.

Private-beta verification: 45 tests, lint, type checks, three demo evaluations, four demo RAG scenarios, four demo scan scenarios and the production build passed. The authenticated live RAG suite passed all four scenarios in one run with separate retrieval-scope and grounding checks. Real Managed Auth HTTP sessions passed the two-account isolation suite, including live text-PDF extraction, saved maintenance answers, private notes and revoked-cookie rejection. In the production UI, separate synthetic accounts, sign-out/back navigation, note persistence, the PDF viewer and print-preview privacy were checked. The fresh credential-free demo visibly rendered both 58,000 km and 42,000 km source pages. Native printed-PDF pagination remains unverified as noted above.

## Portfolio demo (read-only, no cloud credentials)

The public portfolio service is deliberately separate from signed-in workspaces. It serves exactly one allowlisted synthetic mileage case from `portfolio-data/store.json`, never the developer demo store or PostgreSQL. Cookies do not change this dataset. Case creation, uploads, retries, corrections, variant changes, checklist writes and auth proxy calls are rejected with HTTP 403. Questions and maintenance searches run the existing fixture providers; results are transient and never saved to another visitor's report. Synthetic maintenance intervals and parts estimates are not OEM guidance. There is no public link into a private workspace.

Requires Node.js 22.13+ (or Node.js 24+) and npm. From the project root:

```sh
npm ci
npm run lint
npm run typecheck
npm test
DEMO_MODE=true npm run evaluate
npm run evaluate:rag -- --demo
npm run evaluate:scans -- --demo
npm run build:portfolio
# build:portfolio also produces the clean release/carproof-portfolio.tar.gz archive.
PORT=3005 npm run preview:portfolio
# In another terminal, while that production service runs:
npm run evaluate:portfolio
```

Open `http://127.0.0.1:3005/demo?case=mileage`. A direct link to the report is `http://127.0.0.1:3005/demo?case=mileage#buyer-report`; refreshing either works. The portfolio uses the production frontend and bundled PDF.js worker, same-origin `/api` routes and authorized-file route with a synthetic-only store. `PUBLIC_DEMO=true` refuses `DEMO_MODE=false`. Local `.env` still defaults to the normal demo; these commands override mode only for the portfolio process. Private live mode continues to require verified Managed Auth sessions.

`build:portfolio` creates **`release/portfolio/`** using an explicit file allowlist: production `dist/`, runtime server TypeScript, package files, two synthetic source PDFs, a generated synthetic store, and the existing synthetic reference/parts catalogs. It excludes `.env*`, real uploads, local stores, credentials, test accounts and work logs. The scan on original page 2 has no text layer; its displayed facts are precomputed synthetic fixtures, not a new live extraction claim. Existing user data is untouched. Do not deploy the repository root or copy the developer uploads directory. Runtime TypeScript uses `tsx`, so install dev dependencies as shown below.

### Portfolio artifact deployment

Deploy the **contents of `release/portfolio/`** as one Node web service, not a static-only site. Run:

```sh
npm ci --include=dev
PUBLIC_DEMO=true DEMO_MODE=true HOST=0.0.0.0 PORT=3001 npm start
```

Use the host's assigned `PORT` instead of 3001 when required. Set `PUBLIC_DEMO=true`, `DEMO_MODE=true`, and `HOST=0.0.0.0` in its environment; **do not add Gemini, Neon or Auth secrets**. Put HTTPS in front of this service, route all paths to it without rewriting `/api`, and keep the working directory at the artifact root. Point the health check at `GET /api/ready`. Confirm demo mode separately with `GET /api/session` and `publicDemo: true`. Sample PDFs stay outside `dist/` and are read through `/api/documents/:id/file`. No persistent volume or database is needed. Keep any future private beta on a separate origin/service with its own secrets and storage. The artifact is prepared locally; choosing a host, reviewing its free-tier limits, publishing and testing the final HTTPS URL remain explicit later steps.

### Recording walkthrough (about one minute)

1. Open `/demo?case=mileage`: “CarProof turns conflicting vehicle records into evidence-backed questions before you pay.” Point out the synthetic, read-only label.
2. Open **scanned-invoice.pdf · p. 2** in the overview comparison. Read the scanned **58,000 km** dated 2025-06-14. Close it.
3. Open **listing.pdf · p. 1** in the overview comparison. Read **42,000 km** dated 2026-11-20. “This is a discrepancy to investigate, not proof of tampering.”
4. Open the **Buyer Report** tab and read the specific seller question asking for an explanation and a dated odometer photo or updated service record.
5. Preview the printable report. Point out original source filenames/pages and separate discrepancy, missing-evidence and maintenance follow-up groups. Private notes and raw PDF pages are excluded. The public sample cannot be edited.
6. Optional: ask a maintenance question and point out that the answer/reference is fixture-based synthetic content. Explain that the separate private application supports authenticated uploads and live Gemini/Neon workflows.

Native printed-PDF verification must be reported separately from the on-screen printable preview; a working print button does not establish pagination quality.

Portfolio verification (2026-12-07): lint, type checks, 46 tests, three demo evaluations, four demo RAG cases, four demo scan cases, the production build, and `evaluate:portfolio` passed. The artifact ran after its own `npm ci --include=dev` with no environment file. In the in-app browser, the actual rendered scanned page 2 showed 58,000 km and listing page 1 showed 42,000 km. The report's seller question, source labels, mobile layout and note exclusion were visually checked; direct report-link refresh worked. A second tab on `localhost` (separate cookie origin from `127.0.0.1`, not a second browser profile) opened the original sample; independent HTTP clients also confirmed immutable state. Native Print / save PDF did not return through the in-app controls; **no actual printed PDF was produced or inspected**. Final HTTPS-host and native pagination checks remain open.

The separate live `evaluate:auth` regression also passed with two real Managed Auth sessions: synthetic PDF upload/extraction, original citation reads, saved grounded Gemini maintenance Q&A, private notes, cross-account and unauthenticated rejection, sign-out revocation and sign-in restoration. Public-demo verification remains credential-free; live-session results are not used to claim live extraction inside the public fixture demo. The prepared `release/carproof-portfolio.tar.gz` contains the clean allowlisted artifact without runtime dependencies.


### Historical deployment preparation

The initial deployment attempt was blocked by host authentication. That blocker was resolved: both HTTPS services are now published, and the current verification table above supersedes the older local-only results. The release archive is built from an explicit allowlist and excludes environment files, private stores, real uploads, saved answers and private notes. Use the Dockerfiles and service-specific commands below for redeployment.

## Frontend redesign

The app now uses a warm neutral/white/navy visual system with a blue accent, readable review/discrepancy labels and visible keyboard focus. The public root explains the product and links to the read-only sample. The case workspace has **Overview**, **Documents**, **Maintenance Q&A** and **Buyer Report** views; their hashes survive refresh. Private sign-in opens the case list; empty workspaces have a Create case action. Vehicle creation and field correction use native focus-managed dialogs. Evidence opens with the finding and excerpt alongside PDF.js on desktop and a full-height zoomable layout on phones. Seller actions precede document coverage in the report, and private notes remain excluded from print.

Run `npm run build:portfolio`, then `PORT=3005 npm run preview:portfolio`; open `http://127.0.0.1:3005/` or `/demo?case=mileage`. The refreshed archive is `release/carproof-portfolio.tar.gz`. No publishing is performed by these commands. The inventory, page-by-page verification and screenshot index are in [docs/frontend-redesign.md](docs/frontend-redesign.md).

Verification: lint, type checks, 46 tests, demo evaluations and production build passed. Real Managed Auth sessions verified synthetic case creation, Gemini text-PDF extraction, original evidence viewing, checklist/note persistence and account separation. Fixture UI checks separately covered missing variants, no reference, unreadable fields, processing/failed extraction and temporary provider failure/retry. Desktop, tablet and phone layouts and printable preview were inspected. Native Save as PDF was attempted but was not operable through the in-app controls; actual saved-PDF pagination remains unverified.

### Record-led frontend polish

The sample now leads with **“The mileage records disagree.”** in one comparison panel: dated tabular readings, document names, original pages and explicit **View source page** actions. The entry page reuses that comparison. PDF.js uses a compact source/zoom toolbar, a wider desktop split view and full-width phone viewing. Buyer Report items lead with the actual seller question. Auth, case rows, forms, documents and maintenance states share the flatter visual system.

See [docs/frontend-polish.md](docs/frontend-polish.md) for the observed issues, checks and screenshot index. The local entry is `http://127.0.0.1:3005/`; the direct sample remains `/demo?case=mileage`. Sign in on loopback previews opens the separate live workspace at port 3004 (start it with the existing authenticated-live startup command). A future hosted build can set the public URL `VITE_PRIVATE_WORKSPACE_URL` to its separate HTTPS workspace; do not put credentials in a Vite variable. The portfolio service remains read-only and has no live provider/database credentials.

Printable preview and private-note exclusion were checked. Actual native PDF pagination remains unverified; it is not implied by the on-screen preview. The release archive was rebuilt locally; nothing was published.


### Reproducible Render portfolio deployment

`render.yaml` defines one **free Docker web service**, with manual redeploys and no database, disk or provider secrets. `Dockerfile.portfolio` builds the allowlisted synthetic artifact; its final image contains that artifact and runtime dependencies. `.dockerignore` excludes local environment files, uploads, private stores and Git metadata from the build context. The service runs as an unprivileged user and respects Render's assigned `PORT`.

1. Sign in to Render and authorize access to `Lakshyalamba/carproof_ai` if requested. Choose **New → Blueprint**, select `main`, and review `render.yaml`. Confirm the service plan is **Free**; do not create a paid resource or add secrets.
2. Deploy the Blueprint. Check `/api/session` returns `mode: "demo"` and `publicDemo: true`, then visit the assigned HTTPS origin plus `/demo?case=mileage`.
3. Run the HTTP isolation checks from this project:

```sh
PORTFOLIO_BASE_URL=https://YOUR_ASSIGNED_HOST npm run evaluate:portfolio
```

4. Visually inspect both PDF pages, the seller question, fixture maintenance label, phone layout and direct-link refresh against HTTPS. HTTP checks alone do not establish visible PDF rendering.
5. Redeploy after a reviewed push with **Manual Deploy → Deploy latest commit**. Keep automatic deploys disabled until desired. Use Render's previous-deploy rollback if a release fails.

Optional local container verification (requires a running Docker daemon):

```sh
docker build -f Dockerfile.portfolio -t carproof-ai-demo .
docker run --rm -p 3005:3001 carproof-ai-demo
PORTFOLIO_BASE_URL=http://127.0.0.1:3005 npm run evaluate:portfolio
```

Render free services sleep after inactivity and can have a cold start; this is a portfolio preview, not an always-on private beta. See [free-service limits](https://render.com/docs/free). The verified public URL is https://carproof-ai-demo.onrender.com/demo?case=mileage. Render built and ran the Docker image; local artifact checks and hosted HTTPS checks are recorded separately.


### Verified public deployment — 2026-12-10

Public sample: **https://carproof-ai-demo.onrender.com/demo?case=mileage**

Deployed application commit: `998c0dc6c8d6a11eca3640a0861790cb77a62495`. Render service `carproof-ai-demo` (`srv-dcdehhk0916s7397mu7g`), Singapore, Free Docker web service. The public repository was connected directly without granting additional GitHub permissions. It uses `Dockerfile.portfolio`, health check `/api/session`, and manual deployments. The image supplies `PUBLIC_DEMO=true`, `DEMO_MODE=true`, `HOST=0.0.0.0`; Render supplies `PORT`. No provider, database or authentication credentials, private data, database resources or persistent disks were added. Render built the Docker image and reported the service live.

HTTPS verification passed:

- Fresh signed-out in-app browser opened the direct sample; report hash link survived refresh.
- PDF.js visibly rendered **58000 km** on scanned invoice original page 2 and **42000 km** on listing original page 1.
- Buyer Report showed the specific seller question, distinct missing-evidence follow-up, and printable-preview source filenames/pages.
- Maintenance Q&A explicitly stated simulated fixture lookup; its clickable Petrol passage showed the synthetic warning and supporting excerpt.
- Phone-width (390 px) report and Q&A controls worked without horizontal overflow.
- `evaluate:portfolio` against HTTPS passed: credential-free public mode, direct links/assets, image-only page metadata, rejected writes, transient answers, unchanged report, original state for independent HTTP visitors, and inaccessible private IDs/nonpublic files.

Actual native Save as PDF pagination was **not** verified. The on-screen printable report is a separate check. Free-instance cold starts remain a hosting limitation. Earlier blocked-attempt notes above are historical and superseded by this deployment.

Redeploy locally reviewed changes:

```sh
npm run lint
npm run typecheck
npm test
DEMO_MODE=true npm run evaluate
npm run build:portfolio
git push origin main
# Render dashboard → carproof-ai-demo → Manual Deploy → Deploy latest commit
PORTFOLIO_BASE_URL=https://carproof-ai-demo.onrender.com npm run evaluate:portfolio
```

Keep the existing Dockerfile path, Free plan, `/api/ready` health check and manual deploy setting when recreating the service through **New → Web Service → Public Git Repository**. Use the public repository URL `https://github.com/Lakshyalamba/carproof_ai.git`, branch `main`; no account-wide repository permissions are needed. Alternatively use the checked-in Blueprint. After each deployment, visually inspect both original PDF pages as well as running HTTP checks.

## Separate hosted private workspace

The private application uses `Dockerfile.workspace` and `render.workspace.yaml`, **not** the portfolio image or `render.yaml`. The public demo remains at https://carproof-ai-demo.onrender.com/demo?case=mileage with no live credentials. The private service is deployed as `carproof-ai-app` on Render Free in Singapore at **https://carproof-ai-app.onrender.com/**. Its authenticated routes, PDF uploads and live Gemini answers were verified over HTTPS on 2026-12-11. The public demo remains a separate service without private credentials or data.

A clean production Neon project, `carproof-ai-production` (`billowing-smoke-79020488`), was provisioned in Singapore, branch `production` (`br-aged-bread-bidjaauw`), database `carproof`. It contains versioned application/pgvector tables and three re-embedded synthetic references. The development project and its existing cases, users and ownership were not copied or reassigned. New production users start with their own empty workspace. Only synthetic verification accounts/cases were created in the new project.

PDF uploads use the **private** Neon Object Storage bucket `carproof-private-pdfs`. The backend writes immutable randomized keys under a hashed owner prefix, saves the object locator with the existing document record, and removes the temporary local upload after persistence. Extraction, retry and the authorized original-PDF route read the private object through the backend; no public bucket, permanent public URL or storage credential reaches the browser. Existing local/demo documents still use their original local files. A failed metadata commit attempts to remove the uncommitted object. Failed extraction remains retryable; after an interrupted background extraction, use Retry document. No paid Render disk is required.

### Production secrets and startup

Server settings are stored only in ignored `.env.production` (mode 0600) and must be imported into **the private Render service only**. Keep `.env` defaulting to demo mode. The Docker context excludes both files. Required settings are documented in `.env.example`: `DATABASE_URL`, `GEMINI_API_KEY`, generation/embedding model names, `NEON_AUTH_BASE_URL`, a fresh `NEON_AUTH_COOKIE_SECRET`, `AUTH_ALLOWED_ORIGINS` matching the exact HTTPS origin, `PDF_STORAGE=s3`, `PDF_STORAGE_BUCKET`, `AWS_ENDPOINT_URL_S3`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, and `AWS_SECRET_ACCESS_KEY`. Do not paste secrets in chat, Git, Vite variables, build arguments or host logs.

```sh
# Production database only; Node env-file takes precedence over the local demo .env.
node --env-file=.env.production --import tsx scripts/migrate.ts
node --env-file=.env.production --import tsx scripts/ingest.ts
# Render builds Dockerfile.workspace and assigns PORT automatically.
# Its CMD applies checksum-verified migrations then starts the Express service.
# Local verification using the production services (synthetic data only):
HOST=127.0.0.1 PORT=3018 node --env-file=.env.production --import tsx server/index.ts
# In another terminal:
AUTH_EVAL_BASE_URL=http://127.0.0.1:3018 node --env-file=.env.production --import tsx scripts/evaluate-auth.ts
```

Render setup: **New → Web Service → Public Git Repository**, `https://github.com/Lakshyalamba/carproof_ai.git`, `main`, Docker, `./Dockerfile.workspace`, Singapore, **Free**, health check `/api/ready`, Auto-Deploy Off. Import `.env.production` with **Add from .env → Choose a file** before deploying. If the assigned origin differs from the prepared `AUTH_ALLOWED_ORIGINS`, update that value and the production Neon Auth trusted domain before authentication checks. The new production Auth integration allows only the prepared HTTPS domain and has localhost disabled. No OAuth UI was added; sign-in remains the existing email/password flow.

The Free host sleeps after inactivity; it is suitable for this beta preview rather than an always-on service. Gemini calls consume the configured account's quota. The production Auth integration currently uses Neon's shared email sender with email/password sign-up; configure your own SMTP sender and verify delivery before a wider production launch, following [Neon's production checklist](https://neon.com/docs/auth/production-checklist). Do not enable or claim production email verification until its actual email/code flow has been tested.

### Deployment verification status

Local checks passed: lint, type checks, 47 tests (including private S3 round-trip and existing ownership integration tests), three demo evaluations, four demo RAG scenarios and the production/portfolio build. Real production Neon storage returned the synthetic PDF byte-for-byte. Against a local Express server connected to the new production services, the real two-account auth evaluation passed: synthetic PDF upload/live Gemini extraction, original object reads, saved private note, grounded live maintenance answer with citations, foreign/unauthenticated rejection, sign-out revocation and sign-in restoration. These are **local HTTP checks using real backend services**, not hosted HTTPS UI verification. The four live RAG scenarios also passed in one run against the production backend (Petrol, Diesel, missing variant and no matching reference), with retrieval scope, answer grounding and citation resolution checked separately. All four demo scan scenarios and the existing public HTTPS portfolio evaluation passed again. Native scanned-PDF extraction on the new deployment remains a separate verification path; the live upload above was a synthetic text PDF.

After publishing, rerun `evaluate:auth` with `AUTH_EVAL_BASE_URL=https://ACTUAL_PRIVATE_HOST`, then visually verify sign-in, upload, original PDF.js page rendering, live citations and sign-out/back navigation. Restart/redeploy the private service and confirm the earlier PDF is still accessible to its owner. Rerun the public `evaluate:portfolio` and confirm it cannot access any private case IDs. Keep these results distinct from the unchanged public fixture demo. The verified hosted results below supersede the earlier environment-import blocker. Production SMTP delivery remains unverified.


### Private HTTPS release verified — 2026-12-11

Private app: **https://carproof-ai-app.onrender.com/**. Public synthetic demo: **https://carproof-ai-demo.onrender.com/demo?case=mileage**. Create a new production account through the private app; local development accounts/cases were not migrated.

Application commit `e03283a6742f092901e6041cc08ce3a450d92ad4` was deployed to Render service `srv-dcdeutbncjis73fskrj0` using `Dockerfile.workspace`. The Docker build and checksum-verified migrations succeeded. The service uses the imported server-only environment, the clean production Neon project, private object bucket and live Gemini. No paid plan or disk was selected. Automatic deployments are disabled.

Completed against the actual HTTPS app:

- Real two-account integration evaluation: sign-in, owner-derived case creation, synthetic PDF upload/live extraction, original PDF read, saved note and grounded live maintenance answer/citations; known foreign IDs and anonymous requests rejected, including writes/retries/uploads; sign-out replay denied and sign-in restored private state.
- Fresh in-app browser: created an additional synthetic account and case, uploaded a text listing and mixed text/scanned invoice through the normal UI. Live extraction retained the 38,000 km text page 1 and 58,000 km scanned page 2, plus 42,000 km listing page 1. PDF.js visibly rendered the original 58,000 km scan and 42,000 km listing.
- A live Gemini maintenance answer cited the applicable Petrol passage; the source panel resolved its exact excerpt and synthetic/non-OEM warning. Buyer Report reused the saved live answer.
- Addressed state and a synthetic private note survived browser refresh. Printable preview showed the seller question and original source names/pages while excluding the note. At 390 px, the report fit without horizontal overflow. Actual native Save as PDF pagination was not verified.
- Render **Restart service** succeeded. Existing uploaded PDF and private note remained accessible to the owner over HTTPS afterward; the browser session/checklist/note also restored. PDF originals are durable objects, independent of the host's ephemeral filesystem.
- Sign-out cleared the case and returned to sign-in. Browser Back did not restore the private dashboard.
- The public HTTPS portfolio evaluation passed again, and actual IDs from the private evaluation returned 404 on the public demo (401 on signed-out private routes). No live credentials were added to the public service.

Repeat the hosted integration checks from this project:

```sh
AUTH_EVAL_BASE_URL=https://carproof-ai-app.onrender.com node --env-file=.env.production --import tsx scripts/evaluate-auth.ts
PORTFOLIO_BASE_URL=https://carproof-ai-demo.onrender.com npm run evaluate:portfolio
```

Redeploy private changes with a reviewed push to `main`, then **Render → carproof-ai-app → Manual Deploy → Deploy latest commit**. The existing command runs migrations before starting. Keep the demo service on its own portfolio Dockerfile and environment. Rerun the hosted integration checks and visibly inspect original PDF pages after a release. Do not run the local-data import command against production as part of deployment.

A subsequent complete HTTPS recheck passed all four live RAG scenarios and all four live scan scenarios directly against the hosted app. These supersede the earlier local-endpoint-only evaluation. The optional external OCR_URL adapter remains unverified. Custom SMTP/delivery and email verification remain setup work before a wider production launch. Free-host cold starts and provider quotas remain operational limits; no always-on uptime claim is implied.


### Repeat the complete HTTPS checks

The RAG and scan evaluators now accept `APPLICATION_EVAL_BASE_URL`. Without it, they continue to start a temporary local Express server. The remote target must be an HTTPS origin, return live execution mode, and contain no URL credentials, path, query or fragment. Use synthetic verification accounts/documents only.

```sh
# Establish/recheck the two managed test accounts. Credentials stay in ignored
# .env.auth-test.json; provider credentials stay in ignored .env.production.
AUTH_EVAL_BASE_URL=https://carproof-ai-app.onrender.com node --env-file=.env.production --import tsx scripts/evaluate-auth.ts

# Run the four RAG and four scan cases against the actual deployment.
# This reads the synthetic account locally without echoing its password.
APPLICATION_EVAL_BASE_URL=https://carproof-ai-app.onrender.com node --env-file=.env.production --import tsx --input-type=module - <<'JS'
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
const { a } = JSON.parse(await readFile('.env.auth-test.json', 'utf8'));
const env = { ...process.env, AUTH_EVAL_EMAIL: a.email, AUTH_EVAL_PASSWORD: a.password };
for (const script of ['evaluate-rag', 'evaluate-scans']) {
  const result = spawnSync(process.execPath, ['--import', 'tsx', `scripts/${script}.ts`], { env, stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status || 1);
}
JS

# Public demo isolation remains a separate check.
PORTFOLIO_BASE_URL=https://carproof-ai-demo.onrender.com npm run evaluate:portfolio
```

All commands above passed on 2026-12-11. The scan suite confirmed zero text-layer characters on image-only pages; unreadable mileage remained unknown/review, and both mileage-discrepancy citations resolved to byte-identical originals. Browser checks separately confirmed visible PDF contents, saved report progress, live maintenance passage resolution, mobile layout without horizontal overflow, source labels/private-note exclusion in printable preview, and sign-out/back privacy. No native printed PDF was created in this recheck. No changes were made to production auth email settings or the deployed service during this verification.

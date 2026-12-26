# CarProof AI technical audit and baseline

## 1. Executive summary

Audited `5df929d` on `audit/project-baseline`. After fetching, `origin/main` was at `954d052` and `origin/review/ford-maintenance-pilot` was at `5df929d`. The audit follows the newer checked-out branch, which adds the Ford pilot and PR verification. Findings specific to that commit are identified below. Line numbers refer to this snapshot.

All requested checks passed on Node 24. Two independent synthetic probes reproduced evidence-attribution defects despite the green suite. A text extractor can accept a reading that contradicts its exact quoted excerpt. The answer validator can also apply a valid interval to the wrong maintenance item. Fix the text extraction boundary first because its output feeds the timeline, mileage findings, Buyer Report and AI answers.

## 2. Architecture overview

| Area | Current path |
| --- | --- |
| React and state | Vite builds the React/TypeScript client. The root selects the public entry or workspace. The workspace holds case, view, PDF evidence and Q&A state, with navigation and selected sources reflected in the URL. Polling coalesces refreshes, pauses on hidden tabs and cancels stale requests. PDF.js renders the selected original page with a bundled worker. See `client/src/main.tsx:22,40,146,203,221,381,401`, `client/src/polling.ts:3` and `client/src/PdfPagePreview.tsx:13,30`. |
| Express and identity | Node binds the HTTP socket, then starts extraction and cleanup workers. Express serves the client and same-origin API. The Neon Auth proxy allowlists auth operations. Private calls recheck the upstream session and establish a server-derived AsyncLocalStorage owner. Mutations require an allowed Origin. See `server/index.ts:11`, `server/startup.ts:2`, `server/auth.ts:51,92,105,117,220` and `server/workspace.ts:3`. |
| Upload, originals and deletion | The upload route checks case ownership, reserves quota and validates extension, MIME, 10 MB file size and PDF header. Originals use disk locally or private S3-compatible storage. Live writes stage cleanup intent before storing the original and attach the document and job transactionally. The file route rechecks visibility after retrieval. Deletion hides the document/case and invalidates dependencies before background cleanup. See `server/app.ts:88,282,323,350,421`, `server/document-storage.ts:20,31,77` and `server/deletion.ts:9,24,76,103`. |
| Database and recovery | Migrations 001–005 add cases/documents/page facts, vector references, answers, quota/leases, and extraction/cleanup jobs. Owner-filtered reads and case locks scope ordinary mutations. Live workers claim due jobs atomically, recover expired leases, bound retries and fence stale writes. See `server/migrations.ts:4`, `server/store.ts:17,48,238,308,356`, `server/jobs.ts:72,79,228,306,333` and `server/worker.ts:9`. |
| Extraction and mileage | PDF.js inspects up to 50 pages and separates text and scan pages. Gemini structured extraction/transcription, or optional external OCR for scans, produces normalized facts linked to original pages. Backend rules compare dated readings only for the same present identifier and present a decline as a finding to investigate. See `server/document-extraction.ts:17,22,134,221,260,426` and `server/domain.ts:60,65`. |
| Gemini and retrieval | The case-bound agent has a four-tool budget and bounded generation, with a final structured JSON response. Its tools read case evidence, maintenance references or labeled synthetic parts estimates. pgvector narrows by dataset, make, model, year, variant, embedding model and vector dimensions before ranking. Missing or ambiguous coverage has explicit outcomes. Source links bind to captured passages. See `server/agent.ts:27,90,132,215,303`, `server/generation.ts:18`, `server/providers.ts:5`, `server/retrieval.ts:46`, `server/vector-store.ts:22` and `server/reference-citations.ts:45,76,87`. |
| Reports and saved answers | Report items derive from owned findings and captured maintenance. Evidence fingerprints invalidate stale progress or citations. Saved answers are owner-scoped and their write checks the current evidence version. See `server/buyer-report.ts:49,74,284,309`, `server/store.ts:356,400,416` and `client/src/BuyerReport.tsx:87`. |
| Quotas and modes | PostgreSQL serializes UTC daily quotas and extraction admission by owner. Local demo uses synthetic files and a mutable local store. Public demo uses packaged synthetic data, rejects persistent writes and runs without database or workers. See `server/usage.ts:11,47,133`, `server/portfolio.ts:2`, `server/database.ts:4`, `server/app.ts:63` and `server/store.ts:48`. |

## 3. Existing features

- Private workspace with sign-up, sign-in, sign-out, email verification and password recovery screens. Workspace APIs rely on the server-verified session and owner-scoped data access.
- Case setup, uploads, extraction progress, retry, field correction, original-page previews and document or case deletion. Local demo and scan fixtures exercise these paths without credentials.
- Evidence timeline, deterministic mileage and missing-record findings, maintenance Q&A with scoped citations, saved answers and Buyer Reports with private notes and print controls.
- Separate read-only portfolio packaging. The newer pilot commit adds two historical Ford Model TT maintenance passages and an opt-in evaluator. The normal agent still selects the default synthetic reference dataset. The pilot evaluator explicitly selects the separate dataset (`scripts/evaluate-rag-pilot.ts:22`, `server/retrieval.ts:147`, `server/agent.ts:385`, `data/maintenance-pilot.json:2`).

## 4. Test and build results

Ran in a fresh `git archive` checkout of the audited commit with Node **24.24.0**, npm **11.17.0**, `DEMO_MODE=true`, `PUBLIC_DEMO=false` and no local env files. `npm run seed` prepared synthetic data before the seeded evaluator. For the packaged preview, the server ran with `PUBLIC_DEMO=true` on loopback.

| Command | Result |
| --- | --- |
| `npm ci` | Exit 0. Installed 351 packages. npm reported zero known vulnerabilities for that install. Warnings included the Neon Auth transitive peer mismatch, a deprecated package and install-script approval notices. |
| `npm run lint` | Exit 0. |
| `npm run typecheck` | Exit 0. |
| `npm test` | Exit 0. **88 passed, 0 failed, 0 skipped**. Includes owner isolation, upload, scans, grounding, retries, job recovery, deletion, concurrency, quota controls and public boundaries. |
| `npm run seed` | Exit 0. Created three synthetic cases in the isolated checkout. |
| `npm run evaluate` | Exit 0. **3/3** mileage mismatch, consistent history and missing records. |
| `npm run evaluate:rag -- --demo` | Exit 0. **4/4** Petrol, Diesel, variant clarification and unmatched vehicle. Uses fixture retrieval. |
| `npm run evaluate:scans -- --demo` | Exit 0. **4/4** readable scan, mixed pages, unreadable mileage and scanned mileage discrepancy. Uses deterministic fixtures. |
| `npm run build` | Exit 0. Bundle warning above 500 kB. Main JS 719.75 kB minified and 217.80 kB gzip. Separate PDF worker 1,271.91 kB. |
| `npm run build:portfolio` and `npm run evaluate:portfolio` | Both exit 0. Packaged 41 allowlisted files. HTTP smoke covered direct links and assets, PDF/page metadata, denied writes and private IDs, transient questions and a second visitor. |

The local in-app browser displayed the packaged demo overview and both mileage records. Actual PDF canvas contents, private signed-in browser navigation and print output were outside the completed browser check. Docker CLI was present, but the daemon socket was unavailable. Container builds, Render behavior, real Neon Auth/SMTP, PostgreSQL execution, S3 failure recovery and Gemini/OCR calls were not exercised in this audit. The test evidence covers adapters, fixture routes and transaction doubles where applicable. No production credentials or user data were used.

## 5. Confirmed bugs

| ID | Finding and evidence | Reproduction and observed result |
| --- | --- | --- |
| C1 | **CONFIRMED. Text extraction validates the quote without checking the fact against it.** The cited page must contain the excerpt, while the mileage can be any in-range integer. That value can feed the deterministic discrepancy rule. `server/document-extraction.ts:72–94,297–302`, `server/domain.ts:65–105`. | From the isolated checkout, generate the listing with `npm run fixtures:scans`. Pass `uploads/scan-fixtures/newer-listing.pdf` to `extractPdfBytes` with a stub completion, mode `live`, and one fact with page 1, date `2026-11-20`, identity `MH02AB1234`, empty items and notes, `km: 58000`, and excerpt `42000 km`. The function returned `km: 58000` paired with that excerpt. |
| C2 | **CONFIRMED. Maintenance interval validation does not bind the quantity to its service item.** Applicable passage and exact excerpt checks precede a set-based numeric match. `server/reference-citations.ts:103–125,133–164`, `data/reference.json`. | Call `validateGrounding` with the Petrol vehicle scope, its applicable engine oil/filter passage and full excerpt, empty document evidence/citations, and `maintenance=true`. Against the passage’s 10,000 km interval, the validator accepted “Replace the timing belt every 10,000 km.” |
| C3 | **CONFIRMED. Unpackaged public mode starts with missing fixtures and returns an internal file error.** Listener startup does not check the public store. The store reads a relative path, and Express returns the raw error message. `server/index.ts:1–16`, `server/store.ts:64–65`, `server/app.ts:540–553`, `scripts/prepare-portfolio.ts:5–15`. | After building, run public mode from the source root without a `portfolio-data` directory and open `/demo?case=mileage`. The port bound and the UI displayed an ENOENT for `portfolio-data/store.json`. Running the packaged preview from its own directory worked. |

## 6. Security and reliability risks

| ID | Classification and evidence |
| --- | --- |
| R1 | **RISK. Authentication assurance and abuse limits.** The API checks the upstream session and the configured Origin for writes. It forwards the provider's `emailVerified` field but authorizes on session presence. If verified email is a release requirement, confirm the end-to-end provider policy. IP rate limiting is in process and resets on restart or between replicas. Review proxy settings and use shared or edge limits if needed. Current isolation tests passed, with no cross-account access observed. `server/auth.ts:51–100,128–160,220–234`, `server/auth-isolation.test.ts`, `render.workspace.yaml:22`. |
| R2 | **RISK. PDF resource and temporary-file bounds.** Multer limits accepted upload bytes and PDF.js limits pages. The S3 read path has no explicit application deadline and buffers the stream before its final size check. Parsing and storage reads can precede deadline enforcement at the provider boundary. A crash before durable cleanup intent exists can leave a Multer staging file behind. `server/app.ts:88–98,323–360`, `server/document-storage.ts:77–95`, `server/document-extraction.ts:22–41,426–434`, `server/deletion.ts:9–17`. |
| R3 | **RISK. Prompt and output validation have bounded coverage.** The agent treats uploaded text as untrusted, restricts tools to the case and validates captured citations. The keyword test for maintenance intent and numeric-unit patterns leave gaps for paraphrases, unsupported qualitative claims and other units. Scan checks use a model transcription and a substring check for odometer digits. Add synthetic tests around intent, claim semantics and unit/field attribution. `server/agent.ts:132–159,215–228,292–308`, `server/reference-citations.ts:112–165`, `server/document-extraction.ts:153–174`. |
| R4 | **RISK. Storage locator and error boundaries.** The upload response and case detail include the internal document file field, whereas the case list removes it. The file route requires ownership, and the S3 bucket remains private. Keep storage locators server-side and restrict raw exception details to sanitized internal diagnostics. `server/app.ts:240–250,270–280,365,421–433,540–553`. |
| R5 | **RISK. Availability signals miss key dependencies.** Render uses `/api/session` for health, which can succeed without testing the application schema, S3 or queue progress. Startup applies migrations in the workspace container, then starts workers. Review readiness, rollback and alerting for repeated worker failures and exhausted cleanup. The oldest-20 claim window can also defer work behind candidates that are repeatedly blocked. `render.yaml:11`, `render.workspace.yaml:12`, `Dockerfile.workspace:26`, `server/auth.ts:110–116`, `server/jobs.ts:72–104,133–140` and `server/worker.ts:29–55`. |
| R6 | **RISK. Reference provenance and ingestion lifecycle.** Scope is applied before ranking and checked again on returned payloads. Synthetic references remain evaluation material. The pilot records edition, market and source link, but this audit did not independently verify the historical source or run the pilot live. Ingestion upserts by dataset and passage ID. It has no retirement step for removing stale passages absent from a revised source manifest. `server/vector-store.ts:22–43`, `server/retrieval.ts:110–124`, `scripts/ingest.ts:46–85` and `data/maintenance-pilot.json:2–30`. |

## 7. Maintainability and coverage

- **ENHANCEMENT. Release confidence.** PR CI covers Node 24 tests and packaged demo smoke. It does not build both deployment containers, start PostgreSQL with pgvector, or verify rendered pages through a browser. Add disposable infrastructure checks for migration replay, parallel claims, restart and cleanup. Keep paid-provider and managed-auth verification as separate opt-in staging checks. See `.github/workflows/release-verification.yml:3–61`, `server/jobs-test-support.ts`, `server/job-verification.ts` and both Dockerfiles.
- **ENHANCEMENT. Baseline and contracts.** README has good historical evidence but mixes deployment, previous local baselines and Node 22+ guidance. Both Docker images and PR CI use Node 24, while `package.json` has no engines field. Question/answer and store boundaries also contain broad `any` payloads. Define shared typed responses and a single current verification section. See `README.md:14–45,121–131`, `package.json:1–31`, `server/agent.ts:55–62` and `server/store.ts:12–15`.
- **ENHANCEMENT. Performance.** The build warned about main bundle size. Live workspace reads group facts by repeatedly scanning all result rows, and the mileage comparator evaluates pairs. Measure large synthetic workspaces before changing the query or comparison semantics. See `client/src/PdfPagePreview.tsx:1–10`, `server/store.ts:17–45` and `server/domain.ts:65–105`.

## 8–9. Prioritized roadmap and acceptance criteria

No P0 incident was demonstrated. Treat confirmed cross-account disclosure, data loss, or exposure of production secrets as P0 if independently verified.

| Order | Priority | Improvement | Acceptance criteria |
| --- | --- | --- | --- |
| 1 | P1 | Ground extracted text facts in original page evidence (C1). | The 58,000/42,000 mismatch probe rejects the unsupported value or leaves it unknown for review. A correct reading, exact source excerpt and original page survive. Valid mixed, scanned, correction and deterministic discrepancy scenarios still pass. |
| 2 | P1 | Bind maintenance quantities to applicable service items and state intent explicitly (C2, R3). | Reject the timing-belt substitution and ambiguous claims. Preserve valid Petrol/Diesel intervals, source binding, unknown-variant clarification, the historical pilot miles case and clear no-reference answers. |
| 3 | P1 | Bound PDF and storage operations and sanitize document DTOs and errors (R2, R4). | Oversized or stalled synthetic reads end within a measured time and byte budget. Temporary staging files are recovered safely. API payloads omit internal locators, raw driver messages and file paths. Owned source rendering and deletion isolation still pass. |
| 4 | P1 | Validate managed auth and durable jobs in isolated staging (R1, R5). | Two test accounts exercise sign-in, expiration, reset, CSRF and cross-account denials. Disposable PostgreSQL with pgvector verifies migrations, parallel claims, lease recovery, bounded retries and outbox replay. The readiness check exposes actionable dependency failures without credentials. |
| 5 | P2 | Make the release baseline reproducible across both modes (C3, R6). | Node 24 is explicit. Both images build and boot in CI, and the packaged portfolio opens both cited pages in a browser smoke. Missing fixtures produce controlled startup failure. Dataset updates have provenance and retirement checks. Document the deployed commit separately from local verification. |
| 6 | P2 | Measure and optimize report, workspace and frontend load. | Record bundle and fixture performance before and after. Group facts in one pass or at query time where measured. Lazy-load preview code if beneficial. Findings, cited pages, controls and print behavior remain stable. |

Implement **item 1** next. A targeted validation change at the extraction boundary plus a stubbed regression can address the reproduced false reading without a schema or deployment change.

## 10. Features that must remain unchanged

- Owner-derived workspace isolation and private originals. Keep credentials and user documents out of logs, packaged demos and source control.
- Credential-free local demo and immutable public portfolio. Keep synthetic references labeled and separate from live retrieval and the Ford pilot.
- Deterministic mileage findings, original document and page citations, variant-scoped retrieval, read-only agent tools and explicit insufficient-evidence outcomes.
- Case creation, upload/retry/deletion, job recovery, usage quotas, saved answers, Buyer Report notes and print behavior.
- Purpose and separation of the workspace and portfolio services. This audit changes only this report.

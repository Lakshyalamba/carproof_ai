# CarProof AI

An evidence-first investigation workspace for used-car buyers. React/TypeScript/Vite UI, Express backend, Google Gemini extraction and tool-calling Q&A, Neon PostgreSQL persistence and pgvector retrieval. Original document/page citations, deterministic mileage checks and the credential-free demo remain intact.

## Start the credential-free demo

Node 22+ is recommended. Run from this directory:

```sh
npm install --cache /private/tmp/carproof-npm-cache
test -f .env || cp .env.example .env
# Keep DEMO_MODE=true in .env
npm run seed
npm run dev
```

Open http://127.0.0.1:5173. Demo mode always uses local `data/store.json`, deterministic PDF extraction, synthetic references and a simulated agent, even if `DATABASE_URL` is configured. It does not exercise Gemini, PostgreSQL retrieval or OCR. The seed command replaces only the three named demo cases; other records are preserved.

**The mileage mismatch** has a 58,000 km invoice dated 2025-06-14 and a 42,000 km listing dated 2026-11-20. Open both source buttons in the finding to view the original PDF page and excerpt. Create a case and upload `uploads/consistent-service.pdf` as a service invoice to exercise normal upload/processing. Accepted PDFs are at most 10 MB and checked by extension, MIME and header. Demo extraction recognizes ISO dates, `Registration:`, readings in km, `Work:` and `Notes:`. Scanned and mixed PDF pages use the configured Gemini model by default; no additional OCR provider is required.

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

Cases live in `app_cases`, documents in `app_documents`, original page relationships in `document_pages`, and ordered, schema-validated source facts in `extracted_facts`. Findings are recomputed deterministically. Existing logical owners are retained; records without an owner use `CASE_OWNER_ID=local`. Reads are scoped to this configured owner. This remains a loopback, single-user MVP; this setting is not a replacement for authenticated multi-user authorization.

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

`evaluate:rag` starts the actual Express app on a temporary loopback port and uses the normal HTTP case/question routes. It checks retrieval scope independently from answer grounding, with actual mode, tool calls, query-embedding/PostgreSQL-query flags, retrieved source IDs, citation checks and link resolution in JSON output. It reuses only empty synthetic evaluation cases; uploaded buyer documents are excluded. Missing configuration yields **BLOCKED**, never demo success. Exit codes: 0 pass, 1 fail, 2 blocked.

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

The normal upload endpoint accepts unencrypted PDFs up to **10 MB and 50 pages**, including image-only scans and mixed text/scanned PDFs. Images must be wrapped in a PDF; standalone JPEG/PNG uploads are not accepted. Pages with fewer than 40 usable letters/digits (or excessive replacement characters) are routed to the visual path individually. Text pages retain the existing structured text extraction. Gemini receives only each low-text page as a single-page PDF; the server assigns the original uploaded page number to its facts. Source links continue to open the unmodified original PDF at that page.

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

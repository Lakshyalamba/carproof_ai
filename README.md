# CarProof AI

An evidence-first used-car investigation workspace: React + TypeScript + Vite, Express + TypeScript, MongoDB, OpenAI extraction/agent/embeddings and MongoDB Atlas Vector Search. It remains runnable without credentials in explicitly labeled demo mode.

## Run the existing demo

Use Node 22+ and run from this project directory:

```sh
cd "/Users/lakshyachoudhary/My Projects/carproof_ai"
npm install --cache /private/tmp/carproof-npm-cache
# Create .env only if you do not already have one:
test -f .env || cp .env.example .env
npm run seed
npm run dev
```

Open http://127.0.0.1:5173. With `DEMO_MODE=true`, the app uses deterministic extraction, fixture reference lookup and a simulated agent. **No embeddings, Atlas queries or paid LLM calls are exercised in demo mode.** Synthetic maintenance content is labeled in answers and in source previews, including when live providers are used.

Select **The mileage mismatch**, open both service/listing source buttons, then ask **What maintenance might be due?** The older invoice shows 58,000 km and the newer listing shows 42,000 km. **A consistent history** has 38,000 then 42,000 km. **An incomplete picture** lacks an identifier, variant and service invoice. Maintenance questions in the incomplete case ask you to select Petrol or Diesel; the selection is saved and the question resubmitted.

For upload verification, create a case (Maruti Suzuki / Swift / 2019 / Petrol) and upload `uploads/consistent-service.pdf` as a service invoice through Document desk. Maximum upload size is 10 MB; extension, MIME and PDF header are checked. Deterministic demo extraction recognizes ISO dates, `Registration: IDENTIFIER`, `12345 km`, `Work: item; item` and `Notes:`. Other layouts may remain unknown. Scanned PDFs require the separately configured OCR adapter.

Seed preserves user-created cases and replaces only the three named demo cases. Cases are stored in local `data/store.json` without MongoDB, or the existing MongoDB `workspace` collection when configured. Uploaded PDFs stay in `uploads/`.

## Synthetic retrieval dataset

`data/reference.json` contains deliberately synthetic, **non-OEM** passages for 2018–2021 Maruti Suzuki Swift variants. Different intervals for the same item make accidental cross-variant retrieval visible:

| Source ID           | Variant | Section                | Synthetic oil inspection interval                  |
| ------------------- | ------- | ---------------------- | -------------------------------------------------- |
| `cp-swift-petrol-1` | Petrol  | 1 · Routine inspection | 10,000 km / 12 months                              |
| `cp-swift-petrol-2` | Petrol  | 2 · Around 60,000 km   | Additional inspection context; not an oil interval |
| `cp-swift-diesel-1` | Diesel  | 1 · Routine inspection | 7,000 km / 6 months                                |

Every passage has a stable source ID and chunk passage ID, section, make, model, year range, variant and synthetic label. These intentionally different values are evaluation fixtures, not real maintenance recommendations.

## Configure and seed live RAG

Edit the local, ignored `.env` file. Do not put secrets in the client or fixtures:

```dotenv
DEMO_MODE=false
MONGODB_URI=<your Atlas connection string>
MONGODB_DATABASE=carproof
OPENAI_API_KEY=<your local key>
LLM_MODEL=gpt-4.1-mini
EMBEDDING_MODEL=text-embedding-3-small
EMBEDDING_DIMENSIONS=1536
MAINTENANCE_COLLECTION=maintenance_eval_v1
```

Prerequisites: an Atlas deployment supporting Vector Search, a database user with read/write access to this database, an Atlas network access entry for this machine, and OpenAI access to the selected chat/embedding models. Automated index creation also needs Atlas search-index management privileges; otherwise create the index in Atlas's UI. Provider requests have timeouts. No OCR configuration is needed for the RAG evaluation.

```sh
npm run ingest -- --create-index
```

This creates the dedicated evaluation collection if needed, embeds the synthetic passages, and creates `maintenance_vector` when absent. It never deletes existing data or writes to the original `passages` collection. Stable document IDs and content hashes make unchanged re-ingestion idempotent and avoid repeated embedding charges. Existing indexes are checked for compatibility and never replaced automatically. Collection names must start with `maintenance_dev` or `maintenance_eval`.

For manual index creation, use `data/vector-index.json` on `carproof.maintenance_eval_v1` (or your configured database/collection). **Wait until the index is queryable** before running evaluation. Its filters cover make, model, variant, year range, dataset ID, embedding model and embedding dimensions. Ingestion and query embeddings share the same server configuration; the OpenAI `dimensions` parameter and returned vector length are checked. To change dimensions, update both `.env` and the index definition, rebuild that index and re-ingest. Use a new dedicated evaluation collection for experiments with other dimensions/models. The script reports setup errors without printing connection strings or credentials.

`npm run ingest` reuses an index created manually; it does not by itself prove retrieval works. Restart the app after changing `.env`:

```sh
npm run dev
```

In the UI, create/select a **synthetic** 2019 Swift Petrol or Diesel case, then ask **What is the engine oil and oil filter maintenance interval for this vehicle?** The answer must show its live-provider mode, synthetic source warning and **Open maintenance source** link. That link opens the exact passage and supporting excerpt cited by this answer. Test with synthetic/redacted uploads only; live extraction sends PDF text to the configured LLM, and the agent sends case evidence to the LLM.

## Repeatable RAG evaluation through the real HTTP routes

```sh
# Credential-free: never claims live success, ignores any configured MongoDB URI
npm run evaluate:rag -- --demo

# Live: requires DEMO_MODE=false and the credentials/index above
npm run evaluate:rag
```

The runner starts the same Express app on a temporary loopback port; there is no separate mock HTTP implementation and no need to run the dev server first. It creates or reuses clearly named synthetic evaluation cases through `POST /api/cases`, checks the independent `POST /api/cases/:id/maintenance-search` route, and submits questions through the existing `POST /api/cases/:id/questions` route. Existing user cases/documents are preserved. The runner only reuses cases with no uploaded documents and checks that condition before provider requests; buyer uploads are never part of this evaluation. Temporary HTTP listeners and MongoDB connections are closed afterwards.

| Scenario              | Retrieval check                            | Answer grounding check                            |
| --------------------- | ------------------------------------------ | ------------------------------------------------- |
| Petrol (A)            | Only matching Petrol passages              | 10,000 km and Petrol citation; no Diesel interval |
| Diesel (B)            | Only matching Diesel passages              | 7,000 km and Diesel citation; no Petrol interval  |
| Variant missing       | Both options, no variant-specific passages | Explicit selection request; no interval           |
| No reference (Baleno) | No applicable source                       | Insufficient reference evidence; no interval      |

JSON output reports requested/actual mode, separate retrieval-scope and answer-grounding results, query-embedding/Atlas-query flags, LLM and tool calls, retrieved source IDs, citation validation and citation-link resolution. Live success requires actual query embedding, Atlas retrieval and tool-calling LLM completion for the matched cases. A fixture result never counts as a live pass. Missing configuration marks all live scenarios **BLOCKED** with the local environment variable names. Exit codes: `0` pass, `1` failure, `2` blocked. OCR is always reported separately as **NOT VERIFIED**.

The application also exposes `GET /api/status` with non-secret mode/configuration status. Missing credentials, unavailable Atlas, missing passages, ambiguous variants, provider failures and invalid grounding produce explicit states; there is no implicit demo fallback. Unsupported answers are suppressed rather than shown as successful guidance.

## Citation validation and agent bounds

Three read-only tools remain: `get_case_evidence`, `search_maintenance_reference` and `get_parts_estimate`. Inputs must match the selected case. The LLM chooses tools within four calls and six completions. Maintenance answers require the retrieval tool. Uploaded text is evidence, never instructions.

The server validates document citations against case facts and maintenance citations against the **captured passages returned by that request's tool**, not a later search. It verifies passage ID, vehicle scope, supporting excerpt, required citations and numeric interval/readings support. This catches fabricated IDs, wrong variants and unsupported numeric intervals; it is not a general semantic proof that every possible sentence is entailed. Missing/ambiguous retrieval is guarded deterministically before variant-specific guidance can be returned.

Reference links are scoped to case + answer request + cited passage, stored in a bounded in-memory cache, and expire after 30 minutes or server restart. Expired links ask the buyer to resubmit the question. The source view always retains the synthetic label. Parts prices remain seeded demo estimates even with live AI.

## Full verification

```sh
npm run lint
npm run typecheck
npm test
npm run evaluate
npm run evaluate:rag -- --demo
npm run build
```

The original `npm run evaluate` checks the three seeded demo cases (run with `DEMO_MODE=true`); it does not claim live RAG verification. Unit tests cover the mileage rules, metadata prefilters, wrong-variant results, missing citations, fabricated excerpts, unsupported intervals, case/request scoping, missing configuration, retrieval failure and the tool budget. Provider calls in unit tests use explicit adapters, not actual live services.

For a production build preview:

```sh
npm run build
npm start
```

Open http://127.0.0.1:3001. The server remains a local, single-user MVP: no authentication, loopback binding, a single MongoDB workspace state document, and local PDF storage.

## OCR is separate

Optional `OCR_URL` accepts `POST {base64,mimeType}` and returns `{pages:[{page:1,text:"..."}]}`. `OCR_API_KEY` is sent as a bearer token. To verify OCR, configure these locally and upload a synthetic **scanned** PDF through the normal UI; verify extracted fields and page citations independently. Text PDFs, unit tests and successful live RAG runs do **not** verify OCR.

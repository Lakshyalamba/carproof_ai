# PDF security and reliability

## Findings and lifecycle

Audit C3 confirmed public mode listened before checking packaged fixtures and exposed ENOENT through the API. R2/R4 identified unbounded storage reads and raw error messages. The previous parser also ran on the API event loop.

Authenticated uploads check ownership and quota before bounded multipart reception. The server validates the original bytes in a child process before storing the original and queuing extraction. Workers recheck ownership and lease validity, read bounded bytes, extract text or split scanned pages, and persist facts transactionally. Authorized citation reads use the same bounded storage and PDF checks. Deletion hides records and fences job completion while the cleanup outbox removes originals.

## Server limits

All values are server-controlled. Invalid values fail startup. The caps below are enforced in pdf-limits.ts.

| Variable | Default | Range |
| --- | --- | --- |
| PDF_MAX_BYTES | 10 MiB | 1024–10485760 bytes |
| API_JSON_BYTES | 102400 | 1024–1048576 bytes |
| PDF_MAX_PAGES | 50 | 1–100 |
| PDF_PAGE_CHARS | 30000 | 1–100000 |
| PDF_TOTAL_CHARS | 200000 | 1–500000 |
| PDF_IMAGE_PIXELS | 16000000 | 1–24000000 |
| PDF_TOTAL_PIXELS | 100000000 | 1–250000000 |
| PDF_SCAN_PAGES | 25 | 0–50 |
| PDF_PARSE_MS | 15000 | 100–60000 |
| PDF_READ_MS | 15000 | 100–60000 |
| PDF_OCR_MS | 45000 | 100–120000 |
| PDF_AI_MS | 60000 | 100–120000 |
| PDF_PARSERS | 1 | 1–2 per process |
| PDF_TRANSFERS | 2 | 1–4 per process |
| EXTRACTION_WORKERS | 2 | 1–4 per process |
| AI_EXTRACTION_TIMEOUT_SECONDS | 600 | 30–3600 |

Defaults preserve the existing upload ceiling and typical service invoices. Page, image, text and scan budgets reject the entire document when exceeded. Reduce limits on smaller hosts. Increase only after measuring memory and processing time.

## Processing and failure behavior

Multipart reception counts actual bytes, caps fields and limits request duration. Filenames are display-only. Storage reads count bytes even with missing or inaccurate metadata. Local reads reject symlinks and nonregular files. The parser checks the PDF header, final cross-reference offset and trailer, then validates page count, image dimensions and cumulative budgets. Encrypted documents fail validation.

The parser runs in a separate Node process with a 128 MiB V8 heap cap. A deadline or cancellation sends SIGKILL and waits for process closure before releasing the slot. Provider requests receive abort signals and retry delays are cancellable. The existing job lease fences stale results. Permanent PDF errors terminate the job, while transient storage or worker failures retain bounded retries. Cleanup uses the existing durable outbox. No migration was required.

API errors return stable codes and safe messages with request IDs. Logs contain codes and IDs for unexpected failures. Document responses omit storage paths. Public startup validates the manifest, hashes, case structure, references, assets and PDF pages before listening. /api/live reports process liveness and /api/ready reports completed startup. Workspace startup checks configuration and the local database schema without calling Gemini. Render health checks use /api/ready.

## Verification

Node 24.24.0 passed lint, typecheck, 189 tests with zero failures or skips, seeded evaluation 3/3, demo RAG 4/4 and adversarial grounding 13/13, demo scans 4/4, production build and six packaged HTTP smoke groups. The build retains the Vite bundle-size warning.

Before the fix, synthetic tests confirmed missing fixtures could start, a filesystem error exposed its path, and oversized stored files were read. Fresh probes found repaired invalid cross-reference offsets, delayed retry cancellation and arbitrary quota error text. These now have regression coverage. Tests also cover actual process termination, concurrent parsers, chunked uploads, streaming limits, encrypted PDFs, deletion, and transient job recovery.

## Limitations and operations

The V8 cap does not bound native allocations or total container RSS. Image dictionary checks and PDF.js limits cannot identify every malicious PDF. Use container memory and CPU limits, monitor worker failures and cleanup backlog, and keep dependencies updated. Limits apply per process, with existing PostgreSQL per-user quotas across replicas. Provider cancellation depends on the SDK and remote service honoring abort signals. Live Gemini, external OCR and production storage were not called. Browser rendering was not visually verified.

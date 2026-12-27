# Buyer decision intelligence

## Scope

Existing case evidence, the guarded maintenance-rule parser and the Buyer Report remain authoritative. Derive structured service records from explicit source lines and preserve ambiguous mentions. Store only explicitly entered private planning values and evidence-bound buyer confirmations in the owned case JSON. Compare two or three owned cases with set-based reads. Add an opt-in print cost section and an allowlisted, privacy-preserving JSON export to the existing report.

## Service record and scheduling rules

Each derived record contains a case-scoped fingerprint, recorded vehicle identifier, normalized component and action, status, optional ISO service date and odometer reading, original document/page/excerpt, provenance and review flag. Buyer confirmation is a separate attribute. Deleting a document removes its records. Editing a fact invalidates its previous fingerprint and makes the edited statement ineligible as a planning baseline.

Completion requires a complete recognized line in the extracted text page and in the exact source excerpt. Examples include `Completed work: replaced engine oil` and `Inspected component: engine oil`. The text path checks the entire page for qualifiers such as estimates, quotations and noncompletion. Wordings that cannot be interpreted safely remain mentions or unknown. Confirming a record as the buyer does not promote it to documentary evidence. Inspection can satisfy an inspection rule. It cannot satisfy a replacement rule.

Planning also requires explicit service date and vehicle identifier fields in the excerpt, a supported current dated odometer, a consistent identity/history, a fresh grounded reference matching the vehicle, and an explicit same-component and same-action recurring interval. A calendar interval advances by months and clamps to the last day of the resulting month. Distance uses kilometres, with an explicit miles conversion. Dual thresholds apply only when the source establishes whichever comes first. The assessment uses UTC by default and accepts an injected date for tests. Ranges, initial or approximate milestones, operating-condition-specific rules and contradictory evidence leave the schedule **Not assessable**. A displayed threshold is relative to the supplied records and assessment date. The car may have travelled since the most recent verified reading.

Legacy facts without a verified service line, scans/OCR, generic entries and unsupported invoice layouts stay reviewable without establishing completion. The text-page pass works during normal extraction or a buyer-initiated normal reprocessing action. This phase requires no automatic reprocessing or new provider request.

## Comparison and private planning

Compare two or three distinct owned cases. One read-only repeatable-read snapshot selects their cases, documents and facts in three set-based queries, with owner and soft-deletion filters. Each case is analysed separately. Missing values remain unknown, zero stays explicit, and different currencies remain separate. Evidence coverage conveys what the uploaded records support. It cannot establish condition or rank purchases.

The cost planner validates one currency and up to eight optional nonnegative decimal strings. It adds integer minor units. Negotiated price takes precedence over asking price. Without either price, the plan can show entered extras but has no complete budget. Currency changes clear the draft to require deliberate re-entry. The form accepts one estimate per category and no generated prices or low/high prediction. All costs are private estimates and imply no repair or purchase recommendation.

## Reports, export and storage

The existing Buyer Report shows seller questions, findings and progress, followed by evidence, limitations and an optional cost planner. Report PDF output uses browser printing. Tables repeat their header when paginated, and evidence labels carry the source filename and original page. Notes and budgets are excluded by default. The explicit cost-summary toggle applies to the current print session. JSON export never includes plans or notes.

The version 1 JSON export includes a UTC timestamp, make/model/year/variant, supported findings, validated mileage observations with provenance, service status, maintenance thresholds and coverage. Source references use export-local document labels and original page numbers. The export omits original filenames, raw excerpts, recorded registration/VIN, account or case identifiers, buyer confirmations, storage locations and signed URLs. Review vehicle descriptors before sharing an export.

| Method and route | Purpose |
| --- | --- |
| `GET /api/cases/compare?ids=id1,id2` | Owned private comparison |
| `PUT /api/cases/:id/purchase-plan` | Replace the private amounts and currency atomically |
| `PUT /api/cases/:id/service-confirmations/:recordId` | Update an evidence-specific buyer confirmation |
| `GET /api/cases/:id/export` | Download versioned JSON for an owned case or public synthetic case |

No SQL migration is required. Optional private fields live in the existing owned case payload. Verified service lines live in the existing extracted-fact JSON, with old payloads remaining readable. Both write paths use the existing owned case transaction and public write guard. Normal correction and deletion invalidate derived results. Deploy order has no database prerequisite for this change. Reverting the application hides the new features, and the optional payload fields require no data conversion for existing reads. An older extraction worker can replace a fact without preserving verification, so completion stays conservative during mixed-version processing.

## Verification and remaining limits

See the [development summary](PROJECT_DEVELOPMENT_SUMMARY.md) for verification and release status. Reproduce the targeted deterministic suite with `DEMO_MODE=true node --import tsx --test server/buyer-decision.test.ts` in a credential-free checkout. See the [portfolio walkthrough](PORTFOLIO_DEMO.md) for local Chromium and the packaged preview. Service assertions cover synthetic fixtures only. Live staging, managed email delivery, real-world invoice variability and native OS printing remain unverified for this phase.

| Local measurement | Result |
| --- | --- |
| Initial JavaScript | 90.38 kB gzip, from 86.86 kB in Phase 9 |
| CSS | 12.41 kB gzip, from 12.17 kB |
| Lazy PDF viewer | 134.27 kB gzip, unchanged |
| Synthetic mileage analysis | 0.11 ms median, 0.15 ms p95 over 200 warmed iterations |
| Two-case loopback comparison, disposable PostgreSQL | 2.57 ms median, 6.47 ms p95 over 30 requests with a synthetic session stub |
| Two-case loopback comparison, synthetic file store | 1.46 ms median, 4.07 ms p95 over 40 requests, 3,137-byte JSON response |
| Chromium public report, print and text extraction | Three A4 pages from both desktop and phone widths, 466 ms and 411 ms in the capture run |

These single-machine measurements use small synthetic cases. They exclude managed network latency, Gemini, and larger document collections. Existing case analysis, printing and export make no additional provider requests. Comparison runs one snapshot with three scoped reads and no query per case. Visual captures and the generated A4 PDFs are in the local ignored `work/buyer-decision/` directory.

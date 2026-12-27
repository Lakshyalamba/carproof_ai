# Evidence-grounded mileage validation

## Root cause

The text extractor verified that Gemini's quote occurred on the indicated PDF page. It accepted the separate mileage field if it was a plausible integer, even when the quote contradicted it. Vision had a similar gap because it looked for the digits anywhere in the transcription. External OCR verified the quote without verifying the reading. A surviving number could reach the mileage comparison, timeline, Buyer Report and assistant as a fact.

## Validation pipeline

- **Text PDF.** Verify the original page number and exact excerpt as before. Then find the labeled odometer field in the actual PDF.js page text and require the cited excerpt to include that complete field. An invalid page or fabricated excerpt still follows the existing citation-error path.
- **Scanned PDF.** Apply the same mileage rule to the Gemini transcription or the OCR response for the original page. Keep vision certainty checks. The saved `transcription` provenance means the reading agrees with the transcription. Visual accuracy still depends on the transcriber and buyer review of the original scan.
- **Demo.** Use the same field parser for local text extraction and check the known hash-matched scan fixture excerpts. The immutable portfolio continues to use its packaged synthetic facts.
- **Downstream.** Invalid mileage becomes `null` with a review reason. Its page, excerpt and other extracted fields remain available. The existing extraction completion path uses review reasons to set document status. Mileage checks use non-null readings. New live answers must support stated vehicle distances with the normalized mileage field of a cited fact. A raw quote from a rejected fact cannot supply that number.

The provenance field lives in the existing fact JSON. No SQL migration is required. The values are `source-text`, `transcription`, `synthetic` and `buyer`.

## Formats and ambiguity

Supported labels include **odometer**, **odometer reading**, **mileage**, **mileage reading**, **kilometer/kilometre reading** and **km reading**. Whole readings can be plain, comma-grouped or space-grouped, including nonbreaking and narrow nonbreaking spaces. Units must be explicit in a recognized label, adjacent to the value or in parentheses after the label. Explicit miles use **1 mile = 1.609344 km**, rounded to the nearest whole kilometer. The submitted extracted value must already equal that normalized kilometer figure. Conflicting units, decimals, malformed digits, missing labels and unsupported units require review.

The whole page or transcription is considered even for a short quote. The parser groups candidate total readings by dated service, invoice, inspection or listing events when the page contains multiple dates. The fact must select a matching event and cite the complete labeled field. Equivalent readings for that event can agree. Conflicting totals, ambiguous excerpt positions and uncertain event associations require review. Invoice numbers, prices, service intervals and obscured digits cannot substitute for a labeled reading.

| Source evidence | Proposed value | Before | After |
| --- | --- | --- | --- |
| `Odometer: 42000 km` | 58,000 km | 58,000 km accepted on the text-PDF path | Unknown with review reason, original quote retained |
| `Odometer: 42 000 km` | 42,000 km | 42,000 km accepted on the text-PDF path | 42,000 km supported by the original field |
| `Odometer: 100 miles` | 161 km | Plausible integer accepted on the text-PDF path | 161 km accepted through explicit conversion |
| `Odometer: 58000 km. Odometer: 42000 km.` | Either number | A matching quote could pass | Unknown until the service event can be established |

## Buyer corrections and historical records

The existing owner-scoped fact correction route assigns `buyer` provenance when a buyer supplies or changes mileage or changes the associated date. A correction to other fields on an already validated fact preserves its mileage provenance. The server keeps the existing original page, excerpt and extraction method and ignores incoming provenance and correction flags. The document view distinguishes buyer-entered mileage. A buyer entry remains a human assertion.

For live PostgreSQL workspaces, a stored non-null reading that predates provenance is masked on the read path. That includes older facts with the broad `corrected` flag, which could previously have meant that a different field was edited. The raw row remains intact. Buyers can use the original page to reconfirm the value through the correction workflow or have the document reprocessed. Any bulk backfill should be a separately approved operation against original documents. Evidence fingerprints cause affected Buyer Report snapshots to become stale when their facts change in the read model.

Existing saved answers are historical free text. They remain accessible under normal ownership rules and may contain pre-validation readings. Ask a new question for a current answer. A separate historical remediation would identify affected answers by case and risk, label or archive them with explicit approval, and regenerate from reviewed evidence where appropriate.

## Verification

Ran on Node **24.24.0** in an isolated credential-free checkout. The new regression failed before the fix with `58000 !== null` and passed after the fix.

| Check | Result |
| --- | --- |
| `npm run lint`, `npm run typecheck` | Passed |
| `npm test` | **98 passed, 0 failed, 0 skipped**, including the Ford pilot regression tests |
| `npm run evaluate` | **3/3** seeded demo cases |
| `npm run evaluate:rag -- --demo` | **4/4** demo cases |
| `npm run evaluate:scans -- --demo` | **4/4** demo cases |
| `npm run build` | Passed with the existing bundle size warning |
| Packaged portfolio HTTP smoke | Passed with `scripts/prepare-portfolio.ts`, local packaged startup, and `npm run evaluate:portfolio` |

## Known limitations

The parser intentionally favors review for uncommon labels, table layouts, non-ISO multi-event dates and competing readings. It does not verify image pixels or establish vehicle identity or date accuracy. AI answer checks cover recognized quantity and mileage-assertion patterns, with no general natural-language entailment guarantee. The unrelated service-item interval attribution issue remains open. Live Gemini, managed PostgreSQL, external OCR and visible PDF canvas rendering were outside the verification scope.

## Phase 2.1 review and hardening

The Phase 3 review exposed two gaps in the original 98-test baseline. The suffix check stopped short of a parenthesized alternative, and the label matcher accepted the word *odometer* inside *trip odometer*. Three new tests using synthetic PDFs and a mocked text extractor failed before the fix. Both ambiguous and trip readings returned 58,000 km, and the ambiguous older invoice produced a false decrease against a newer 50,000 km invoice.

The shared parser now classifies qualifiers attached to each field before reconciling its values. Trip, journey, service-distance, range, warranty and allowance fields are separate from total mileage. The parser checks local uncertainty and competing values, including parenthetical alternatives, corrections on the next line, question marks and range separators. It rejects conflicting values on the claimed event even when the citation includes only the first value. A single dated record with a known event date also cannot be assigned to a different date. Rates and unsupported numeric forms require review. This applies to original text, vision transcriptions and external OCR through their existing extraction boundary.

| Evidence | After hardening |
| --- | --- |
| `Odometer: 58,000 km (or 42,000 km)` | Unknown and flagged for review. No decrease against a newer 50,000 km record. |
| `Trip odometer: 58,000 km` | Unknown and flagged as non-total. No decrease against a newer 50,000 km record. |
| `Odometer: 58,000 km; Trip A: 120 km` | Total remains 58,000 km. A supported newer reading of 50,000 km still produces a decrease with both citations. |
| `Odometer: 58,000 km; Replace oil every 10,000 km` | Total remains 58,000 km. The service interval belongs to its own field. |
| `Odometer: 100 miles (161 km)` | Equivalent under the existing whole-kilometer conversion rule. |
| Dated service rows with 58,000 km and 50,000 km | Both can be extracted when each citation and date identify its own event. |

An independent pass probed formats beyond the initial regressions. It found and prompted fixes for an alternative embedded in a note such as `(buyer reports 42,000 km)`, an unsupported rate attached to a header-supplied unit such as `Odometer (km): 58,000mph`, and an incompatible qualifier separated by punctuation such as `Trip / confirmed odometer`. The follow-up regression cases also cover prospective service dates, nearby invoice digits, valid adjacent warranty fields and explicit mile conversion.

Original quotes and page numbers remain available. Rejected readings carry a review reason and never substitute the next candidate. Buyer correction and legacy live read safeguards remain in place. The same nullable field reaches the timeline, comparison, report and case evidence tool. A mocked agent that tries to restate the rejected value fails grounding, so newly saved answers through that path contain the failure state rather than the asserted reading. Historical saved free text is subject to the limitations above.

The parser is conservative about unfamiliar service-event headers, dense table layouts and unidentified qualifiers. Pattern tests are finite, and transcript consistency still cannot establish visual accuracy. Historical documents and saved answers were not reprocessed as part of hardening.

Phase 2.1 verification used Node **24.24.0** in an isolated synthetic checkout. All **109 tests passed, with 0 failures and 0 skips**. Lint, type checking and production build passed. The seeded demo passed **3/3**, demo RAG **4/4**, and demo scans **4/4**. The packaged portfolio HTTP smoke passed, including direct links, source page metadata, read-only boundaries and separate visitors. The existing bundle size warning remains. No paid provider, production database, or visual browser check was used.

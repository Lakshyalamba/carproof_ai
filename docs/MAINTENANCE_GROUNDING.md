# Maintenance evidence grounding

## Reproduction and scope

On the verified mileage baseline `073ac9e`, the first test in `server/maintenance-grounding.test.ts` failed with “Missing expected exception.” The only cited passage was the synthetic Swift Petrol routine inspection. The assertion expected the server to reject “Replace the timing belt every 10,000 km.”

The previous validator separated odometer readings from maintenance quantities but pooled all maintenance numbers by value and unit. A citation could pass identity, vehicle and substring checks while its number belonged to a different service instruction. The new boundary checks the entire relationship. Tests use synthetic schedules solely as adversarial examples.

| Input with the Petrol routine passage | Before | Now |
| --- | --- | --- |
| Replace the timing belt every 10,000 km | Accepted in the failing reproduction | Rejected |
| Inspect timing belt every 10,000 km or 12 months | Both quantities were available to the old numeric check | Rejected for component mismatch |
| Replace engine oil every 10,000 km or 12 months | Both quantities were available | Rejected for action mismatch |
| Check engine oil every 10,000 km or 12 months | Supported | Accepted with original inspection wording and earliest trigger |
| Odometer shows 10,000 km without a supporting document | Rejected | Still rejected |

## Data flow and trust boundary

1. `scripts/ingest.ts` prepares the synthetic evaluation passages and the separate reviewed Ford pilot. PostgreSQL retains the reference payload. The existing scoped vector query filters dataset, embedding configuration, make, model, year and variant before ranking. Demo retrieval reads local fixtures. No ingestion or schema change is needed for this release.
2. `server/retrieval.ts` checks scope and dataset provenance after retrieval. Missing variants still use the existing clarification path. An out-of-scope live payload fails retrieval. The agent retains the exact reference objects returned within its bounded tool loop.
3. `server/reference-citations.ts` resolves each model citation against captured passages, rejects conflicting identities and fabricated excerpts, then invokes `server/maintenance-grounding.ts`. Only residual vehicle-reading claims reach the Phase 2 document-number check. When documents are supplied it requires a matching cited fact with a non-null normalized reading. Document numbers cannot establish a service interval.
4. `server/maintenance-rules.ts` parses complete instructions into component, action, cadence, operating condition, interval spans and trigger. Each proposed rule needs one complete cited row. The validator checks for conflicting schedules across applicable retrieved rows, including uncited rows. A partial citation must contain an entire supported instruction. An extra unsupported claim suppresses the answer. This check is local and deterministic.
5. `server/agent.ts` requests exact quotes for maintenance and renders the validated source wording with an explicit synthetic or historical label. It derives recognized documented items from cited facts and prices from the synthetic parts tool. If a recognized requested component is missing, the answer reports insufficient evidence. A failed instruction yields a safe grounding failure with a reason code and passage IDs in the trace. The trace retains the retrieval context. Rejected generated prose is omitted.
6. `server/buyer-report.ts` revalidates the answer with current documents before capturing a maintenance snapshot. Only the labeled maintenance excerpts feed the report follow-up. The report checks validation version, evidence version and applicability before displaying the item or resolving its reference link. Case JSON excludes the raw maintenance snapshot. The existing UI uses the original passage IDs, excerpts and request or report links.

## Rules and provenance

- Use exact normalized component names and a finite alias map. Examples include motor oil and engine oil, cam belt and timing belt, tyres and tires. Timing chains, drive belts, oil filters, engine and cabin air filters, brake pads and brake fluid remain distinct. The query relevance check can withhold a result but cannot authorize one.
- Check and inspect share a rule. Change and replace share a rule for supported service items. Clean, adjust, rotate, lubricate and the Ford full-turn instruction remain distinct. A list with one shared action and schedule expands into separate component rules.
- A range keeps both bounds. Explicit years normalize to months. Miles convert using 1.609344 km per mile with at most 0.0005 km difference. A single unit at the end of a range applies to both bounds. Missing units and two competing distances or times are rejected. Display uses the original units.
- Combined intervals require both the time and distance. A shorter “or” paraphrase may match “whichever comes first” because the server displays the source qualifier. An explicit earliest trigger needs source support. Recurrence, initial service, one-off, exact and approximate milestones remain separate. Normal and severe rows cannot substitute for each other. An isolated heading that could change interpretation requires review.
- Both case and passage need a matching nonempty make, model and variant plus an applicable year. Additional engine, fuel type, transmission and market restrictions require corresponding matching case fields. These fields are optional in the data model. The existing case form does not collect them separately. Missing restrictions cannot be inferred from other fields.
- The synthetic Swift entries are compared with the local catalog. Its 60,000 km workshop history review is quotation-only. The historical Ford pilot checks the exact reviewed payload, including service item, page, edition, market and source URL. “These cups” is resolved using its reviewed bearing context. The approximate differential oil milestone is quotation-only. The pilot can display US historical evidence when market is absent, with explicit market uncertainty. A conflicting market fails. No other manufacturer source is authorized. The public package needs only its synthetic catalog.

## Historical records

Successful answers and report snapshots carry a server validation version. `server/store.ts` masks recognizable unversioned maintenance answers and answers with now-inapplicable references at read time. The user can ask again. A report with an older snapshot requests refreshed guidance. No stored answer, private note, historical mileage or document was rewritten. The original owner and deletion checks remain in force.

Historic free text without recognizable terminology, references or tool markers can evade classification. Old mileage prose can still contain pre-validation readings. A future review should inventory affected records under owner access and obtain approval before archival or regeneration. See [mileage validation](MILEAGE_VALIDATION.md) for the distinct legacy fact and manual-correction safeguards.

## Verification

Node 24.24.0 in an isolated copy without local environment files, with `DEMO_MODE=true` and `PUBLIC_DEMO=false`. The temporary copy kept generated stores, fixtures and release files out of the working tree.

| Command | Result |
| --- | --- |
| `npm run lint`, `npm run typecheck` | Passed |
| `npm test` | 159 passed, 0 failed, 0 skipped. All 109 baseline tests unchanged, 50 added |
| `npm run seed` then `npm run evaluate` | 3/3 |
| `npm run evaluate:rag -- --demo` | 4/4 HTTP scenarios and 13/13 offline adversarial judgments |
| `npm run evaluate:scans -- --demo` | 4/4 fixture scenarios |
| `npm run build` | Passed with the existing Vite chunk-size warning |
| `node --import tsx scripts/prepare-portfolio.ts` and `npm run evaluate:portfolio` against the packaged public demo on loopback port 3005 | All six HTTP check groups passed |

The HTTP scenarios exercise Petrol, Diesel, missing variant and no match. The separate validator evaluation in `scripts/evaluate-maintenance.ts` accepted four supported answers and rejected nine unsupported ones, with zero false acceptances and zero false rejections. Either suite failing makes the command fail. These finite samples do not measure general model accuracy.

After the initial regressions, 15 fresh validator probes exposed four false acceptances and two false rejections. Uncited advice, a severe-only heading, contradictory metadata and conflation of one-off with initial service were accepted. A complete first sentence and space-grouped thousands were rejected. All 15 behaved as expected after hardening. A separate demo probe originally answered a timing-belt question with unrelated oil guidance and now returns insufficient evidence. Regression coverage includes these cases, mocked generation, historical projections, scope, source identity, unsupported extra prose and report capture.

## Limits

The parser supports explicit English instruction rows and the reviewed catalog. It can decline unfamiliar phrasing, implicit table headers, abbreviations, complex conditions, irrelevant extra passages or conflicting rows. It cannot prove arbitrary free-text entailment or rule out advice using unknown aliases outside maintenance answers. Newly added catalogs need source review and corresponding tests. Matching an interval does not establish work completed or presently due.

No paid generation, live vector search, live Ford evaluation, production changes or historical data inspection took place. Scan fixtures do not measure visual transcription accuracy. The packaged HTTP smoke checks files and page metadata. Browser PDF rendering and print layout were outside this verification.

# Evidence-grounded vehicle intelligence

CarProof AI is not a substitute for an independent vehicle inspection. The investigation describes available documents and relevant follow-up. It cannot certify a vehicle, verify a sale recommendation or determine fraud, accident history, mechanical safety or ownership.

## Baseline and scope

The existing extraction pipeline validates calendar dates, identifiers, and odometer fields taken from text or scan transcriptions. Mileage normalizes miles to kilometres and rejects trip readings, ambiguous candidates and unsupported values. Buyer corrections are separately recorded. The existing findings rules already flag linked decreases, identity review, uncertain fields and missing dated service history. Maintenance answers already use scoped reference retrieval and action, component, applicability and citation checks. Buyer Report already stores scoped progress and private notes.

The main evidence gaps are structural. A document fact has a date, normalized mileage, identifier, free-text list of mentioned items, excerpt and page. It has no verified invoice ID, event timestamp, service-action/completion field, insurance or ownership feed, or persisted verified byte hash. Synthetic reference schedules are not manufacturer guidance. Phase 9 uses only calculations supported by this model and preserves Phase 8 navigation and evidence controls.

## Architecture and rules

- `server/vehicle-evidence.ts` is a deterministic projection of readable, case-scoped document facts into recorded identity groups, dated odometer observations, excluded observations, service mentions and document concerns. Existing canonical mileage validation is reused at the evidence boundary. Legacy synthetic fixtures are recognized only on the demo path and still require a supported labeled reading.
- `server/vehicle-intelligence.ts` combines the projection with existing findings and Buyer Report logic. It supplies coverage, maintenance assessment and prioritized actions. It does not project private notes, progress fingerprints, file locations or account data.
- The owned `GET /api/cases/:id` response has an additive `intelligence` object. No extra API call, database query, schema migration, stored analysis state or provider turn is required. The client consumes the shared type and uses its existing report and PDF paths. Activity follows the currently loaded evidence, including corrections and deletions.
- Existing report item IDs remain valid. The same-day conflict and missing-date concerns add report entries through the existing checklist. New overview actions carry report item IDs and source links. Exact equivalent seller actions collapse in the overview, keeping every underlying item ID and distinct citation. A grouped action is addressed only when every represented item is addressed.
- The existing agent evidence tool receives a bounded typed projection of deterministic review concerns with page provenance. No numeric rate, note or checklist progress is sent through this addition. Existing tool limits, case scoping, prompt trust boundary and citation validation remain in force.

### Mileage

A point requires a matching explicit total odometer field, supported provenance, a valid calendar date, one recorded identifier and no unresolved review flags. Buyer-entered and corrected records remain visible separately and never enter this progression. Unknown or rejected readings are excluded, and absent dates are never imputed. Multiple identical identity/date/km observations form one point with all citations. Separate identifiers always have separate plots. A point plot communicates individual recorded observations and does not draw interpolated lines.

Chronology is sorted by UTC calendar date. For adjacent unambiguous dates within an identity, recorded change is ending km minus starting km, elapsed days are the UTC date difference divided by 86,400,000, and accumulation is change divided by elapsed days. A decrease is reported as a negative change without an accumulation rate. Conflicting same-day readings have no resolved order, suppress arithmetic across the conflict, and get a seller follow-up. Unit conversion uses the existing 1.609344 km per mile rule, with the existing whole-kilometre rounding. No extrapolation is performed.

In the public sample, 38,000 km to 58,000 km spans 365 days, about 54.8 km/day observed. The later listing is 16,000 km lower over 524 days. This calls for reconciliation with the seller. The evidence does not establish tampering.

### Document consistency and service history

Different recorded identifiers prompt comparison with the originals. They can be different identifier types and are kept separate. A documented same-day conflict is a conflict between readings, without assuming the same invoice or event. Shared values on different dates and legitimate recurring services remain separate observations. Exact-byte duplicates, event-date conflicts for the same invoice, authenticity and forensic conclusions are deferred. There is no reliable source field or digest to support them today.

Service items appear as dated mentions or unknown, with citations. Even literal phrases such as “recommended” and generic “work performed” are insufficient to establish that a particular maintenance action completed. Gaps describe available records. They do not indicate neglect.

### Maintenance

Fresh references are taken from the already grounded Buyer Report snapshot. A variant or evidence change invalidates that snapshot. Synthetic applicability remains marked, and sources use the existing report reference URL. This phase returns **Not assessable** for due or completion status because the app lacks a verified last-completed action and baseline, along with a trustworthy current odometer status. It never uses an odometer reading as an interval, loosely matches components, turns an initial instruction into a recurring interval, or assumes severe conditions apply. Time/distance due arithmetic, completed/recommended/inspected event status, and buyer-entered cost planning are deferred until the underlying evidence can be represented explicitly.

### Completeness and priorities

Completeness is a checklist of evidence categories, without a percentage or score. Available means there is scoped evidence to review. Incomplete means related records or required details are missing. Conflicting indicates inconsistent mileage or identifiers. Not provided indicates a category with no supplied records. Outside assessment is used for accident and ownership history. A supplied inspection report indicates document coverage only.

The overview groups unresolved report actions as important discrepancy, missing information requiring follow-up, or routine investigation. The rule behind each priority is explicit in the response. Evidence-specific actions keep source links. General buyer follow-ups are labeled separately. The existing report remains the only place to change progress or private notes. Printed material continues to expose document names, original pages and seller questions, with private notes excluded.

## Evaluation and performance

Run `node --import tsx --test server/vehicle-intelligence.test.ts` for the focused evaluation. Fixtures cover increasing/decreasing history, repeated points, same-date conflicts, grouped identity, cross-case exclusion, explicit miles conversion, correction provenance, deletion, maintenance uncertainty, wrong variant and action, missing inspection and unsupported accident/safety assertions. The eight adversarial mileage examples cover trip, competing readings, invalid/missing dates, buyer input, missing identity, pending extraction and unvalidated legacy facts. All were excluded from the calculated progression. No false positives or false negatives were observed in the targeted assertions. This finite synthetic set does not measure field accuracy.

In a local Node 24.24.0 benchmark, call `investigateVehicle` on an increasing sequence of synthetic documents with one fact per day, after 30 warmups. Over 200 iterations, three documents took 0.032 ms median and 0.053 ms at p95. Two hundred took 0.790 ms median and 0.928 ms at p95. These are local timing samples. Grouping is map-based with chronological sorting. The pre-existing pairwise decrease rule remains and may dominate on large conflicting histories.

| Asset | Phase 8 gzip | Phase 9 gzip |
| --- | ---: | ---: |
| Initial JavaScript | 85.26 kB | 86.86 kB |
| CSS | 11.89 kB | 12.17 kB |
| Deferred PDF viewer | 134.27 kB | 134.27 kB |

Local browser network checks saw one case detail request and no PDF viewer chunk or worker until evidence opened at desktop and phone widths. The separate PDF worker is unchanged at 1,271.91 kB minified.

## Visual review and release limits

Representative snapshots are in ignored `work/vehicle-intelligence/`. The overview preserves the Phase 8 finding and timeline. The new panel uses disclosure for service, coverage and priorities. A mobile and desktop browser capture showed sourced chronology, readable controls and no document-level horizontal overflow. The existing authenticated Buyer Report controls, lazy viewer and read-only public fixture remain in place.

Phase 8 was reviewed and committed locally as `41d9bbe9c2f1ef4cd613693d019aaa9b2f50734b`. Phase 9 remains on `feat/advanced-vehicle-intelligence`. Live staging and production release gates remain open. Phase 10 can plan explicit, separately sourced service events and report enhancements. Buyer-entered costs and vehicle comparison need their own scope and provenance rules.

### Verification results

On Node 24.24.0, locked dependency installation, lint, typecheck, the production build, and portfolio packaging passed. Server tests passed 198/198, including the eight new intelligence tests. Staging-budget tests passed 5/5. Seeded demo 3/3, demo RAG 4/4, adversarial maintenance 13/13 and demo scans 4/4 all passed. Chromium passed 15/15, preserving the 13 baseline tests and adding the desktop and phone intelligence checks. The private test also covers correction provenance and removal of both the document and its derived observation. Buyer Report PDF source labels and private-note exclusion passed.

Both Dockerfiles built and passed readiness and public/private isolation checks. Disposable PostgreSQL migration, vector extension and extraction recovery/deletion probes passed. Security and credential checks found no leaks. No hosted or live staging verification was initiated.

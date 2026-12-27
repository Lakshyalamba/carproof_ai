# CarProof AI development summary

| Phase | Local commit | Capabilities and evidence |
| --- | --- | --- |
| 1. Baseline audit | `8643f6c` | Architecture and risk inventory with reproducible verification. [Audit](CODEX_AUDIT.md) |
| 2. Mileage grounding | `073ac9e` | Validates total odometer excerpts, dates, mileage units, provenance and deterministic discrepancies. [Mileage validation](MILEAGE_VALIDATION.md) |
| 3. Maintenance grounding | `f221c80` | Checks component, action, interval, conditions and source attribution. [Grounding](MAINTENANCE_GROUNDING.md) |
| 4. PDF and startup | `2190e6a` | Bounded PDF processing, startup/readiness gates and failure tests. [PDF reliability](PDF_SECURITY_AND_RELIABILITY.md) |
| 5. Quality gates | `cf4723e` | Node 24 CI, Docker, disposable PostgreSQL and Chromium. All four jobs passed on the [hosted review-branch push](https://github.com/Lakshyalamba/carproof_ai/actions/runs/52053533895). |
| 6. Staging preparation | `d6e19f7` | Recorded branch protection and prepared the isolated staging and request-budget checks. Live staging remains unverified. [Readiness](STAGING_AND_RELEASE_READINESS.md) |
| 7. Frontend architecture | `5662c92` | Modular views, request lifecycle and lazy-loaded PDF viewer. [Frontend architecture](FRONTEND_ARCHITECTURE.md) |
| 8. UI redesign | `41d9bbe` | Responsive evidence-led investigation and Buyer Report. [UI redesign](UI_UX_REDESIGN.md) |
| 9. Vehicle intelligence | `0bbc244dbcdb577375183bab56c63daaa6ca134d` | Identity-grouped mileage progression, evidence completeness and investigation priorities. Eight focused synthetic tests reproduced before the local checkpoint. [Vehicle intelligence](VEHICLE_INTELLIGENCE.md) |
| 10. Buyer decisions | Included in the local release candidate | Documented service, conservative maintenance thresholds, owned comparison, private planning and shareable reports. [Feature details](BUYER_DECISION_INTELLIGENCE.md) |

The planned local feature milestone does not establish deployment readiness. Hosted checks above are historical and the deployed Render builds predate this work. The next release still needs an approved isolated staging identity and budget, real managed Auth, Gemini and Neon checks in staging, storage and backup/rollback rehearsal, SMTP delivery checks, and authorized review-branch and pull-request quality results for the actual release candidate. The requirements and bounded staging procedure are in the [readiness record](STAGING_AND_RELEASE_READINESS.md).

See the [final engineering audit](FINAL_ENGINEERING_AUDIT.md) for the subsequent release candidate review.

## Phase 10 local verification

The Node 24.24.0 pipeline passed installation, lint, type checking, 206 server tests including eight new Phase 10 tests, five staging-budget tests, and 24 deterministic evaluations. The evaluation count comprises three seeded cases, four RAG cases, 13 adversarial maintenance cases and four scanned-PDF cases. The production build, 58-file portfolio package, both Docker images, disposable PostgreSQL/pgvector checks, and Chromium desktop and phone tests passed. Dependency audit reported zero vulnerabilities, and redacted credential and workflow checks passed.

The checked adversarial service fixtures produced no unexpected completion classifications or unsupported deadlines. This statement applies only to those fixtures. Chromium opened both original PDF evidence pages. The three-page A4 reports were generated using headless Chromium, had source labels and seller questions, and the private print flow excluded saved notes even when the buyer opted into the cost summary. Native OS printing remains a separate check.

# Frontend architecture

## Baseline and migration plan

The Vite entry imports the shared stylesheet, verified-session boundary and a 1,724-line workspace component. That component owns URL selection, case list and details, the job polling scheduler, all mutations and dialog state, and renders all workspace tabs. Authentication, reset, Buyer Report, record comparison, PDF rendering and UI primitives already have their own modules. The 3,523-line stylesheet relies on global selectors and print/media rule order.

The Node 24.24.0 baseline is reproducible with `npm ci` and `npm run build`. Vite reported an initial JavaScript chunk of 720.09 kB (217.93 kB gzip), CSS of 45.69 kB (9.94 kB gzip), and a separate 1,271.91 kB PDF worker.

Migration order:

1. Separate bootstrap, public entry, overview and evidence markup. Preserve the shared session boundary and URL behavior.
2. Extract document and maintenance screens with typed inputs, and move case synchronization into a dedicated hook. Keep mutations and invalidation in the workspace coordinator.
3. Defer PDF.js to opening an evidence dialog and examine the emitted chunks. Keep Buyer Report print behavior and the existing stylesheet cascade.
4. Verify the synthetic browser flows and lifecycle regressions, then compare the packaged builds.

## Module structure and state

| Module | Responsibility |
| --- | --- |
| `main.tsx` | 17-line React bootstrap. Mounts the verified session boundary and passes its session to the workspace |
| `AuthBoundary.tsx`, `PasswordRecovery.tsx` | Session handling, sign-in, sign-out and recovery |
| `Workspace.tsx` | URL view/case selection, shell, action coordination, selection-scoped feedback and editor dialog state |
| `PublicEntry.tsx`, `CaseList.tsx` | Public landing and case dashboard presentation |
| `CaseOverview.tsx`, `RecordComparison.tsx` | Timeline, document coverage, backend findings and source navigation |
| `CaseDocuments.tsx`, `MaintenanceView.tsx` | Typed document and maintenance views. Actions call back into the workspace, retaining selection and refresh behavior across tab changes |
| `EvidenceDialog.tsx`, `PdfPagePreview.tsx` | Evidence metadata, source selection, lazy PDF rendering and the original-file fallback |
| `BuyerReport.tsx` | Independent report data and private note editing with existing print exclusions |
| `useCaseData.ts`, `polling.ts` | Case summaries, active detail, saved-answer summaries and serial refresh scheduling |
| `workspace-api.ts`, `request.ts`, `ui.tsx` | Typed response contracts, same-origin transport, and accessible visual primitives |

Session authority stays in AuthBoundary. The workspace owns the selected case, visible tab, draft question and evidence or editing dialogs. The hook owns case responses and scopes detail to the active case ID. Case summaries include document status across cases while detail includes facts for the selected case. Answer and reference previews clear when the case or evidence version changes. Maintenance-source requests are aborted when replaced or when their case changes, and epoch checks fence late results. The existing request transport still handles session changes, server-safe errors and quota retry messages. JSON response types and raw PDF requests share that transport. Backend policy remains the authority for public read-only mode, private ownership and evidence grounding.

## Polling and lifecycle

One scheduler owns workspace polling per selected case. A full read refreshes summaries, the selected case and saved-answer summaries. While relevant jobs are processing, timer ticks use the extraction-status endpoint. A job state change or disappearance triggers case-detail refresh. The scheduler serializes requests and coalesces full refreshes. Hidden tabs abort active work and clear the timer. Case change, deletion invalidation and unmount prevent a stale response from replacing active detail. Stopping a scheduler also releases queued and active refresh callers, even if its transport ignores cancellation. The report retains its separate revision-scoped data loader.

## Bundle and accessibility

Measurements from Vite output using the locked dependencies and Node 24.24.0, with no hosted requests.

| Asset | Before | After |
| --- | ---: | ---: |
| Initial JS | 720.09 kB / 217.93 kB gzip | 278.49 kB / 85.13 kB gzip |
| Deferred PDF viewer JS | Included in initial JS | 445.50 kB / 134.26 kB gzip |
| CSS | 45.69 kB / 9.94 kB gzip | 45.69 kB / 9.94 kB gzip |
| PDF worker | 1,271.91 kB | 1,271.91 kB |

Initial JavaScript gzip size fell about 61%. The two JavaScript chunks together are slightly larger than the old single chunk. The bundle comparison measures transfer size, independent of real-user timing. The PDF viewer loads on the first evidence opening. Its import has a status message and a scoped failure fallback with the original-file link. Public entry, dashboard and Buyer Report can load without the PDF viewer chunk. The existing worker still loads for PDF rendering. Keeping Buyer Report eager preserves its print behavior.

The existing form labels, navigation labels, dialog focus handling, dismissal, evidence source controls and print rules are reused. The stylesheet and its media/print ordering are unchanged. The public synthetic demo and the private workspace use the same frontend build with separate runtime policies. No auth, upload, storage, evaluation fixture or retrieval contract changed.

## Remaining technical debt

The coordinator still contains the workspace shell and editor dialogs. If further extraction is useful, move those dialogs and their mutations together so lifecycle ownership remains clear. Phase 8 can build on the feature modules by auditing the stylesheet in groups with screenshot coverage before changing selectors or cascade order. Browser coverage is Chromium desktop and phone. Native print dialogs and actual managed provider behavior remain separate verification tasks. The live staging blockers in [staging readiness](STAGING_AND_RELEASE_READINESS.md) remain open.

## Local verification

- Node 24.24.0: locked install, lint, type check, build, portfolio packaging and security checks passed. The dependency install reported zero advisories and retained existing peer-dependency and install-script warnings. Gitleaks and actionlint passed.
- Server tests: 190/190, including the added test that stops an in-flight refresh even when the transport ignores its signal. Staging budget: 5/5.
- Deterministic evaluations: seeded 3/3, demo RAG 4/4, adversarial 13/13 with zero false accepts/rejects, scanned fixtures 4/4.
- Chromium: 10/10, including the added case-switch test that waits for the old detail request to abort. Existing desktop and phone evidence rendering, retries, read-only controls, private upload/correction/deletion, and PDF print checks passed. A separate browser network assertion confirmed the PDF chunk and worker were absent on initial case load and both requested on opening the source.
- Both production Dockerfiles built. Packaged public HTTP smoke and missing-fixtures startup rejection passed. Disposable pgvector migration, queue recovery and ownership probes passed. Workspace readiness returned 200 and private routes returned 401 without a session.

Phase 6 was committed locally as `d6e19f76a6d8c82a2040347d6678835b81a6eef9`. Phase 7 changes remain uncommitted on `refactor/frontend-architecture`. No hosted checks or deployment were initiated for this branch.

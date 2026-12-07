# Frontend inventory and redesign verification

Baseline inspected before implementation: public production demo on port 3005, frontend source and all render branches. Screenshots are in the chat workspace `redesign-screenshots/` (desktop overview, evidence viewer, report; mobile overview and report).

| Surface | Meaningful states / controls to preserve | Redesign coverage |
| --- | --- | --- |
| Public entry | Synthetic/read-only disclosure, open sample, deep link and refresh | Implemented; entry and direct-link refresh inspected in production. |
| Session | Checking, sign-in, create account, invalid credentials, expired session, failed sign-out retry, email verification code | Sign-in, sign-up, loading and sign-out inspected. Real sessions used. Expired-session and upstream-error branches audited; no email codes sent to reserved test addresses. |
| Cases | Existing list, selected case, no cases, loading/error, create case | Private A list and empty B workspace inspected. Case cards show variant and source counts. |
| Case creation | Name/make/model/year/variant, validation, submitting/error | Native dialog; synthetic case created using a real session; submitting and HTML validation preserved. |
| Overview | Mileage discrepancy, identity uncertainty, review fields, consistent/insufficient history | Mileage comparison, missing-evidence, review states and consistent-history wording inspected. |
| Documents | Listing/service/inspection, empty, upload, processing, ready, review, failed/retry, corrections | Live synthetic upload/extraction plus isolated processing/review/failed states inspected; correction form opened; retry submitted on disposable fixture. |
| Evidence | Original page, source selector/excerpt, loading, rendering failure/retry, zoom, rapid selection, close/original link | Both source pages visibly rendered; 150%/200% zoom, rapid switching, Escape and focus return checked; unavailable PDF retained excerpt and retry. |
| Maintenance | Starter questions, busy, answered, saved Q&A, ambiguous variant, no reference, provider unavailable/retry, fixture label | Fixture answer/reference and saved/live HTTP Q&A passed; isolated variant, no-reference and simulated temporary-failure/recovery inspected. |
| Reference dialog | Title, metadata, supporting excerpt, full passage, synthetic label | Native dialog inspected; metadata and excerpt retained, full passage available in disclosure. |
| Buyer Report | Category groups, seller question, addressed/note/save/errors, changed-evidence review, source links | Reordered around seller actions. Real addressed item and private note persisted through reload at phone width; regeneration/ownership backend tests passed. |
| Print | Screen preview, source names/pages, private-note exclusion, pagination (native print separately) | Desktop/mobile printable previews and note exclusion checked. Native print invocation unavailable; no printed PDF produced or inspected. |
| Shared | Keyboard, focus return, contrast, touch targets, desktop/tablet/phone overflow | 390 px phone, 820 px tablet and desktop layouts inspected. Native dialogs trap focus/restore trigger, visible blue focus ring, no phone horizontal overflow observed. |

No changes to extraction, retrieval, auth verification or persistence are planned. Public demo remains an immutable synthetic dataset; publishing stays separate.

## Result

- Production preview: `http://127.0.0.1:3005/demo?case=mileage`; public entry at `/`. Publishing was not attempted.
- Lint, type checks, 46 tests, three demo evaluations, four demo RAG scenarios, four demo scan scenarios, and the production build passed.
- `evaluate:auth` passed against real Managed Auth sessions and Neon/Gemini, separately from fixture-based UI checks.
- Real browser flow: synthetic case `Synthetic redesign inspection`, upload `newer-listing.pdf`, extracted 42,000 km, original-page preview, addressed follow-up and private note persisted after reload. Account B had no A cases. Sign-out removed private UI.
- `scripts/preview-ui.ts` is a loopback-only harness with an isolated temporary synthetic store. Its simulated 503/readability/reference checks do not claim live provider verification and are excluded from the deployment archive. Run with `npm exec tsx scripts/preview-ui.ts` after building.
- Extraction, RAG, auth verification, API contracts and persistence implementation were unchanged. Only frontend and the local UI harness were changed for this redesign.
- The original baseline and redesigned screenshots are in the chat workspace `redesign-screenshots/`. Baseline screenshots cover the core desktop/mobile demo surfaces; other pre-change states were inventoried from their existing render branches.

## Screenshot index

| Area | Baseline | Redesigned |
| --- | --- | --- |
| Desktop overview | before-overview-desktop.jpg | after-overview-desktop.jpg |
| Evidence viewer | before-evidence-desktop.jpg | after-evidence-desktop.jpg, after-listing-desktop.jpg |
| Buyer Report | before-report-desktop.jpg | after-report-desktop.jpg, after-print-desktop.jpg |
| Phone overview | before-overview-mobile.jpg | after-overview-mobile.jpg |
| Phone report | before-report-mobile.jpg | after-report-mobile.jpg |
| Phone PDF | — | after-evidence-mobile.jpg, after-evidence-mobile-zoom.jpg |
| Other surfaces | — | after-entry-desktop.jpg, after-signin-desktop.jpg, after-signup-desktop.jpg, after-empty-workspace.jpg, after-create-case.jpg, after-upload-live.jpg, after-correction.jpg, after-document-states.jpg, after-provider-error.jpg, after-variant-clarification.jpg, after-insufficient-reference.jpg, after-pdf-error.jpg |

Final release checks: `evaluate:portfolio` passed after rebuilding; known private case, original PDF, saved answer and report IDs returned public 404 and unauthenticated live 401. The final phone viewport was confirmed as 390 px (375 px content area) with no horizontal overflow. Public browser error log was empty. Release archive SHA-256: `af184ce5d0301b3bc02705f9eb1f573df809ff706cacfffe547c616dbf7ccfd6`. `.env` remains in demo mode. No publishing performed.

### Captured images

- [after-case-list.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-case-list.jpg>)
- [after-checklist-mobile-live.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-checklist-mobile-live.jpg>)
- [after-consistent-history.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-consistent-history.jpg>)
- [after-correction.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-correction.jpg>)
- [after-create-case.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-create-case.jpg>)
- [after-document-states.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-document-states.jpg>)
- [after-documents-tablet.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-documents-tablet.jpg>)
- [after-empty-workspace.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-empty-workspace.jpg>)
- [after-entry-desktop.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-entry-desktop.jpg>)
- [after-evidence-desktop.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-evidence-desktop.jpg>)
- [after-evidence-live.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-evidence-live.jpg>)
- [after-evidence-mobile-zoom.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-evidence-mobile-zoom.jpg>)
- [after-evidence-mobile.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-evidence-mobile.jpg>)
- [after-insufficient-reference.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-insufficient-reference.jpg>)
- [after-listing-desktop.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-listing-desktop.jpg>)
- [after-maintenance-tablet.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-maintenance-tablet.jpg>)
- [after-overview-desktop.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-overview-desktop.jpg>)
- [after-overview-mobile.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-overview-mobile.jpg>)
- [after-overview-tablet.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-overview-tablet.jpg>)
- [after-pdf-error.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-pdf-error.jpg>)
- [after-print-desktop.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-print-desktop.jpg>)
- [after-print-mobile.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-print-mobile.jpg>)
- [after-private-print-mobile.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-private-print-mobile.jpg>)
- [after-provider-error.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-provider-error.jpg>)
- [after-reference-tablet.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-reference-tablet.jpg>)
- [after-report-desktop.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-report-desktop.jpg>)
- [after-report-mobile.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-report-mobile.jpg>)
- [after-session-loading.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-session-loading.jpg>)
- [after-signin-desktop.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-signin-desktop.jpg>)
- [after-signup-desktop.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-signup-desktop.jpg>)
- [after-upload-live.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-upload-live.jpg>)
- [after-variant-clarification.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/after-variant-clarification.jpg>)
- [before-evidence-desktop.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/before-evidence-desktop.jpg>)
- [before-overview-desktop.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/before-overview-desktop.jpg>)
- [before-overview-mobile.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/before-overview-mobile.jpg>)
- [before-report-desktop.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/before-report-desktop.jpg>)
- [before-report-mobile.jpg](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/redesign-screenshots/before-report-mobile.jpg>)

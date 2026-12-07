# Frontend polish pass

The current production preview, `docs/frontend-redesign.md`, previous screenshots, and the reachable UI were reviewed before editing. Four baseline screens were captured at 1280×900, 820×1180 and 390×844.

| Screen | Visible issue before editing | Change |
| --- | --- | --- |
| Entry | Decorative headline and separate nested mockup competed with the primary action | Smaller direct proposition, shared actual comparison component, strong sample action and secondary separate-workspace sign-in |
| Overview | Repeated headings/statuses, nested borders and redundant next-step panel pushed the records down | One flat comparison panel, dated tabular readings, filename/page beside each reading, explicit View source page actions and one Buyer Report entry |
| Evidence | Repeated filename/page/excerpt details consumed the sidebar; toolbar and close controls were separated | Compact selected-source/zoom toolbar, wider PDF area, selectable records alongside, expandable excerpt/original link; full-width phone page with Back and Close |
| Sign-in / cases | Gradient, repeated pills and large cards competed with form and case actions | Flat auth surface, consistent controls, case rows with vehicle/status/source count/one next action, compact account menu |
| Setup / documents | Upload controls were vertically scattered; field examples and status could be detached | Aligned desktop upload fields, nearby variant guidance, flat document/field rows, readable review/processing/retry states |
| Maintenance | Long answer block and grouped references made it harder to connect evidence to a claim | Readable prose width; supporting links directly below paragraphs containing exact supporting excerpts; expandable reference passages; action-led clarification and retry states |
| Buyer Report | Generic headings, repeated introduction and nested summary cards delayed the specific question | Seller question first in each item, evidence and source actions below it, private note beside its item, flat ruled groups |

## Verification

- Lint and TypeScript checks passed.
- 46 tests passed, including existing ownership, regenerated findings, checklist and retry coverage.
- Three demo evaluations, four demo RAG scenarios and four demo scanned/mixed-PDF scenarios passed.
- Production build and synthetic release archive refreshed. No backend API, auth verification, Gemini/Neon provider or persistence implementation changes.
- Public sample walked from entry to comparison, both source pages and seller question in a fresh signed-out localhost-origin tab. Direct case/report refresh worked.
- Visible source contents checked: 58,000 km on scanned invoice page 2; 42,000 km on listing page 1. Zoom, rapid page switching, selected-source state, Back/Close, Escape and source-action focus return checked.
- Explicit dialog Tab/Shift-Tab boundary handling added after a backward-tabbing check exposed focus leaving the dialog; retested inside-dialog focus and Escape restoration.
- Phone and tablet checks included document-level horizontal overflow and touch controls. All four phone view tabs fit without clipping.
- Separate real Managed Auth sign-in opened the existing synthetic workspace. Case rows, document controls, previously persisted checklist/note and sign-out were checked. No new live extraction or RAG evaluation is claimed for this visual pass.
- The isolated `scripts/preview-ui.ts` harness verified fixture answer/reference links, variant clarification, a simulated 503 with retry recovery, and unavailable-PDF excerpt/original-file/retry controls. These are fixture UI checks, not live provider runs.
- Printable report preview checked on desktop/tablet/phone. Private notes were hidden and the keep-item-together rule was `break-inside: avoid`. This preview is continuous; actual native saved-PDF pagination was not verified. Native printing was unavailable in the earlier browser verification and was not treated as passed here.

## Sign-in separation

On loopback portfolio previews, the secondary Sign in action links to the separate local workspace at port 3004. A public build may set `VITE_PRIVATE_WORKSPACE_URL` to its separate HTTPS workspace origin; this is public configuration, never a credential. Without such a destination on a public host, Sign in explains the separation instead of presenting a nonfunctional password form. Portfolio auth and write API routes remain blocked.

## Local preview and release

```sh
npm run build:portfolio
PORT=3005 npm run preview:portfolio
# Separate terminal:
npm run evaluate:portfolio
```

Entry: `http://127.0.0.1:3005/`. Direct sample: `http://127.0.0.1:3005/demo?case=mileage`.

Screenshots are in the chat workspace `polish-screenshots/`. Each core screen has before/after desktop, tablet and phone captures. Only synthetic vehicle data is shown. No publishing was performed.

Final release: `evaluate:portfolio` passed. Known private case, PDF, saved-answer and report IDs returned demo 404 and unauthenticated live 401. No browser console errors or document-level horizontal overflow were observed at any tested width. Release SHA-256: `7db8ea3bfc09f2fc380abef20ee72e62282cefddb71a79a7340dc599ec2c98f8`. Local `.env` remains in demo mode.

## Screenshot pairs

| Screen / width | Before | After |
| --- | --- | --- |
| entry / desktop | [Before](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/polish-screenshots/before-entry-desktop.jpg>) | [After](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/polish-screenshots/after-entry-desktop.jpg>) |
| overview / desktop | [Before](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/polish-screenshots/before-overview-desktop.jpg>) | [After](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/polish-screenshots/after-overview-desktop.jpg>) |
| evidence / desktop | [Before](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/polish-screenshots/before-evidence-desktop.jpg>) | [After](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/polish-screenshots/after-evidence-desktop.jpg>) |
| report / desktop | [Before](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/polish-screenshots/before-report-desktop.jpg>) | [After](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/polish-screenshots/after-report-desktop.jpg>) |
| entry / tablet | [Before](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/polish-screenshots/before-entry-tablet.jpg>) | [After](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/polish-screenshots/after-entry-tablet.jpg>) |
| overview / tablet | [Before](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/polish-screenshots/before-overview-tablet.jpg>) | [After](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/polish-screenshots/after-overview-tablet.jpg>) |
| evidence / tablet | [Before](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/polish-screenshots/before-evidence-tablet.jpg>) | [After](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/polish-screenshots/after-evidence-tablet.jpg>) |
| report / tablet | [Before](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/polish-screenshots/before-report-tablet.jpg>) | [After](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/polish-screenshots/after-report-tablet.jpg>) |
| entry / phone | [Before](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/polish-screenshots/before-entry-phone.jpg>) | [After](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/polish-screenshots/after-entry-phone.jpg>) |
| overview / phone | [Before](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/polish-screenshots/before-overview-phone.jpg>) | [After](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/polish-screenshots/after-overview-phone.jpg>) |
| evidence / phone | [Before](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/polish-screenshots/before-evidence-phone.jpg>) | [After](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/polish-screenshots/after-evidence-phone.jpg>) |
| report / phone | [Before](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/polish-screenshots/before-report-phone.jpg>) | [After](</Users/lakshyachoudhary/Documents/Codex/2026-12-04/files-mentioned-by-the-user-carproof/polish-screenshots/after-report-phone.jpg>) |

# Professional UI and UX redesign

Phase 7 closed locally at `5662c928127b762f3b8512cb768998ec6cb6adcb`. The focused inspection covered the workspace data hook, case-switch abort behavior, lazy viewer and report privacy. Rebuilding reproduced the 85.13 kB gzip entry and the separate PDF viewer chunk. Phase 8 takes place on `feat/professional-ui-redesign`.

## Visual audit

The baseline already had working document links, responsive layouts and a readable mileage pairing. The screenshots showed weak separation between the light navigation and application content, a relatively small context heading and tabs, form actions with similar emphasis, and a flat document list where actions and extracted facts were easy to skim past. The timeline's dates and citations were clear but visually disconnected. Buyer Report sections had little distinction beyond headings and background changes. The PDF toolbar omitted its loading and rendered-page status at narrower widths. The enlarged layout needed to preserve readable evidence in the viewer without moving horizontal scrolling to the page.

## Design system

Product tokens are in `client/src/product.css` on top of the existing component styles. Dark slate `#0f172a` text, slate `#475569` support text, a light `#f3f6fa` canvas, white surfaces and a dark slate navigation rail create a clear hierarchy. Blue `#1d4ed8` is reserved for primary and source actions. Green `#047857` indicates source-checked answers, amber `#854600` indicates review, and red `#a42628` emphasizes a discrepancy or error. Semantic colors are paired with visible text. Surfaces use a 12 px panel radius and restrained borders/shadows. Five spacing tokens cover 8 through 32 px, with four viewport sizes used for verification. The existing system font stack and reduced-motion behavior remain in use.

- **Entry and account.** Larger opening hierarchy with the real synthetic source comparison. Sign-in remains secondary on the public landing page. The private form uses clearer primary and secondary actions.
- **Workspace and case list.** Distinct desktop rail and compact phone header, a persistent vehicle context, segmented case navigation and clear review or extraction status on case rows. Case counts and statuses are derived from loaded records.
- **Overview.** The finding is prominent, the next seller action is nearby, and the chronological timeline connects dates, readings and source actions. Buyer-entered and corrected facts carry text labels. Mileage stays unknown where the backend reports it as unknown.
- **Documents and evidence.** A visible native PDF chooser, status grouped with the source, and extracted facts grouped inside each document. The split evidence layout keeps context beside the page on desktop. Phones use a focused viewer with page/zoom controls and visible status. Zoom scrolls inside the viewer.
- **Maintenance.** Suggested questions are visually distinct from the primary submit action. Answers, supporting references and insufficient-evidence states use the same hierarchy. Synthetic/reference labeling stays visible.
- **Buyer Report.** A stronger header, bounded seller questions and semantic report borders improve scanning. Screen styles are scoped to screen media so the existing print rules, source labels and private-note exclusion remain active.

No extra chart was added. The existing source-linked chronology makes identity and review limitations visible without creating the appearance of a continuous, independently verified odometer series. No decorative vehicle images were needed for this workflow.

## Screenshot locations and comparison

Before and after production-preview captures are stored locally under `work/ui-redesign/before/` and `work/ui-redesign/after/`. Directories are named `desktop` (1440×900), `laptop` (1280×800), `tablet` (768×1024), and `phone` (390×844). `overview.png`, `evidence-scan.png`, `evidence-listing.png`, `entry.png`, `documents.png`, `maintenance.png`, and `report.png` are paired captures. The same synthetic invoice and listing are used in both versions. The small layouts keep tab controls visible and move supporting content below the main view. The working directory is gitignored.

## Remaining considerations

The older global stylesheet remains in place. Future CSS consolidation should preserve print specificity and responsive behavior. Browser checks use Chromium with a synthetic private session. Real managed sign-in, native print-dialog behavior and live services remain separate from the redesign. See [staging readiness](STAGING_AND_RELEASE_READINESS.md) for the outstanding production gates.

## Verification and measurements

| Asset | Phase 7 baseline | Phase 8 |
| --- | ---: | ---: |
| Initial JavaScript | 278.49 kB / 85.13 kB gzip | 278.96 kB / 85.26 kB gzip |
| Deferred PDF viewer | 445.50 kB / 134.26 kB gzip | 445.53 kB / 134.27 kB gzip |
| PDF worker | 1,271.91 kB | 1,271.91 kB |
| CSS | 45.69 kB / 9.94 kB gzip | 54.49 kB / 11.89 kB gzip |

An instrumented Chromium session saw neither the viewer chunk nor its worker on initial case load. Both were requested after opening a source. The measured change is asset size and request timing. No browser speed claim is inferred.

Captured 64 before and 64 after screenshots, with 16 matching states at each of four widths. These include sign-in and recovery, empty and populated dashboards, private upload and scan review, supported and insufficient answers, original PDF pages, PDF loading and simulated 503, and Buyer Report. Measured no document-level horizontal overflow in the final captures. The populated-dashboard screenshot caught an inherited grid layout constraining the case heading to zero width on desktop. The final grid uses a full-width column, and a browser test now covers the visible row at all four widths. The original scan visibly shows 58,000 km on page 2 and the listing shows 42,000 km on page 1.

The sampled token contrast ratios were 17.85:1 for primary text on white, 6.99:1 for secondary text on canvas, 6.70:1 for the primary button, 5.21:1 for green confirmation, 6.78:1 for review and 6.65:1 for critical text. These measurements cover the named pairs. They are not a full accessibility conformance audit. Chromium checks covered zoom without page overflow, Escape and focus return, readable page labels, synthetic isolation, Buyer Report print pagination and note exclusion.

Node 24.24.0 passed locked dependency installation, lint, typecheck, server tests (190/190), request budget (5/5), seeded demo (3/3), demo RAG (4/4), adversarial evaluation (13/13), scanned fixtures (4/4), production build and portfolio packaging. Chromium passed 13/13. Both production images, portfolio restriction/missing-fixture checks and disposable PostgreSQL/pgvector checks passed. The security workflow checks detected no leaks. No hosted run or deployment was initiated.

Phase 8 changes remain uncommitted for visual review. For Phase 9, keep the captured evidence and privacy checks as regression references when adding the next workflow. Keep production release gated on isolated live verification.

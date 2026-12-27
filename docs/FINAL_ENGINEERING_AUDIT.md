# Final engineering audit

## Decision and scope

The audit starts from the uncommitted Phase 10 tree on `feat/buyer-decision-intelligence`, based on `0bbc244dbcdb577375183bab56c63daaa6ca134d`. It reviews the whole local application as a release candidate. The test environment used synthetic PDFs and accounts, local Chromium, a disposable PostgreSQL/pgvector database, and loopback services. Phase 6 staging and the earlier Render deployments are separate evidence. No hosted settings, production data, or provider services were used.

## Reproduced defects and fixes

| Severity | Observation and reproduction | Fix and regression |
| --- | --- | --- |
| High | An exact completion or inspection line in a pro forma invoice or draft was treated as documented service. A cropped excerpt could also hide a second registration or service date elsewhere on the page. | Require a single explicit full-page service date and vehicle identifier matching the excerpt. Reject qualified draft or proposed work. Preserve uncertain wording as a mention. Tests use a pro forma invoice, draft, proposal, conflicting date and conflicting identifier. [Service verification](../server/service-planning.ts#L27) · [Regression fixtures](../server/buyer-decision.test.ts) |
| High | Public startup accepted an unlisted text file in `dist` and a fixture case with a private-shaped report payload when its updated checksum matched the manifest. A hash verified consistency but the public service could still serve the extra file. | Restrict packaging and startup to the expected Vite output files, reject symlinks and unexpected assets, and validate a strict synthetic store with no private fields or stored notes. The genuine archive still boots and serves the lazy PDF viewer. [Asset policy](../server/portfolio-assets.ts) · [Fixture validation](../server/readiness.ts) · [Regression tests](../server/portfolio-assets.test.ts) |
| Medium | An entered correction could create a mileage-decrease finding without appearing in the export's validated mileage. A conflict between two supported readings on the same date was absent from the export. | Keep buyer corrections out of deterministic decrease findings. Derive exported mileage findings from supported observations and retain same-day conflicts with only anonymized source labels and page numbers. [Finding rules](../server/domain.ts#L76) · [Export projection](../server/buyer-decision.ts#L67) |
| Medium | Two independent discrepancies using the same document-page pair shared a checklist ID. Saving the second could fail the stale-fingerprint check or attach progress to the wrong row. | Preserve the established key when unambiguous. Disambiguate collisions using the specific finding evidence and suppress exact duplicates. Old shared progress cannot safely identify a specific finding. [Report item keys](../server/buyer-report.ts#L126) |
| Medium | An in-flight maintenance reference could complete after leaving the maintenance view and show a dialog on the new view. | Cancel pending references when leaving the view, changing case, closing the dialog, or refreshing invalidated evidence. Browser regressions cover desktop and phone. [Workspace](../client/src/Workspace.tsx#L178) · [Browser regression](../e2e/public.spec.ts#L272) |
| Low | The hosted quality job omitted the staging-budget test script. | Add the existing credential-free test command to **Quality and grounding**. Required job names and permissions remain unchanged. [Verification workflow](../.github/workflows/release-verification.yml#L31) |

## Additional review and verification

- **Authorization and comparison.** Reviewed verified-session ownership, independent request Origin validation, owned PDF reads, retry/deletion, saved answers, notes, confirmation and budget writes, comparison and JSON export. Chromium exercised two fixture sessions, foreign IDs, invalid or absent Origin, and refresh after deletion. Disposable PostgreSQL exercised a two-case set-based read, known foreign IDs, anonymous rejection, persisted amounts, a scoped export and rejection after deletion. No owner bypass reproduced in this coverage.
- **Reports and exports.** Rechecked the explicit cost opt-in, saved private-note exclusion, source labels, and the public export boundary. Export preserves supported facts and contains no private notes, costs, original file paths, or registrations. Vehicle descriptors can contain buyer-entered text and should be reviewed before sharing. Print relies on browser PDF output.
- **PDF and frontend lifecycle.** Reviewed multipart transfer admission, actual file bytes, page and scan counts, image dimensions, worker deadline and cleanup, owner checks before and after reading originals, lazy PDF.js and cancellation. Existing tests exercised malformed and encrypted files, oversized images, bad offsets, cancelled work, byte quotas, PDF canvas output and render recovery. A dedicated worker process limits app impact but is not an OS security sandbox. The original-file fallback relies on the user's native PDF reader.
- **Release packaging.** Both deployment modes remain separate. Reviewed Docker contexts, archive contents, synthetic manifest hashes, readiness, app routing and PostgreSQL recovery. Dependency and credential scans cover the checked versions and material inspected, not future advisories or operational settings.
- **AI and worker behavior.** Exercised the existing request-scoped grounding cases, scan and text fixtures, retry budgets, queue leases, stale completion fencing, and deletion cleanup. No production scale or managed-service behavior is inferred from these checks.

## Verification results

Verification used locked dependencies and Node 24.24.0. The checked-in commands are listed in the [release checklist](RELEASE_CHECKLIST.md). Results below cover this local candidate and its synthetic fixtures.

| Gate | Result |
| --- | --- |
| Dependency installation, lint and type checking | Passed. Installation reported the existing Neon Auth peer warning and package install-script policy notices. |
| Server and staging-budget tests | 211 server tests and 5 staging-budget tests passed. |
| Deterministic evaluation | 24 passed, including 3 seeded investigations, 4 RAG, 13 adversarial maintenance and 4 scanned-PDF checks. |
| Production package and browser workflows | Build and portfolio package passed. All 20 Chromium tests passed across desktop and phone, including source rendering and PDF generation. |
| Images and PostgreSQL | Both images and disposable PostgreSQL/pgvector checks passed. A separate loopback comparison probe passed with session stubs. The first container install hit a registry connection reset and the unchanged retry passed. |
| Security checks | The lockfile installed with and without lifecycle scripts. Dependency audit reported zero vulnerabilities. Redacted Gitleaks and workflow policy/actionlint checks passed. |

The synthetic tarball contains 60 regular files including the manifest. All 11 declared payload checksums matched. The locally prepared archive SHA-256 is `e2089c3ec404676c89250a9f7a246e7fc5bde188e8a757e46440230f2cb2a55a`.

## Residual release risks

No critical or high-severity defect remains open in the reproduced local cases. This conclusion applies to the local audit scope, and does not establish production readiness. Required follow-ups include protected hosted CI on the exact candidate, approved isolated staging with live Auth/Gemini/Neon and storage, SMTP delivery, and backup/rollback and recovery rehearsal. Measure resource headroom at expected private-workspace concurrency. OCR outside the existing Gemini pipeline and native OS printing remain separate coverage items. Service attestations establish agreement with the uploaded text and cannot authenticate the underlying document.

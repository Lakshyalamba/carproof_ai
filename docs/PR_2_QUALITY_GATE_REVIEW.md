# PR #2 quality gate review

## Chromium

[PR workflow 52093543374](https://github.com/Lakshyalamba/carproof_ai/actions/runs/52093543374) failed at the exact-text count in the pagination test. The downloaded desktop artifact contained the regular three-page A4 report with both source labels. It extracted the end of the first question line as `Can you` and the start of the next line as `explain`. Ubuntu 24.04 Chromium under Playwright 1.66.1 and Node 24.24.0 reproduced the original assertion failure twice. Both stress PDFs had seven pages, zero literal single-line matches, and 13 matches after whitespace normalization. The question was preserved in the PDF.

The regression now locates the article by the exact seller-question heading, confirms that there are 13 articles after cloning, and checks for 13 full questions and 13 copies of each original source label in the printed PDF. The stress report must have more pages than the normal report and printable text on every page. The private workspace browser tests independently verify that a saved private note is excluded both with and without explicitly opted-in costs.

## SonarQube Cloud issue inventory

The [PR issue query](https://sonarcloud.io/api/issues/search?componentKeys=Lakshyalamba_carproof_ai&pullRequest=2&ps=100) returned all 24 issues for the original PR tip `2513c53e5832a21ed5e235e8c36c965fda2e3899`. The original gate reported reliability D and security C, with A required for both. Line numbers and severities below are the original analysis values. The right column records the remediation and disposition. The gate and analysis scope remain in place.

| Rule | Path and original line | Severity | Finding and disposition |
| --- | --- | --- | --- |
| typescript:S9011 | `client/src/PurchasePlanner.tsx:119` | Major | Implicit submit. Declare `type="submit"`. |
| typescript:S9011 | `client/src/CaseDocuments.tsx:77` | Major | Implicit upload submit. Declare `type="submit"`. |
| typescript:S9011 | `client/src/MaintenanceView.tsx:73` | Major | Implicit question submit. Declare `type="submit"`. |
| typescript:S9011 | `client/src/Workspace.tsx:643` | Major | Implicit case creation submit. Declare `type="submit"`. |
| typescript:S9011 | `client/src/Workspace.tsx:723` | Major | Implicit correction submit. Declare `type="submit"`. |
| typescript:S9379 | `client/src/Workspace.tsx:601` | Major | Input autofocus can move the user past dialog context. Leave initial focus to the existing native dialog. |
| typescript:S2871 | `server/retrieval.ts:101` | Critical | Default code-unit ordering for display variants. Use an explicit English alphabetic comparator in both providers. |
| typescript:S8786 | `server/document-extraction.ts:188` | Major | Backtracking around the work heading and its optional whitespace. Locate the heading and split at the line or notes boundary. |
| typescript:S8786 | `server/service-planning.ts:24` | Major | Backtracking around the work description. Parse the fixed prefix and trim the remaining text. |
| typescript:S8786 | `server/service-planning.ts:70` | Major | Overlapping whitespace in the identifier field. Read each labeled line and validate its trimmed value with fixed bounds. |
| typescript:S8786 | `server/maintenance-grounding.ts:291` | Major | Overlapping numeric-field and whitespace matches. Separate their delimiters while keeping the narrow odometer-claim grammar. |
| typescript:S8786 | `server/mileage.ts:21` | Major | Backtracking over uncertain alternative separators. Parse the delimiter, optional marker and following value separately. |
| typescript:S8786 | `server/mileage.ts:23` | Major | Overlapping whitespace on prospective event labels. Trim the event prefix before classifying it. |
| typescript:S8786 | `server/mileage.ts:25` | Major | Backtracking on numeric notes with no mileage unit. Locate unit tokens first and check their immediately preceding fields. |
| typescript:S8786 | `server/mileage.ts:27` | Major | Overlapping whitespace on event date labels. Reuse the trimmed event prefix. |
| typescript:S8786 | `server/reference-citations.ts:121` | Major | The number and unit search backtracks over separators. Tokenize quantities then match a unit at the exact token end. Keep distance units and attribution checks intact. |
| typescript:S8786 | `scripts/evaluate-rag-pilot.ts:100` | Major | Unanchored interval search repeatedly scans numeric runs. Iterate number tokens and check the adjacent unit. |
| githubactions:S6505 | `.github/workflows/release-verification.yml:27` | Major | Quality gate install can run dependency lifecycle scripts. Use `npm ci --ignore-scripts`. |
| githubactions:S6505 | `.github/workflows/release-verification.yml:67` | Major | Container job host install can run dependency lifecycle scripts. Use `npm ci --ignore-scripts`. |
| githubactions:S6505 | `.github/workflows/release-verification.yml:82` | Major | Chromium job install can run dependency lifecycle scripts. Use `npm ci --ignore-scripts`. |
| githubactions:S6505 | `.github/workflows/release-verification.yml:83` | Major | `npx` can fetch a package and run scripts. Execute the already installed CLI directly. |
| githubactions:S8543 | `.github/workflows/release-verification.yml:83` | Major | On-demand package resolution is unpinned. Use the local CLI installed from the exact lockfile. |
| shell:S5332 | `e2e/images.sh:29` | Minor | Manual review. The readiness HTTP request goes to a Docker port bound only to `127.0.0.1`, without credentials, tokens, headers, or private data. |
| shell:S5332 | `e2e/images.sh:30` | Minor | Manual review. The same loopback endpoint serves only the isolated synthetic portfolio fixture. The evaluator does not authenticate or send private content. |

The last two findings need SonarQube issue review rather than a code suppression. The public test runs with no workspace credentials and the deployed service contract remains HTTPS. An authorized issue reviewer can open the [readiness finding](https://sonarcloud.io/project/issues?id=Lakshyalamba_carproof_ai&pullRequest=2&open=AaK3AOcnfwCbuKuFtgiJ) and [fixture evaluation finding](https://sonarcloud.io/project/issues?id=Lakshyalamba_carproof_ai&pullRequest=2&open=AaK3AOcnfwCbuKuFtgiK), verify the loopback scope, and record the disposition using the issue status menu.

### Loopback and redirect verification

The Docker smoke now requires an exact IPv4 loopback port mapping before making any request. The readiness request ignores curl configuration and proxies, uses HTTP only, and requires status 200 without following a redirect. The portfolio evaluator allows HTTP only on IPv4 loopback and retains HTTPS for explicit hosted smoke tests. Its request helper rejects invalid or credentialed origins, cross-origin reference targets and all redirects. Tests verify that a second HTTP listener receives no request after a redirect. The only cookie supplied by the public evaluator is a deliberately forged synthetic marker used to test private workspace isolation. The Docker fixture uses the synthetic package, and the existing cleanup trap removes the test containers and associated volumes.

The HTTP transport in these two findings is intentional for an isolated Docker fixture bound explicitly to `127.0.0.1`. It transfers synthetic fixtures and sends no authentication credentials, private user data or production information. Production HTTPS settings are untouched. Record **Accepted** in SonarQube issue review for the intentional local transport after verifying these boundaries.

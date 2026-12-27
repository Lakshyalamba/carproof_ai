# CI and quality gates

## Scope and merge policy

[Release verification](../.github/workflows/release-verification.yml) runs on push and pull_request. Superseded runs on the same ref are cancelled. Four independent Ubuntu 24.04 jobs use read-only contents permission, checkout without persisted credentials, SHA-pinned actions, Node 24.24.0, npm download caching and locked installs. No deployment step, repository secrets, provider accounts or external database are required. Use GitHub-hosted disposable runners for untrusted code.

| Required check to propose | Timeout | Responsibility |
|---|---:|---|
| Quality and grounding | 15 min | ESLint, TypeScript, Node tests, deterministic evaluations, production build |
| Dependency and repository security | 10 min | Gitleaks, actionlint, workflow policy, script-free npm install and audit |
| Images and PostgreSQL | 25 min | Both Dockerfiles, packaged HTTP smoke, failure on incomplete fixtures, migrations and SQL probes |
| Chromium workflows | 15 min | Build and package, desktop and mobile public workflows, isolated private workflow |

**Hosted execution pending.** After a successful hosted run, require all four checks on main, require up-to-date branches and one independent approving review, dismiss stale approvals and block direct pushes, force pushes, deletion and bypasses. Review workflow and lockfile changes explicitly. No remote rules were changed. No coverage threshold has been established.

## Local reproduction

Use a clean temporary Git checkout, without .env files or exported credentials. Do not seed a valued local store. Installation, audit, Docker pulls and browser downloads require registry access. The deterministic tests themselves use local sockets and synthetic data. Run each command to completion and stop on failure. In particular, never rebuild release/portfolio underneath a running preview.

```bash
set -e
export DEMO_MODE=true PUBLIC_DEMO=false
node -v  # v24.24.0
npm ci
npm run lint
npm run typecheck
npm test
npm run seed
npm run evaluate
npm run evaluate:rag -- --demo
npm run evaluate:scans -- --demo
npm run build
npm run build:portfolio
npx playwright install chromium --only-shell
npm run test:browser
bash e2e/security.sh
npm audit --audit-level=high
npm run verify:images
```

On Linux the hosted browser job runs `npx playwright install --with-deps chromium --only-shell`. The dedicated security job runs `npm ci --ignore-scripts` before audit. Normal npm ci verifies locked tarball integrity and dependency consistency. The RAG command calls scripts/evaluate-maintenance.ts and fails if either suite fails. Inspect retrieval and grounding separately in its JSON. Live Gemini, Neon, Ford pilot, managed login, SMTP, S3 and external OCR checks are separate opt-ins excluded from CI.

## Packaged images and SQL

[e2e/images.sh](../e2e/images.sh) builds Dockerfile.portfolio and Dockerfile.workspace from the repository root using the existing allowlisted context. Run with a local disposable Docker engine. It polls readiness, runs npm run evaluate:portfolio on the random loopback port and masks portfolio-data in another container to require exit 1 before listen. The HTTP smoke verifies direct assets, synthetic cases, PDF bytes and scan structure, transient maintenance answers, read-only routes and inaccessible private IDs. For a standalone HTTP check, run `PORT=3005 npm run preview:portfolio` after packaging, then `npm run evaluate:portfolio` in a second terminal.

The private image runs its real startup migrations 001–005 against a digest-pinned pgvector PostgreSQL 16 container with tmpfs storage. Trust authentication is confined to a network namespace without external networking or published ports. The workspace joins only that namespace, uses local PDF storage, an invalid auth domain and fixed synthetic configuration. No host DATABASE_URL is forwarded. SQL checks database and role identity, vector extension and seven queue, cleanup and document indexes. The packaged scripts/verify-jobs.ts exercises duplicate claims, expired lease recovery, stale completion fencing, ownership, targeted facts, cascades and cleanup references in rollback-only probes. This simulates interruption via SQL. Unit tests cover provider retry limits and cleanup backoff. This is not a live worker crash or S3 outage test. Exit traps remove containers, their anonymous volumes and run-specific image tags. Build cache and downloaded base images may remain.

## Browser evidence

Playwright uses one worker, fresh contexts, no retries and separate loopback listeners on ports 3215 and 3216. The public server uses the packaged release. The private harness lives outside Docker contexts and uses createApp's existing session verifier injection, a test cookie, temporary local storage and demo extraction. It covers signed-out denial, case creation, upload status and extracted evidence, review, buyer correction, report access, private-note exclusion and deletion. It does not exercise Neon sign-in or a PostgreSQL-backed browser session.

Desktop 1400×900 and touch 390×844 exercise direct navigation, refresh, timeline, discrepancy, source switching, Escape, simulated 503 and retry, rejected mutation, supported maintenance and unsupported timing belt questions. PDF.js must render visible nonblank canvases of usable width. Tests distinguish the scan by its header and ink in the odometer region, check the selected filename/page, and parse the listing PDF for 42000. The HTTP smoke also checks page 2 has no text layer. These checks do not recognize individual scanned digits. For visual review open /demo?case=mileage, choose the older record, read 58000 km on scanned-invoice.pdf page 2 and switch to listing.pdf page 1 for 42000 km. Repeat at phone width. Existing narrow-screen CSS hides the loading text. The phone test checks aria-busy, visible errors and successful retry. Visible loading feedback on phones is a follow-up.

The print test intercepts window.print to confirm invocation, then separately calls Chromium page.pdf and parses the A4 output. Assertions include vehicle, seller question, both readings, source names/pages, coverage, absence of unrelated intervals and private note text. Repeating the synthetic finding in the test DOM forces multiple pages and checks all 13 questions survive. This does not certify native dialogs, physical printers, exact visual page breaks, Safari or Firefox.

## Security and diagnostics

Gitleaks scans a read-only snapshot of tracked and nonignored working files with redaction, excluding .git history. Actionlint validates workflow syntax and expressions. A lightweight text policy checks the current workflow's permissions, triggers and pins. It cannot replace review or remote enforcement. npm audit reports all severities and blocks high or critical findings. Triage lower findings for runtime reachability and update compatible versions deliberately. Consider GitHub dependency review for new vulnerable PR dependencies and CodeQL for deeper data flow checks after verifying repository policies and permissions. Neither is enabled here.

Use job output for assertions, test names, evaluation details and startup stage. On browser failure only synthetic failure screenshots and generated buyer PDFs are eligible for upload for five days. Traces, cookies, environment files, raw server logs and real uploads are excluded. Reproduce a single failure with `npm run test:browser -- --project desktop -g "timeline"`. Keep these harnesses isolated from real data.

## Local Phase 5 results

| Gate | Observed result |
|---|---|
| npm ci, lint, typecheck, build, build:portfolio | Passed on Node 24.24.0 |
| npm test | 189 passed, 0 failures, 0 skips |
| Seeded, demo RAG, adversarial, demo scans | 3/3, 4/4, 13/13 (0 false accepts and 0 false rejects), 4/4 |
| Packaged HTTP and both production images | Passed, missing fixtures rejected before listening |
| Disposable PostgreSQL | Passed migrations, identity, extension, indexes and job probes. Private live/ready 200, case and original-file routes 401 without session |
| Chromium | 9/9 passed including actual canvas and print checks |
| Security | Both npm installs passed, audit reported zero vulnerabilities, no snapshot leaks detected, actionlint and local policy passed |

npm reported a transitive Neon OAuth peer mismatch (@better-fetch/fetch 1.3.2 vs 1.3.3), install-script notices and deprecated node-domexception. Review upstream compatibility and lifecycle scripts before updating. Vite warned about chunks over 500 kB. These are maintenance warnings, with no confirmed exploitable advisory in this audit.

Controlled probes ran in disposable copies. A wrong TypeScript assignment returned 2, an extra failing Node test returned 1, changing the expected Petrol interval to 99999 returned 1, and an intentionally wrong browser URL assertion returned 1 and produced a screenshot. A temporary invalid PDF_MAX_BYTES=0 image run failed readiness and returned 1 with cleanup verified. The normal missing-fixture negative check separately required container exit 1 and PUBLIC_FIXTURES. No broken probes are included in the review tree.

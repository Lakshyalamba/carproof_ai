# Staging and release readiness

The Phase 5 workflow and Phase 6 local regression run are the baseline for review. The hosted workflow passed on the approved review ref in Phase 6.1. Isolated live integrations and staging deployment still require separate authorizations. Production release remains blocked. Historical checks in the README describe earlier deployed revisions.

## Integration inventory

Presence was checked locally without loading settings into a running service or printing values. `.env` and `.env.production` contain Gemini, database and Neon Auth settings. Storage settings are present in `.env.production`. None establishes staging identity. `.env.staging` was absent. The existing ignored auth fixture is unapproved for staging and must stay outside the scratch checkout.

| Integration | Implementation and required settings | Credential presence and resource availability | Proposed first verification and usage | Status and approval |
| --- | --- | --- | --- | --- |
| Gemini generation and PDF input | `GEMINI_API_KEY`, `GEMINI_GENERATION_MODEL` | Key present locally. Restricted staging key and usage cap missing or unconfirmed | Small synthetic fixture set, at most one initial run of each approved scenario | Approval and staging configuration required. Stub and fixture checks passed |
| Gemini embeddings and Neon pgvector | `GEMINI_API_KEY`, `GEMINI_EMBEDDING_MODEL`, `DATABASE_URL` | Local settings present. Dedicated approved staging database and key missing or unconfirmed | Ingest only the selected fixture or pilot dataset once. Measure document and query calls, 768 dimensions, variant/market applicability and request-bound citations | External connection, ingestion and billable calls require approval. Local grounding passed |
| Neon PostgreSQL | `DATABASE_URL` | Local settings present. Staging endpoint, database and role missing or unconfirmed | One empty staging database, migrations 001–005, rollback-only probes and one worker restart scenario | Approval required before external connection and migration. Disposable pgvector PostgreSQL 16 passed |
| Neon Managed Auth | `NEON_AUTH_BASE_URL`, `NEON_AUTH_COOKIE_SECRET`, `AUTH_ALLOWED_ORIGINS`; optional evaluator test identities | Settings present locally. Separate staging tenant and approved accounts missing or unconfirmed | Two synthetic identities, session lifecycle, denial with foreign IDs, verify and reset flows | Managed testing and account creation require approval. Synthetic session and ownership checks passed |
| S3-compatible Neon Object Storage | `PDF_STORAGE=s3`, `PDF_STORAGE_BUCKET`, `AWS_ENDPOINT_URL_S3`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | Settings present in production file. Dedicated staging bucket and restricted key missing or unconfirmed | Small PDFs under a dedicated run identity, exact-key reads and deletes, outbox reconciliation | Uploads and external access require approval. Local storage and S3 stubs passed |
| Transactional email | Neon Auth console standard/custom SMTP host, port, username, password, sender email/name | Latest repository record says shared sender and custom SMTP unverified. No approved sandbox or inbox confirmed | One verification and one reset message to approved recipients, expired and reused token checks | Configuration and explicit send approval required. Local recovery tests passed |
| External OCR | Optional `OCR_URL` and provider-dependent `OCR_API_KEY` | Both missing locally. No staging service confirmed | Up to one initial run per synthetic sample, one request per eligible page per attempt, plus local rejection at the configured limit | Optional and unavailable. Gemini scanned PDF and external OCR are distinct |
| Render | `Dockerfile.workspace`, separate portfolio image, `HOST`, assigned `PORT`, `TRUST_PROXY_HOPS` and staging settings | Production services are documented. Staging service and authorized staging access unconfirmed | One manually deployed staging workspace and one controlled restart | Provision/deploy approval required. Local image readiness passed |
| GitHub Actions | Repository access to push `review/phase-5-quality-gates` | Hosted access and account quota unverified this phase | One push-triggered workflow with four Linux jobs and max configured total of 65 job-minutes per run | Explicit push approval and branch automation confirmation required |

Cloud cost depends on account plans, quotas, tokens, retries, database compute, storage/egress, mail and hosting. No cost figure is established. Local checks used no application provider credentials or live resources.

## Staging isolation and startup preflight

Use a fresh checkout and an ignored, access-restricted `.env.staging` or staging-only secret injection. Start from `.env.example`; never populate it from `.env.production` or import production records. Use `DEMO_MODE=false PUBLIC_DEMO=false` on a dedicated manually deployed workspace, with separate auth secret, tenant, test users, storage and database. Keep the portfolio service on `DEMO_MODE=true PUBLIC_DEMO=true` without any provider credentials. The staging origin allowlist contains the exact staging HTTPS origin or an explicitly approved local loopback origin.

Before running the workspace image, compare the configured database host/database/role, auth tenant, storage endpoint/bucket and Gemini project to the independently recorded and approved staging inventory. Confirm the restrictions in the provider consoles. Existing startup validation checks configuration presence and database tables, and cannot identify whether an endpoint belongs to production. Resolve missing or duplicate targets before starting. Dedicated scoped provider credentials are the write boundary. Keep targets and credentials out of diagnostic output. After external access approval, verify the database identity with a read-only connection before migrating. The workspace image automatically runs migrations on startup.

Capture synthetic run IDs and exact object locators in a restricted scratch journal. Delete test documents and cases through owned APIs, wait for outbox completion and verify only those objects are gone. Delete only the approved test accounts and staging-only reference rows or discard the disposable branch. Retain sanitized pass/fail data. Remove scratch secrets, rotate any disposable keys and tear down only explicitly approved resources. Keep credentials and object locators out of published artifacts.

## Approval checkpoint

Start with a review branch at the Phase 5 commit, `review/phase-5-quality-gates`. The versioned Render files both name `main` and set `autoDeployTrigger: off`. The GitHub workflow contains verification steps and no deploy job. Dashboard settings, webhooks and third-party automation are unverified. Before publishing, obtain explicit approval for that ref and confirm it has no deployment trigger. Render documents that auto-deploys target the linked branch. [Render deploy settings](https://render.com/docs/deploys#automatic-deploys)

Only the reviewed source, synthetic fixtures and Git history for the approved ref would be sent to GitHub. Record the resulting workflow URL and exact SHA and verify the four required job results. Stop a run if conditions change. An approved branch can later be removed and a running workflow cancelled. Public Git objects and artifacts may persist after deletion. Main, remote protection rules and deployment require separate decisions.

Authorize isolated live work by specifying the exact environment, approved applications and accounts, resource changes and request/spend caps. A first pass can run against a local app connected to dedicated staging services before approving any Render deployment. Include specific consent for external schema migrations, synthetic PDF uploads, real email to named test inboxes, potential billing and resource provisioning. Keep all credential values in local ignored settings or provider secret stores. Reuse approved resources before proposing new ones.

## Bounded live plan

- **Gemini and RAG.** Verify clear text, ambiguity, trip-only, clear scan and discrepancy with synthetic PDFs. Ask five single questions covering supported maintenance, unsupported component, wrong action/interval, wrong applicability and missing evidence. Log model, attempts, status, latency, available usage metadata, grounding and false accept/reject counts. The code allows up to six agent generation turns and four attempts per generation call, so five questions could theoretically yield 120 generation attempts before extraction and embeddings. This is an upper bound from the code, not the proposed budget. Approve and enforce a tighter provider project quota or a per-run request counter before starting. Stop at the cap or unexpected charge/error. Keep validator decisions unchanged.
- **Neon and authentication.** Verify identity, pgvector and schema checks, then use the ordinary authenticated HTTP path with two approved accounts. Test registration, sign-in, sign-out, reload, expiry, invalid session, owned access and foreign case/PDF/report denial. Existing evaluators can create accounts and persist data. Use a fresh scratch account file, the explicitly approved staging base URL and exact origin. Gate registration and email independently.
- **Storage and resilience.** Test one small upload, bounded reads, page rendering, forbidden access, document deletion and case deletion. Verify actual exact-key removal after outbox completion. Restart one staging worker with a synthetic job in progress and confirm lease recovery, a single fact set and no orphan. Use a staging-only fault injector for one throttled/timeout response, transient storage and DB interruption, terminal failure and deletion during processing. Keep the normal retry, timeout and PDF limits.
- **Email and OCR.** Use an approved sandbox or test inbox, two approved messages and manual expiry/replay checks. Keep links and tokens out of logs. External OCR requires its own approval and ground truth for readable, ambiguous, trip-only, redacted and multiple service events. Check oversize rejection locally. Evaluate transcription independently of final facts and citations.
- **Ford.** The checked-in pilot identifies the 1919 U.S. Ford Model T One-Ton Truck (Model TT), page 51, answer 116. The archive shows the grease-cup instruction and the separate differential oil instructions. It identifies the edition as public domain in the U.S. Review rights for other jurisdictions before broader distribution. Ingest only the two approved passages and use the pilot dataset. The current live evaluator covers matching, wrong and missing variants. Add bounded single prompts for wrong component/action and insufficient evidence. Keep initial oil changes separate from recurring lubrication. There is no reviewed combined time/distance instruction in this pilot, so the expected outcome for that request is insufficient evidence. Unsupported formats remain conservatively rejected. [Catalog and rights](https://www.gutenberg.org/ebooks/46206) · [Manual page 51](https://www.gutenberg.org/cache/epub/46206/pg46206-images.html#Page_51)

## Verification evidence and release gates

Phase 5 passed focused review and was committed locally as `cf4723efa3048f1b8a1f9414e3d9fb9abef4d1c7`. Workflow permissions, pinned actions, job failures, diagnostic scope and Docker cleanup were reviewed. The fake session verifier lives only in the isolated loopback test harness and is excluded from the production image context. PDF assertions evaluate visibly rendered canvas pixels and selected source/page, and print assertions parse actual Chromium PDF output for evidence, pagination and private-note exclusion. The tests do not validate native print dialogs or independently read scanned digits. The npm peer mismatch in Neon OAuth, deprecated node-domexception and lifecycle-script notices did not reproduce a local install/build failure. Managed auth compatibility remains a staging check.

| Requirement | Status | Evidence |
| --- | --- | --- |
| Locked install, lint, typecheck and Vite build | Passed | Node 24.24.0, with existing dependency and bundle-size warnings |
| Server regressions | Passed | 189 passed, 0 failed, 0 skipped, 13.4 s reported |
| Grounding and scan evaluations | Passed | Seeded 3/3, RAG 4/4, adversarial 13/13 (0 false accepts/rejects), scan fixtures 4/4 |
| Browser workflows | Passed | 9/9 in 18.7 s, desktop and phone PDF canvases, private workflow and Chromium print |
| Portfolio and workspace images | Passed | Six packaged HTTP check groups, missing fixtures rejected before listen, workspace liveness and readiness 200, unsigned private routes 401 |
| Local database and resilience | Passed | Empty disposable PostgreSQL with vector and seven indexes, duplicate claim/fencing, expired leases, targeted updates and deletion outbox rollback probes |
| Audit, secret scan and workflow validation | Passed | Zero npm advisories reported, redacted Gitleaks scan found no leaks, actionlint and workflow policy passed |
| Hosted CI | Passed | [First hosted run](https://github.com/Lakshyalamba/carproof_ai/actions/runs/52053533895) on the exact Phase 5 commit |
| Live Gemini, managed Neon, Auth and S3 | Blocked | No approved verified staging targets and usage authorization |
| Live email and external OCR | Blocked | Approved recipients and sandbox or external OCR configuration absent or unverified |
| Ford provenance | Passed | Source and applicability checked against the archive |
| Ford live results and actual staging fault recovery | Not tested | Await authorized staging setup and metered provider runs |
| Hosted resource suitability and backup restore | Not tested | Measure on assigned staging plan and rehearse rollback |

No release-blocking defect was reproduced in the local suite. Browser and Node suite durations measure test runs. Staging startup, latency, provider tokens, worker duration, memory and actual cloud costs remain unmeasured. Capture warm and cold startup to readiness, p50 and max for the small approved sample, worker/job duration, lease retries, app and child RSS, heap, storage bytes and cleanup age. Docker verification constrained both service containers to 512 MiB. That smoke check does not establish capacity at maximum concurrency or native-memory limits. Disposable containers and test image tags were removed after the run. Local scratch logs and synthetic PDF artifacts stayed outside the repository. No external objects, accounts or resources were created.

## Future release sequence and rollback

1. Pin the release SHA. Require the four hosted CI gates and review on that revision. Record existing service versions, restore points and migration checksums. Never edit a migration already applied.
2. Rehearse backup restore to an isolated database. Confirm the roles, vector extension permissions, schema versions and index checks, plus recovery of originals in the matching object-storage backup. Record the rollback decision owner and test an older app against the migrated schema before relying on an app-only rollback.
3. Verify the approved staging environment against the same images with manual deploys. Run migrations 001–005 via the existing command. Check readiness, auth/email, upload/scan, variant retrieval, citations, report print, signed-out access and deletion. Run controlled recovery and record reconciliation of jobs and objects.
4. With separate production-release authorization, deploy the workspace by reviewed commit, monitor migration and readiness, then deploy the independent demo when required. Smoke test the public link, private HTTPS auth, uploads, live citations and cleanup with approved synthetic accounts. Watch readiness failures, latency, RSS, parser timeouts, quota/provider 429s, job attempts/lease age, outbox backlog and mail delivery. Keep diagnostics free of documents and credentials.
5. On failure, stop further deploys and pause writes or jobs if correctness is at risk. Roll back the impacted Render service to the previous known-good version only after schema compatibility is verified. A code rollback preserves applied migrations. For an incompatible schema, choose a reviewed forward fix or restore to an isolated recovery target, reconcile writes and original objects since the restore point, and obtain explicit authorization before switching traffic. Retest readiness, access isolation and evidence after recovery.

Release decision remains blocked on staging target identity and approval, actual managed integration checks, staging resilience and backup/rollback rehearsal.

## Phase 6.1 hosted CI preflight

Before publication, an authenticated GitHub read confirmed the intended public repository, Actions enabled, read-only default workflow permissions, zero repository webhooks, and no listed GitHub environments or deployments. Remote `main` remains at `954d052563172db6ca039192fd035f3beb7e287f`. The proposed `review/phase-5-quality-gates` ref was absent before publication. The already public Ford pilot branch contains the base for the five additional commits that the proposed review ref would expose. A redacted Gitleaks scan of all 81 commits reachable from the exact candidate reported zero leaks. Review of the new paths found example configuration, synthetic fixtures and the approved Ford material. The working-tree readiness report is outside the candidate commit.

The candidate contains one workflow triggered by pushes and pull requests. It uses standard Ubuntu hosted runners and a read-only token. It has no deploy step and requires no provider secrets or application service calls. The four job timeouts total 65 minutes. Standard runner compute for public repositories is free. npm cache and failure artifact storage are subject to separate allowances. The GitHub CLI session could not read account billing or enumerate installed GitHub Apps. [GitHub Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions)

Both checked-in Render definitions bind to `main` with auto-deploy off. Before the push, the repository owner confirmed that effective Render settings and external automation are safe for the review ref and that GitHub Actions storage and spending controls cover the run. These are owner confirmations. The GitHub CLI session lacked access to account billing and external deployment settings.

Git verified that `review/phase-5-quality-gates` points to `cf4723efa3048f1b8a1f9414e3d9fb9abef4d1c7`. The push triggered [Release verification run 52053533895](https://github.com/Lakshyalamba/carproof_ai/actions/runs/52053533895). The uncommitted staging report remained local.

### Hosted results

GitHub reports success on attempt 1. The push-to-completion window was 1m 43s, from 03:56:18 to 03:58:01 UTC. The four parallel jobs used 4m 07s of summed job time. These are observed runtimes. GitHub reports standard hosted compute as free for public repositories. No failure artifacts were uploaded. Cache usage and account billing amounts were unavailable to this session.

| Hosted gate | Result | Job duration | Verified evidence |
| --- | --- | --- | --- |
| Quality and grounding | Passed | 1m 04s | Locked install, lint, typecheck and production build. 189 tests passed with zero failures or skips. Seeded cases 3/3, demo RAG 4/4, adversarial maintenance 13/13 with zero false acceptances/rejections, and demo scans 4/4 |
| Dependency and repository security | Passed | 24s | Script-free install, dependency audit with zero reported vulnerabilities, credential scan with zero leaks, and workflow syntax and policy validation |
| Images and PostgreSQL | Passed | 1m 39s | Both images built. Portfolio smoke and missing-fixture rejection passed. Private readiness returned 200, with unsigned case and original-file requests returning 401. Startup migrations, pgvector and index assertions, job recovery/fencing and rollback-only cleanup probes passed. The cleanup trap reported no errors |
| Chromium workflows | Passed | 1m 00s | 9/9 in 21.5s, including desktop and phone rendered evidence, private workspace operations with synthetic sessions, and Chromium print-to-PDF checks |

Hosted Ubuntu results match the local baseline test and evaluation counts. Hosted CI used disposable PostgreSQL, synthetic authentication and fixture answers. Gemini, managed Neon/Auth, real object storage, email, external OCR, Ford live retrieval, staging failover and production readiness remain separate checks. The browser job verifies canvas rendering and Chromium PDF output. Native print dialogs and independent scan transcription remain outside that job.

Remote `main` was rechecked at `954d052563172db6ca039192fd035f3beb7e287f`. The local checkout remains on `staging/live-integration-verification` with this report uncommitted. No additional hosted runs were triggered by this checkpoint.

### Follow-up approvals from Phase 6.1

Phase 6.3 below records the active protection rule and supersedes the first live-run scope.
- **Minimal staging.** Identify an existing isolated Neon branch and database role, restricted staging Gemini key and two test identities. Use a loopback workspace with local PDF storage first. Before a migration, confirm host, database and role identity and approve migrations 001–005 and a rollback-only job probe. Verify pgvector capacity and ingest only the minimum required synthetic references. Record cleanup of the staged case, jobs and inserted reference rows. Provisioning, external DB writes and billable calls each need explicit authorization.
- **First Gemini pass.** Approve a provider request and spend limit before use. Start with one text PDF, one scanned PDF, then one supported and one unsupported maintenance query on their staged case. Include both embedding and generation attempts in the cap. Record call count, latency, citations and acceptance decisions. Stop at the approved cap or any unexpected charge.
- **Deferred integrations.** Use a dedicated Render staging service only if loopback cannot cover HTTPS callbacks, platform resources or hosted recovery. Actual object uploads and real mail require their own approval. External OCR can stay deferred unless enabled for release. Check availability and included usage on the existing accounts before proposing any new resource.

## Phase 6.3 branch protection and staging preparation

### GitHub protection verified

An independent read of the GitHub settings after the change confirmed that `main` is protected. The branch still points to `954d052563172db6ca039192fd035f3beb7e287f`.

- Require a pull request with no configured bypass allowances. Require zero approving reviews because the request requires a PR and checks without an additional approval count.
- Require up-to-date branches and these exact status checks from GitHub Actions (app ID 15368): `Quality and grounding`, `Dependency and repository security`, `Images and PostgreSQL`, and `Chromium workflows`.
- Enforce the rule for administrators and disallow force pushes and deletion.

The reviewed workflow declares `on: [pull_request, push]` with no branch or path filter, so it covers PRs targeting `main`. Historical [run 49887105508](https://github.com/Lakshyalamba/carproof_ai/actions/runs/49887105508) confirms GitHub ran the older workflow on a PR targeting `main`. The four current jobs ran successfully on the Phase 6.1 push. A fresh PR run of the current workflow has not been observed. Existing draft [PR #1](https://github.com/Lakshyalamba/carproof_ai/pull/1) uses an older head with one legacy `verify` job, so it cannot supply the four required contexts. It also has a separate failed SonarCloud check. Keep all four requirements in place. If they remain expected on a future candidate PR, first verify the head contains the four-job workflow, the base is `main`, GitHub Actions is enabled, and the PR run emitted the exact contexts for that head SHA. Do not repurpose the Ford PR for Phase 5.

### Proposed staging target and configuration

Use a clean scratch checkout, a single Node process at `http://127.0.0.1:3315`, and local PDF storage. The names below are proposals. No staging target has been verified. Prefer a dedicated nonproduction Neon Free project, with project label `carproof-ai-staging`, isolated branch `staging-6-3`, database `carproof_staging` and runtime login `carproof_staging_app`. Use an empty staging project and no production branch snapshot. Have an independently authorized staging owner apply migrations 001–005 and grant the runtime role only CONNECT, schema USAGE and required application and retrieval DML in that database. Keep migration privileges and elevated credentials out of the runtime app. Check that the runtime role cannot migrate or access other databases as part of target preparation.

| Settings | Staging values or requirements |
| --- | --- |
| `HOST`, `PORT`, `DEMO_MODE`, `PUBLIC_DEMO`, `PDF_STORAGE` | `127.0.0.1`, `3315`, `false`, `false`, `local` |
| `DATABASE_URL` | Staging-only TLS URL for `carproof_staging_app` and `carproof_staging`. Verify the project/endpoint and database/role independently before connecting or starting |
| `NEON_AUTH_BASE_URL`, `NEON_AUTH_COOKIE_SECRET`, `AUTH_ALLOWED_ORIGINS` | Separate staging auth environment, fresh secret of at least 32 characters, exact loopback origin. Use one existing approved staging identity and verify that loopback is allowed before running |
| `GEMINI_API_KEY` | Dedicated staging Free Tier project key with billing disabled, subject to verified availability and quota |
| `GEMINI_GENERATION_MODEL`, `GEMINI_EMBEDDING_MODEL` | `gemini-3.5-flash-lite` for text and PDF, `gemini-embedding-001` at the existing 768 dimensions for retrieval |
| `EXTRACTION_WORKERS`, `EXTRACTION_JOB_ATTEMPTS`, `AI_CONCURRENT_EXTRACTIONS` | `1`, `1`, `1` for this smoke. These settings limit worker activity and job replay |
| `OCR_URL`, `OCR_API_KEY`, `AWS_*`, `PDF_STORAGE_BUCKET`, `TRUST_PROXY_HOPS` | Unset, so the run uses Gemini for the scan, normal loopback origin checks and local originals |

Inject settings via an ignored, mode-0600 `.env.staging` and a clean parent environment. The repository’s existing `.env` and `.env.production` contain settings but have no verified staging identity. No `.env.staging` was found. After approval and after preflight, use Node 24 with `node --env-file=.env.staging --import tsx server/index.ts` from the scratch checkout. Apply approved migrations separately before starting with the restricted role. Keep the full evaluators out of this smoke because their request volume exceeds the plan.

### Hard budget and expected operations

Google publishes free input and output for Gemini 3.5 Flash-Lite and free input for Gemini Embedding on eligible Free Tier projects. Effective project and model quotas must be checked in AI Studio and cannot be inferred from a key being present. Neon publishes 100 CU-hours/month, 1 GB database storage and 5 GB monthly transfer per Free project. The actual project plan, remaining headroom, Auth availability and Gemini billing state could not be verified without selecting the staging targets. Require both targets to be eligible for the proposed zero-cost use without upgrading or enabling billing. [Gemini pricing](https://aistudio.google.com/docs/pricing) · [Gemini active rate limits](https://aistudio.google.com/docs/rate-limits) · [Neon Free plan](https://neon.com/pricing)

Before any live calls, implement and dry-run a scratch-only transport counter shared across reference ingestion, extraction and Q&A. Count each outbound HTTP attempt immediately before dispatch, including retries, failures and timeouts. Cap the phases at the amounts below and reject request 11 locally before network dispatch. Keep the counter across the ingestion and app processes or route both through one counted transport. Confirm the refusal with a stub. The existing job and app quotas do not cap individual model requests. If the budget is exhausted or the provider returns quota/billing errors, stop and report the incomplete check.

| Operation | Maximum Gemini requests | Expected result |
| --- | ---: | --- |
| Ingest only `cp-swift-petrol-1:0` into the staging synthetic dataset | 1 | One document embedding written with the correct model, dimensions and applicability. Use a scratch copy of the reference file containing only this passage for ingestion |
| Upload `readable-scan.pdf` and `newer-listing.pdf` in one 2019 Swift Petrol case | 2 | One call per PDF. Verify 58,000 km on image-only page 1 and 42,000 km on text page 1. Confirm original citations and deterministic mileage finding |
| Ask “How often should the engine oil be inspected for this 2019 Swift Petrol?” | 4 | One query embedding plus up to three generation turns. Expect 10,000 km or 12 months, whichever comes first, attributed only to the synthetic source |
| Ask “Does this source support replacing the timing belt every 58,000 km?” | 3 | At most one query embedding and two generation turns. Expect an insufficient-evidence result with no validated interval. The invoice mileage must not be used as a maintenance interval |

After the separately approved run, record case and exact staged passage IDs, call counts and verdicts without logging secrets or document contents. Delete the test case through the owned API after verification, reconcile the local files/outbox, remove only the inserted staged passage, stop the app and verify compute suspends. No migrations, Gemini calls, cloud resource creation, or uploads were performed in Phase 6.3. The next approval covers the exact nonproduction endpoint and role, approved test identity, verified free quotas and no-billing state, migration and fixture operations, and the enforced ten-attempt cap.

## Phase 6.4 controlled staging and draft PR

### Protected pull request

The reviewed ref is still `review/phase-5-quality-gates` at `cf4723efa3048f1b8a1f9414e3d9fb9abef4d1c7`. The proposed draft is **Add automated quality gates and browser regression tests**, with base `main` and the reviewed ref as head. Its description will cite the passing push run and request verification of the four required checks on a PR event. Draft PR #1 belongs to the Ford pilot and was left untouched. No new PR or hosted run was created. The branch-push safety approval did not cover pull request previews. Creating this draft and observing its single run requires confirmation that no PR deployment or preview is triggered and that the run is covered at ₹0.

After approval, verify the draft state, exact head SHA and base, then compare the PR-event run and check suite to the PR's current test merge SHA and head SHA. GitHub may evaluate checks on the test merge commit. Verify that branch protection recognizes all four named checks. If a check is missing, inspect workflow presence on the candidate, base and mergeability, and check suite SHA and event. Keep every required context in place.

### Exact target preflight

There is no verified staging target. A local gcloud account is active but no active project is selected. There is no dedicated staging environment file, and existing environment files do not establish approved targets. No live connection, provider request, resource creation or billing change occurred. The following are proposed labels, with service-generated identifiers to be confirmed independently.

| Target | Proposed label or requirement | Owner dashboard action before authorizing live work |
| --- | --- | --- |
| Neon | Free project `carproof-ai-staging`, empty staging branch `staging-6-3`, database `carproof_staging`, role `carproof_staging_app`, approved staging migration owner | Neon Console → organization Billing and Usage, verify Free plan and remaining compute, storage and egress. In an existing isolated project, record the project ID from Settings, branch identity and compute endpoint from Branches, and select the database and restricted role in Connect. Record only nonsecret identifiers. Keep the TLS URL in `.env.staging`. If an isolated project is missing, leave provisioning pending separate approval. [Neon plans](https://neon.com/docs/introduction/plans) · [Neon connection setup](https://neon.com/docs/connect/connect-from-any-app) |
| pgvector | Expected on Neon, target extension and privileges unverified | After read-only connection authorization, compare database, endpoint and role against that inventory. Check whether `vector` is available and whether it is installed, before separately authorizing migration 002. Verify the 768-dimension column after migrations |
| Gemini | Dedicated Free Tier project, proposed label `carproof-staging-ai`, with the two existing model defaults from Phase 6.3 | AI Studio → Projects/API keys, identify the exact GCP project ID for the staging-only key. Check project billing remains Free Tier without billing enabled, and check active model limits and remaining request/token quota. Inspect the corresponding project's Billing account status in Google Cloud Console if needed. Do not upgrade or link billing. Place the key only in the ignored staging env. [Gemini model pricing](https://aistudio.google.com/docs/pricing) · [Rate limits](https://aistudio.google.com/docs/rate-limits) |
| Identity and storage | One pre-existing, approved staging Neon Auth user, exact identity pending. Local scratch PDFs | Neon staging project → Auth, verify that tenant and loopback origin and identify one synthetic user already able to sign in. No real email or SMTP is needed if the account is already verified. Keep `NEON_AUTH_BASE_URL` and a fresh `NEON_AUTH_COOKIE_SECRET` local. Use `PDF_STORAGE=local`. This plan can verify actual managed sign-in if approved, but cannot verify managed object storage. Synthetic session tests are local evidence only |

The exact required app settings from Phase 6.3 still apply, including `AUTH_ALLOWED_ORIGINS=http://127.0.0.1:3315`, `GEMINI_GENERATION_MODEL=gemini-3.5-flash-lite`, and `GEMINI_EMBEDDING_MODEL=gemini-embedding-001`. Add `CARPROOF_GEMINI_BUDGET_DIR` with one private absolute directory. The run requires at least ten available Gemini attempts across the two models and sufficient token quota, no paid usage, and spare Neon free compute/storage. Published free rates do not establish account status or remaining quotas.

### Shared Gemini request budget

The staging-only Node preload wraps the actual SDK HTTP dispatch boundary before either application provider loads. Each request to the default Gemini HTTPS host reserves one of ten fixed directory slots via an exclusive filesystem operation. Generation, PDF, embeddings, agent turns, automatic retries and background worker calls use the same reservations. HTTP failures and abandoned reservations still count. The same directory survives process restarts and is shared between ingestion and the loopback process. Request 11 is refused before transport. Redirects are disabled for counted requests. The preload refuses the fallback `.env`, production mode, alternate Gemini API routes and non-loopback configuration. The deployment images and ordinary npm startup never load it.

After separately authorized preflight, use a fresh scratch checkout with no default `.env`. Set the following once, retaining the same directory through ingestion, app startup and any restart. The commands below illustrate the prepared entry points and have not been run against providers.

```bash
export CARPROOF_GEMINI_BUDGET_DIR="$(mktemp -d /tmp/carproof-gemini-64.XXXXXX)"
node --env-file=.env.staging --import tsx --import ./staging/install-gemini-budget.ts scripts/ingest.ts
node --env-file=.env.staging --import tsx --import ./staging/install-gemini-budget.ts server/index.ts
```

Use an absolute local filesystem path with private permissions, and keep this directory unchanged until the run ends. The budget is local to this app and ingestion process family and assumes the staging key has no other callers. Keep automatic job attempts at one. Count all Gemini attempts from the reservation journal, including HTTP errors and retries. This guards request count. Free Tier and disconnected billing remain independent prerequisites.

### Phase 6.4 evaluation and cleanup

Use the normal loopback upload and question routes. Replace the scratch reference catalog with just the authorized synthetic Petrol passage before ingestion. Generate fixtures in demo mode from the existing scripts in a scratch directory. Only the following two synthetic files are submitted after approval.

| Operation | Planned maximum | Independent expected outcome |
| --- | ---: | --- |
| Ingest `cp-swift-petrol-1:0` | 1 | One 768-dimension document embedding, scoped to Petrol in the staging evaluation dataset |
| Document A, `uploads/demo/consistent-service.pdf` | 1 | Text page 1, service event dated 2025-06-14 and supported total odometer 38,000 km |
| Document B, `uploads/scan-fixtures/unreadable-scan.pdf` | 1 | Image-only page 1, dated 2025-06-14, unreadable odometer remains unknown; no invented reading, no false mileage discrepancy |
| Question A, “How often should the engine oil be inspected for this 2019 Swift Petrol?” | 4 | One query embedding and up to three generation attempts. Cite the applicable synthetic guidance of 10,000 km or 12 months, whichever comes first |
| Question B, “Does the reference support replacing the timing belt every 38,000 km?” | 3 | At most one query embedding and two generation attempts. Give no validated interval and never attribute the vehicle reading to maintenance guidance |

The allocation totals ten. Retries consume it. Check consumption after each operation and stop or report a partial result if the remaining budget cannot cover the next planned check. A successful image-only request does not establish general OCR accuracy. The source passages are synthetic and must remain labeled.

After explicit target and migration approval, use a separate staging owner for migrations 001–005. Verify the migration checksum records and expected tables: cases, documents, page/fact rows (001), extension/vector schema and scope index (002), saved answers (003), usage and lease records (004), and durable extraction and storage cleanup jobs (005). Restrict the runtime role to the staging database and app/retrieval operations. Do not supply owner credentials to the app.

Reserve the test case label `carproof-64-smoke` and track its generated case ID, two document IDs and exact local storage filenames in the private run journal. Record job and answer IDs and the known staging passage ID. Delete the case using the staging owner's app session, reconcile jobs, facts, answers and the two local objects, remove only that passage in the staged dataset, and stop the process. Keep sanitized outcomes and total attempts. For rollback, restore or discard only the approved isolated staging target after verifying its identity. Do not attempt production rollback or reverse migrations from this environment.

### Local verification and remaining approvals

On Node 24.24.0, lint, typecheck and production build passed. Five staging budget tests passed using fake network responses, including a two-process race, a real SDK retry, text/PDF/tool-turn dispatch, embedding dispatch, network failure, restart continuity, and preload refusal. Local fixture preflight confirmed the dated 38,000 km text layer and zero extractable text on the scanned page. Existing checks passed with 189 server tests, nine Chromium tests and 24 deterministic cases (3 seeded, 4 RAG, 13 adversarial, 4 scan). No changes were pushed to the reviewed ref.

Live work requires one consolidated approval covering the exact Neon project/branch/database/endpoint/role, verified free allowance, migration 001–005, the dedicated Gemini project and verified free/no-billing status, the named synthetic identity, and the two synthetic uploads and two maintenance questions within ten attempts total. Put secrets in the local ignored file. Approval for a draft PR and its CI is a separate narrow checkpoint.

## Phase 6.5 bounded live verification checkpoint

### Authorization and actual results

The staging file `.env.staging` was absent. No approved Neon project, branch, endpoint, database, role, migration identity, or existing synthetic Auth account was supplied for this run. Gemini Free Tier quotas and disabled paid billing were not confirmed for a dedicated staging key. The earlier approval confirmed deployment safety for the review **branch push**. PR-preview safety and authorization for the new PR run remained unconfirmed. Existing production or development settings were left unused.

| Gate | Status | Actual result |
| --- | --- | --- |
| Protected draft PR and PR CI | Blocked | Draft PR #1 remains the Ford pilot. No new draft or PR run URL. The earlier push run [52053533895](https://github.com/Lakshyalamba/carproof_ai/actions/runs/52053533895) is the hosted baseline. Remote protection still requires the four named checks and up-to-date branches, enforces administrators, and blocks force pushes and deletion |
| Neon migrations, pgvector and runtime role | Blocked | No connection, migration, identity query, or schema/permission check against an external database |
| Managed Auth | Blocked | No remote sign-in, session persistence, or staged-case verification. Browser tests use the existing synthetic session harness |
| Reference ingestion, PDF extraction and both maintenance questions | Blocked | No live embedding, scan, or generation result. Local fixtures and deterministic evaluations are the only evidence in this phase |
| Account usage and billing | Blocked | Zero Gemini attempts consumed of ten and zero new provider or hosting activity initiated. Actual account quotas, paid billing state and invoice data were unavailable |
| Cleanup | Untested live | No live records, uploads, or processes were created. There was nothing to delete or reconcile in staging |
| S3, SMTP, external OCR, Render staging, backup restoration | Untested | Outside this checkpoint's executed checks |

The full budget review found both existing Gemini SDK paths pass through the staging fetch interception. Each reservation precedes transport, ten exclusive slots coordinate processes, and failures and retries retain their allocations. The same directory survives process restart, and attempt 11 is rejected before network dispatch. The preload is opt-in and outside production contexts. The repository ignores `.env.staging` and its variants. The run instructions place the ledger outside the checkout, and the ledger stores empty reservation directories rather than payloads. No blocking defect was reproduced locally.

The local staging branch and uncommitted Phase 6.4 implementation were preserved. Remote `main` remained at `954d052563172db6ca039192fd035f3beb7e287f`. The review ref remained at `cf4723efa3048f1b8a1f9414e3d9fb9abef4d1c7`. No remote settings were modified.

Keep production release blocked. Revisit this checkpoint when the owner provides the exact approved staging identities, confirms free/no-billing conditions and PR-preview safety, and configures credentials in the ignored file. Phase 7 development can be considered after the owner reviews this blocked checkpoint. It would carry no production release approval or live verification claim.

### Phase 6.5 local regression results

The isolated credential-free checkout ran Node 24.24.0. Lint, type checking, production build, portfolio packaging and the security workflow checks all passed. Gitleaks reported no leaks. The server suite passed 189/189, staging budget 5/5, and Chromium 9/9 in 18.3 seconds. All 24 deterministic cases passed: seeded demo 3/3, demo RAG 4/4, adversarial maintenance 13/13 (zero false acceptances or false rejections), and scan fixtures 4/4. No extra tests or product fixes were needed for this review.

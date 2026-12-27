# CarProof AI release candidate checklist

## Local candidate

- [x] Review the complete application and Phase 10 working tree. Document and fix reproducible defects with regression tests. [Engineering audit](FINAL_ENGINEERING_AUDIT.md)
- [x] Use Node 24.24.0 and a disposable checkout with no `.env`, saved cases or uploaded originals.
- [x] Run all software, evidence, browser and packaging gates below. Confirm Chromium-generated A4 reports exclude saved private notes and respect the separate print cost choice.
- [x] Verify a read-only public sample, private case ownership and cross-account rejection. Verify extracted original pages, recovery and cleanup on disposable PostgreSQL/pgvector.
- [x] Check both Docker images, the archive inventory and checksums, and scan the tree and reachable history for credentials.
- [x] Prepare the clean local `release/carproof-ai-v1` candidate. Resolve the exact reviewed SHA using `git rev-parse release/carproof-ai-v1`.

```bash
export DEMO_MODE=true PUBLIC_DEMO=false
npm ci
npm run lint
npm run typecheck
npm test
npm run test:staging-budget
npm run seed
npm run evaluate
npm run evaluate:rag -- --demo
npm run evaluate:scans -- --demo
npm run build
npm run build:portfolio
npx playwright install chromium --only-shell
npm run test:browser
npm audit --audit-level=high
bash e2e/security.sh
npm run verify:images
```

Install Chromium's system dependencies on Linux as the workflow does. The last two commands need local Docker. Seeding and the evaluators write only disposable synthetic data in this mode. `verify:images` includes the public HTTP evaluation and versioned migrations on disposable pgvector. This candidate introduces no SQL migration.

## Before publication and staging

- [ ] Obtain approval to publish this exact SHA to a non-deploying review branch. Confirm Render settings and GitHub spending protection for the intended branch or PR event.
- [ ] Read back `main` protection and verify a PR event against the candidate. Require **Quality and grounding**, **Dependency and repository security**, **Images and PostgreSQL**, and **Chromium workflows**. Keep current checks, up-to-date branches, administrator enforcement, and force-push and deletion prevention.
- [ ] Approve exact staging Neon project/branch, DB roles, Auth tenant, Gemini project and budget, synthetic test users, and isolated storage. Confirm eligible free usage and configure the ignored local staging environment. Run only the approved bounded staging plan. [Staging readiness](STAGING_AND_RELEASE_READINESS.md)
- [ ] Verify real managed sessions, Gemini text and scanned extraction, correct variant retrieval and citations, managed object storage access and deletion, and SMTP delivery and password reset using approved test identities.
- [ ] Rehearse backups and restoration, restart and extraction lease recovery, object-cleanup retries, and rollback to an earlier artifact. Validate resource headroom and logs without including document contents or credentials.

## Before a production release

- [ ] Obtain separate release and deployment approval. Record the exact SHA, images and immutable artifact hashes, target origins and rollback version.
- [ ] Keep portfolio mode credential-free on its own service with `PUBLIC_DEMO=true` and `DEMO_MODE=true`. Keep managed Auth, live Gemini and private storage on the separate workspace.
- [ ] Recheck release health and the HTTPS walkthrough with synthetic data, including sign-out privacy, PDF source rendering, email recovery and public/private isolation.
- [ ] Preserve logs and record the release decision against the exact candidate. Leave unverified paths documented and keep the earlier hosted URLs labeled by version.

# CarProof AI portfolio walkthrough

## Start the current local build

Use Node 24.24.0 and a clean checkout with no environment file or private data.

```bash
npm ci
npm run build:portfolio
PORT=3005 npm run preview:portfolio
```

Open the [local mileage investigation](http://127.0.0.1:3005/demo?case=mileage). The [hosted sample](https://carproof-ai-demo.onrender.com/demo?case=mileage) is an earlier release. Use the local build to demonstrate this milestone.

## Three-to-five-minute recording

| Time | Show |
| --- | --- |
| 0:00–0:30 | Open the mileage case directly. Explain why a newer listing with a lower odometer reading is a seller question supported by two records. |
| 0:30–1:20 | Open the scanned invoice on page 2 for **58,000 km**. Switch to the listing on page 1 for **42,000 km**. Close the viewer and expand the dated mileage history. |
| 1:20–2:10 | Open **Maintenance Q&A**. Ask “What maintenance might be due?” and open the Swift Petrol synthetic reference. The example inspection interval is 10,000 km or 12 months, whichever comes first. Ask “When is timing belt maintenance due?” to show the missing-reference response. |
| 2:10–2:45 | Return to **Overview** and open **Service history and maintenance**. Explain that service mentions are documented observations and that the sample cannot establish a service baseline or planning deadline. |
| 2:45–3:40 | Open **Buyer Report** and read the mileage question. Preview the printable report, then show **Export investigation JSON**. The print entry calls the browser print workflow. |
| 3:40–4:30 | Discuss the bounded PDF worker, case-scoped Gemini tools, scoped pgvector retrieval and deterministic attribution. Show comparison and private cost estimates separately in a synthetic local workspace if useful. |

For an isolated credential-free workspace demonstration, run `npm run build`, `DEMO_MODE=true PUBLIC_DEMO=false npm run seed` and `DEMO_MODE=true PUBLIC_DEMO=false HOST=127.0.0.1 PORT=3004 npm start` in a disposable checkout. Open [the local demo workspace](http://127.0.0.1:3004/), select **Compare cases**, and choose two seeded cases. Seeding writes synthetic local data. This workflow uses a local demo owner and does not exercise managed sign-in. The public portfolio never exposes comparison or editable plans.

Interview points include why a dated total odometer differs from a service interval, how a quote or inspection differs from proof of replacement, why a simple document count cannot rank cars, how backend ownership protects known IDs, and why an opt-in print cost summary differs from JSON export.

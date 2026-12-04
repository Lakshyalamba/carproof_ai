# Persistence migration and data preservation

## Inventory at migration start

- No remote legacy database connection was configured. Its contents, including any non-demo records, could not be inspected; no remote legacy data was modified or deleted.
- The local JSON store contained **9 cases and 9 documents**. Six case IDs were outside the three built-in demo IDs. Rather than assume they were disposable, all records were preserved and imported into Neon.
- `data/backups/pre-postgres-store.json` preserves the original local snapshot. This directory and all source PDFs are gitignored. The live app uses PostgreSQL only; demo mode still uses the original local store.
- Existing logical owner fields, case IDs, document IDs, fact ordering, original page numbers/excerpts and original PDF paths are retained. Records without an owner are assigned the configured local owner in the database ownership column, without rewriting their payloads.
- Existing reference source IDs are preserved. Embeddings are incompatible across providers and must be regenerated with Gemini; none of the old vectors are copied or labeled verified.

## What the previous database stored

The prior MongoDB implementation used a single `workspace` document (`_id: "state"`) holding `cases` and `documents`; documents embedded ordered facts and PDF file paths. Findings were computed rather than independently persisted. Manual chunks lived in the original `passages` collection or the later dedicated evaluation collection, with vehicle metadata and provider vectors.

## Separately importing remote non-demo records

If such a database exists elsewhere, have its administrator export the workspace's `{cases:[...], documents:[...]}` as a protected local JSON file. Do not paste it or its credentials into chat. Keep this backup and the corresponding original PDFs. Resolve any existing case/document ID collision before import; the importer refuses to silently overwrite different target content.

```sh
npm run db:migrate
npm run db:import -- --file=/absolute/path/workspace-export.json
```

The importer validates facts and source relationships and runs transactionally. It inserts or verifies identical records without deleting unrelated data. Preserve ownerId values when present and select the corresponding `CASE_OWNER_ID` when reading that owner's cases. Actual authentication remains a separate deployment concern. Keep the old database and exports until an operator compares all counts, records and evidence links. For original manuals, ingest their licensed text/metadata separately and generate fresh Gemini vectors; the included ingestion command deliberately handles only the isolated synthetic evaluation dataset.

import assert from "node:assert/strict";
import { read } from "../server/store";
import { findings } from "../server/domain";
import { extract } from "../server/providers";
import { answer, search } from "../server/agent";
const s = await read();
for (const id of ["mileage", "consistent", "missing"]) {
  const c = s.cases.find((c) => c.id === id);
  assert.ok(c, "Run npm run seed first");
  const docs = s.documents.filter((d) => d.caseId === id);
  const fs = findings(docs);
  assert.equal(
    fs.some((f) => f.severity === "alert"),
    id === "mileage",
  );
  const extracted = await extract(docs[0].file);
  assert.equal(extracted[0].km, docs[0].facts[0].km);
  assert.equal(extracted[0].page, 1);
  const a = await answer(c, "What maintenance might be due?");
  assert.ok(a.citations.length);
  if (id === "missing")
    assert.equal((await search(c, "maintenance")).state, "ambiguous_variant");
  console.log(
    `PASS ${id}: extraction, findings, source citations, question answer`,
  );
}
process.exit(0);

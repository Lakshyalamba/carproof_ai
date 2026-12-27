import assert from "node:assert/strict";
import { inspectPdf } from "../server/document-extraction";
import { portfolioRequests } from "./portfolio-http";
const request = portfolioRequests(
  process.env.PORTFOLIO_BASE_URL || "http://127.0.0.1:3005",
);
const checks: string[] = [];
const get = async (p: string) => {
  const r = await request(p);
  assert.ok(r.ok, `${p}: HTTP ${r.status}`);
  return r;
};
assert.deepEqual(await (await get("/api/live")).json(), { live: true });
assert.deepEqual(await (await get("/api/ready")).json(), { ready: true });
const session = await (await get("/api/session")).json();
assert.equal(session.publicDemo, true);
assert.equal(session.user, null);
checks.push("credential-free public mode");
for (const p of ["/demo?case=mileage", "/demo/?case=mileage"]) {
  assert.match(await (await get(p)).text(), /assets\/index-/);
}
checks.push("direct links and frontend assets");
const state = await (await get("/api/cases/mileage")).json();
assert.equal(state.findings.length, 1);
assert.ok(
  state.documents.some((d: any) =>
    d.facts.some((f: any) => f.km === 58000 && f.page === 2),
  ),
);
assert.ok(
  state.documents.some((d: any) =>
    d.facts.some((f: any) => f.km === 42000 && f.page === 1),
  ),
);
const scan = await inspectPdf(
  Buffer.from(
    await (await get("/api/documents/mileage-service/file")).arrayBuffer(),
  ),
);
assert.equal(scan.length, 2);
assert.equal(scan[1].text.trim(), "");
checks.push(
  "58000 on image-only page 2 and 42000 on listing page 1 (metadata; visual check separate)",
);
const before = await (await get("/api/cases/mileage/report")).text();
for (const [p, method] of [
  ["/api/cases", "POST"],
  ["/api/cases/mileage/documents", "POST"],
  ["/api/cases/mileage/variant", "PATCH"],
  ["/api/cases/mileage/report/items/anything", "PATCH"],
  ["/api/documents/mileage-service/retry", "POST"],
  ["/api/documents/mileage-service/facts/0", "PATCH"],
])
  assert.equal(
    (
      await request(p, {
        method,
        headers: { "Content-Type": "application/json" },
        body: "{}",
      })
    ).status,
    403,
  );
const result = await (
  await request("/api/cases/mileage/questions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question: "What maintenance might be due?" }),
  })
).json();
assert.equal(result.executionMode, "demo");
assert.ok(result.references.every((r: any) => r.synthetic));
assert.equal(result.state, "answered");
for (const ref of result.references)
  assert.equal((await request(ref.url)).status, 200);
assert.equal(await (await get("/api/cases/mileage/report")).text(), before);
assert.deepEqual(await (await get("/api/cases/mileage/answers")).json(), []);
checks.push(
  "writes denied; questions transient; synthetic references resolve; report unchanged",
);
const visitor = await request("/api/cases", {
  headers: {
    Cookie: "forged-private-cookie=unused",
    "X-CarProof-User": "another-user",
  },
});
assert.deepEqual(
  (await visitor.json()).cases.map((c: any) => c.id),
  ["mileage"],
);
checks.push("second HTTP visitor starts with original sample");
for (const p of [
  "/api/cases/unknown-private",
  "/api/documents/unknown-private/file",
  "/api/cases/unknown-private/answers",
  "/.env",
  "/data/store.json",
  "/uploads/private.pdf",
])
  assert.equal((await request(p)).status, 404);
checks.push("private IDs and nonpublic files inaccessible");
console.log(
  JSON.stringify(
    { status: "PASS", mode: "public synthetic demo", checks },
    null,
    2,
  ),
);

import "dotenv/config";
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { authHttp } from "./auth-http";
const base = process.env.AUTH_EVAL_BASE_URL || "http://127.0.0.1:3004";
const origin = (
  process.env.AUTH_ALLOWED_ORIGINS || "http://127.0.0.1:3001"
).split(",")[0];
const json = (body: unknown) => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
const output: any = {
  mode: "real Neon Auth sessions + Neon application storage",
  checks: [],
};
const passed = (check: string) => {
  output.checks.push({ check, result: "PASS" });
  console.log(`PASS ${check}`);
};
try {
  const status = await (await fetch(base + "/api/status")).json();
  if (status.executionMode !== "live")
    throw Error(
      "Start the app with DEMO_MODE=false; auth evaluation never counts demo sessions.",
    );
  let accounts: any;
  try {
    accounts = JSON.parse(await readFile(".env.auth-test.json", "utf8"));
  } catch {
    accounts = {};
  }
  for (const key of ["a", "b"])
    if (!accounts[key])
      accounts[key] = {
        email: `carproof-${key}-${Date.now()}@example.test`,
        password: randomBytes(32).toString("base64url"),
        name: `Synthetic buyer ${key.toUpperCase()}`,
      };
  await writeFile(".env.auth-test.json", JSON.stringify(accounts), {
    mode: 0o600,
  });
  const a = authHttp(base),
    b = authHttp(base);
  for (const [client, key] of [
    [a, "a"],
    [b, "b"],
  ] as const) {
    try {
      await client.signIn(accounts[key].email, accounts[key].password);
    } catch {
      const r = await client.fetch(
        "/api/auth/sign-up/email",
        json(accounts[key]),
      );
      assert.equal(r.status, 200, "Synthetic account registration failed");
    }
  }
  for (const client of [a, b]) {
    const session = await (await client.fetch("/api/session")).json();
    assert.ok(session.user?.id);
  }
  passed("two real managed sessions established");
  const ua = await (await a.fetch("/api/session")).json(),
    ub = await (await b.fetch("/api/session")).json();
  assert.notEqual(ua.user.id, ub.user.id);
  const c = await (
    await a.fetch(
      "/api/cases",
      json({
        name: `Synthetic private beta A ${Date.now()}`,
        make: "Maruti Suzuki",
        model: "Swift",
        year: 2019,
        variant: "Petrol",
        ownerId: `user:${ub.user.id}`,
      }),
    )
  ).json();
  assert.equal(c.ownerId, `user:${ua.user.id}`);
  const form = new FormData();
  form.append("kind", "listing");
  form.append(
    "file",
    new Blob([await readFile("uploads/scan-fixtures/newer-listing.pdf")], {
      type: "application/pdf",
    }),
    "synthetic-listing.pdf",
  );
  const uploaded = await a.fetch(`/api/cases/${c.id}/documents`, {
    method: "POST",
    body: form,
  });
  assert.equal(uploaded.status, 202);
  const doc = await uploaded.json();
  let state: any;
  const deadline = Date.now() + 180000;
  do {
    state = await (await a.fetch(`/api/cases/${c.id}`)).json();
    const d = state.documents.find((d: any) => d.id === doc.id);
    if (d.status === "failed")
      throw Error("Synthetic extraction failed; no provider payload logged");
    if (["ready", "review"].includes(d.status)) break;
    await new Promise((r) => setTimeout(r, 500));
  } while (Date.now() < deadline);
  const ready = state.documents.find((d: any) => d.id === doc.id);
  assert.ok(ready.facts.some((f: any) => f.km === 42000 && f.page === 1));
  const pdf = await a.fetch(`/api/documents/${doc.id}/file`);
  assert.equal(pdf.status, 200);
  assert.equal(
    Buffer.from(await pdf.arrayBuffer())
      .subarray(0, 5)
      .toString(),
    "%PDF-",
  );
  const report = await (await a.fetch(`/api/cases/${c.id}/report`)).json(),
    item = report.items[0];
  const progress = {
    fingerprint: item.fingerprint,
    addressed: true,
    note: "Synthetic private A note; must not appear in B or print.",
  };
  assert.equal(
    (
      await a.fetch(`/api/cases/${c.id}/report/items/${item.id}`, {
        ...json(progress),
        method: "PATCH",
      })
    ).status,
    200,
  );
  passed(
    "A creates own case, live extracts synthetic upload, reads original citation and saves note",
  );
  const answerResponse = await a.fetch(
    `/api/cases/${c.id}/questions`,
    json({
      question:
        "What is the engine oil service interval for this Petrol vehicle? Cite the uploaded listing evidence and the matching maintenance reference.",
    }),
  );
  assert.equal(answerResponse.status, 200);
  const answer = await answerResponse.json();
  output.maintenance = {
    state: answer.state,
    providerStatus: answer.trace?.providerStatus,
    grounding: answer.trace?.groundingFailure,
  };
  output.maintenance.result =
    answer.state === "answered" && answer.references.length ? "PASS" : "FAIL";
  assert.equal(
    (await a.fetch(`/api/cases/${c.id}/answers/${answer.requestId}`)).status,
    200,
  );
  const referenceUrl =
    answer.references[0]?.url ||
    `/api/cases/${c.id}/answers/${answer.requestId}/references/unavailable`;
  if (answer.references.length)
    assert.equal((await a.fetch(referenceUrl)).status, 200);
  passed(
    "A saved Q&A record is accessible; provider grounding is reported separately",
  );
  const privateReport = await (
    await a.fetch(`/api/cases/${c.id}/report`)
  ).json();
  const reportRef =
    privateReport.items.flatMap((i: any) => i.references)[0]?.url ||
    `/api/cases/${c.id}/report/references/unavailable?version=${privateReport.version}`;
  const paths = [
    `/api/cases/${c.id}`,
    `/api/documents/${doc.id}/file`,
    `/api/cases/${c.id}/report`,
    `/api/cases/${c.id}/answers`,
    `/api/cases/${c.id}/answers/${answer.requestId}`,
    referenceUrl,
    reportRef,
  ];
  for (const path of paths) {
    assert.equal(
      (await b.fetch(path)).status,
      404,
      `B read must be rejected: ${path}`,
    );
    assert.equal(
      (await fetch(base + path)).status,
      401,
      "Unauthenticated read must be 401",
    );
  }
  const writes = [
    { path: `/api/documents/${doc.id}/retry`, body: {} },
    {
      path: `/api/documents/${doc.id}/facts/0`,
      body: ready.facts[0],
      method: "PATCH",
    },
    {
      path: `/api/cases/${c.id}/variant`,
      body: { variant: "Diesel" },
      method: "PATCH",
    },
    {
      path: `/api/cases/${c.id}/questions`,
      body: { question: "private evidence" },
    },
    {
      path: `/api/cases/${c.id}/report/items/${item.id}`,
      body: progress,
      method: "PATCH",
    },
  ];
  for (const w of writes) {
    assert.equal(
      (await b.fetch(w.path, { ...json(w.body), method: w.method || "POST" }))
        .status,
      404,
    );
    assert.equal(
      (
        await fetch(base + w.path, {
          ...json(w.body),
          method: w.method || "POST",
          headers: { Origin: origin, "Content-Type": "application/json" },
        })
      ).status,
      401,
    );
  }
  const deniedUpload = new FormData();
  deniedUpload.append("kind", "listing");
  assert.equal(
    (
      await b.fetch(`/api/cases/${c.id}/documents`, {
        method: "POST",
        body: deniedUpload,
      })
    ).status,
    404,
  );
  const bc = await (await b.fetch("/api/cases")).json();
  assert.ok(!bc.cases.some((x: any) => x.id === c.id));
  assert.ok(bc.cases.every((x: any) => x.ownerId === `user:${ub.user.id}`));
  assert.equal(
    (await fetch(base + "/api/cases", { headers: { "X-User-Id": ua.user.id } }))
      .status,
    401,
  );
  assert.equal(
    (
      await fetch(base + "/api/cases", {
        ...json({}),
        headers: {
          Cookie: a.cookie(),
          Origin: "https://untrusted.example",
          "Content-Type": "application/json",
        },
      })
    ).status,
    403,
  );
  passed(
    "B and unauthenticated callers cannot read, upload, retry, modify, query, or read answers/notes/citations from A",
  );
  const replay = a.cookie();
  assert.equal((await a.fetch("/api/auth/sign-out", json({}))).status, 200);
  assert.equal(
    (await fetch(base + "/api/cases", { headers: { Cookie: replay } })).status,
    401,
    "Signed-out session replay must be denied upstream",
  );
  await a.signIn(accounts.a.email, accounts.a.password);
  const restored = await (await a.fetch(`/api/cases/${c.id}/report`)).json();
  assert.equal(
    restored.items.find((i: any) => i.id === item.id).note,
    progress.note,
  );
  assert.equal(
    restored.items.find((i: any) => i.id === item.id).addressed,
    true,
  );
  passed(
    "sign-out revokes old session; sign-in restores A case and private note",
  );
  accounts.lastCaseId = c.id;
  accounts.lastDocumentId = doc.id;
  accounts.lastAnswerId = answer.requestId;
  await writeFile(".env.auth-test.json", JSON.stringify(accounts), {
    mode: 0o600,
  });
  await a.fetch("/api/auth/sign-out", json({}));
  await b.fetch("/api/auth/sign-out", json({}));
  output.authStatus = "PASS";
  output.status = output.maintenance.result === "PASS" ? "PASS" : "PARTIAL";
  console.log(JSON.stringify(output, null, 2));
  if (output.status !== "PASS") process.exitCode = 1;
} catch (error) {
  output.status = "FAIL";
  output.error = (error as Error).message.startsWith("Start the app")
    ? (error as Error).message
    : "Authentication, extraction, generation or isolation check failed; no credentials or document content logged.";
  console.log(JSON.stringify(output, null, 2));
  process.exitCode = 1;
}

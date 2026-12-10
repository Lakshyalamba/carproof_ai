import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import {
  storePdf,
  readPdf,
  removeUncommittedPdf,
  MAX_PDF_BYTES,
} from "./document-storage";
import { inWorkspace } from "./workspace";

test("private S3 originals round-trip without local files, isolate owner keys and reject foreign buckets", async () => {
  const keys = [
    "DEMO_MODE",
    "PDF_STORAGE",
    "PDF_STORAGE_BUCKET",
    "AWS_ENDPOINT_URL_S3",
    "AWS_ACCESS_KEY_ID",
    "AWS_SECRET_ACCESS_KEY",
    "AWS_REGION",
  ];
  const old = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const objects = new Map<string, Buffer>();
  const server = createServer(async (req, res) => {
    if (req.method === "PUT") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      objects.set(
        new URL(req.url!, "http://test").pathname,
        Buffer.concat(chunks),
      );
      res.end();
    } else if (req.method === "DELETE") {
      objects.delete(new URL(req.url!, "http://test").pathname);
      res.statusCode = 204;
      res.end();
    } else if (objects.has(new URL(req.url!, "http://test").pathname))
      res.end(objects.get(new URL(req.url!, "http://test").pathname)!);
    else {
      res.statusCode = 404;
      res.end();
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  Object.assign(process.env, {
    DEMO_MODE: "false",
    PDF_STORAGE: "s3",
    PDF_STORAGE_BUCKET: "private-test",
    AWS_ENDPOINT_URL_S3: `http://127.0.0.1:${address.port}`,
    AWS_ACCESS_KEY_ID: "synthetic",
    AWS_SECRET_ACCESS_KEY: "synthetic",
    AWS_REGION: "us-east-1",
  });
  try {
    const bytes = Buffer.from("%PDF-synthetic-original");
    const a = await inWorkspace("user:a", () =>
      storePdf(bytes, "nonexistent-local-file"),
    );
    const b = await inWorkspace("user:b", () =>
      storePdf(bytes, "nonexistent-local-file"),
    );
    assert.notEqual(a.split("/")[3], b.split("/")[3]);
    assert.deepEqual(await readPdf(a), bytes);
    await assert.rejects(
      readPdf(a.replace("private-test", "foreign")),
      /temporarily unavailable/,
    );
    await assert.rejects(
      storePdf(Buffer.alloc(MAX_PDF_BYTES + 1), "unused"),
      /limit/,
    );
    await removeUncommittedPdf(a);
    await assert.rejects(readPdf(a), /temporarily unavailable/);
    assert.equal(objects.size, 1);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
    for (const key of keys)
      if (old[key] === undefined) delete process.env[key];
      else process.env[key] = old[key];
  }
});

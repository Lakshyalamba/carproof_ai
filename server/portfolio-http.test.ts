import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { test } from "node:test";
import { portfolioRequests } from "../scripts/portfolio-http";

test("portfolio evaluation accepts loopback HTTP and HTTPS origins without credentials", () => {
  assert.doesNotThrow(() => portfolioRequests("http://127.0.0.1:3456"));
  assert.doesNotThrow(() =>
    portfolioRequests("https://portfolio.example.test"),
  );
  for (const base of [
    "http://portfolio.example.test",
    "http://127.0.0.1.example.test",
    "http://127.0.0.1:3456/path",
    "https://name:password@portfolio.example.test",
  ])
    assert.throws(
      () => portfolioRequests(base),
      /credential-free HTTPS origin/,
    );

  const request = portfolioRequests("http://127.0.0.1:3456");
  for (const path of ["//example.test/elsewhere", "/\\example.test/elsewhere"])
    assert.throws(() => request(path), /configured origin/);
});

test("portfolio requests reject a redirect before reaching another listener", async () => {
  let requests = 0;
  const receiver = createServer((_req, res) => {
    requests++;
    res.end();
  }).listen(0, "127.0.0.1");
  await once(receiver, "listening");
  const destination = receiver.address();
  assert.ok(destination && typeof destination === "object");
  const source = createServer((_req, res) => {
    res.writeHead(307, { location: `http://127.0.0.1:${destination.port}/` });
    res.end();
  }).listen(0, "127.0.0.1");
  try {
    await once(source, "listening");
    const address = source.address();
    assert.ok(address && typeof address === "object");
    const request = portfolioRequests(`http://127.0.0.1:${address.port}`);
    await assert.rejects(request("/api/ready", { method: "POST", body: "{}" }));
    assert.equal(requests, 0);
  } finally {
    await Promise.all(
      [source, receiver].map(
        (server) =>
          new Promise<void>((resolve, reject) =>
            server.close((error) => (error ? reject(error) : resolve())),
          ),
      ),
    );
  }
});

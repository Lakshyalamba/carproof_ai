import { test } from "node:test";
import assert from "node:assert/strict";
import { recoveryBody, recoveryResult } from "./password-recovery";
import { resetLink, PasswordRecovery } from "../client/src/PasswordRecovery";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
test("reset requests do not disclose account existence or SMTP delivery failures", () => {
  const expected = recoveryResult("request-password-reset", 200);
  for (const status of [400, 401, 403, 404, 429, 500, 503])
    assert.deepEqual(
      recoveryResult("request-password-reset", status),
      expected,
    );
  assert.deepEqual(recoveryResult("forget-password/email-otp", 404), expected);
  assert.match(expected.body.message!, /If an account exists/);
});
test("recovery bodies validate credentials and force the trusted callback", () => {
  assert.deepEqual(
    recoveryBody(
      "request-password-reset",
      {
        email: " synthetic@example.invalid ",
        redirectTo: "https://attacker.invalid",
      },
      "https://carproof.example",
    ),
    {
      email: "synthetic@example.invalid",
      redirectTo: "https://carproof.example/?auth=reset-password",
    },
  );
  for (const [path, body] of [
    ["request-password-reset", { email: "bad" }],
    ["reset-password", { token: "", newPassword: "long-password" }],
    ["reset-password", { token: "valid", newPassword: "short" }],
    [
      "email-otp/reset-password",
      { email: "a@example.invalid", otp: "script", password: "long-password" },
    ],
  ] as const)
    assert.throws(() => recoveryBody(path, body, "https://carproof.example"));
  assert.deepEqual(
    recoveryBody(
      "reset-password",
      { token: "valid", newPassword: "long-password" },
      "https://carproof.example",
    ),
    { token: "valid", newPassword: "long-password" },
  );
});
test("expired and invalid reset links receive an actionable error, success stays token-free", () => {
  assert.equal(recoveryResult("reset-password", 401).status, 400);
  assert.match(
    recoveryResult("reset-password", 400).body.error!,
    /invalid or expired/,
  );
  assert.deepEqual(recoveryResult("email-otp/reset-password", 200), {
    status: 200,
    body: { success: true },
  });
  assert.equal(recoveryResult("reset-password", 503).status, 503);
  assert.equal(resetLink("?unrelated=yes"), null);
  assert.equal(
    resetLink("?auth=reset-password&error=INVALID_TOKEN")?.invalid,
    true,
  );
  assert.equal(
    resetLink("?auth=reset-password&token=synthetic-token")?.token,
    "synthetic-token",
  );
});
test("recovery screens reuse the auth layout with accessible request, reset and expired states", () => {
  const render = (link: ReturnType<typeof resetLink>) =>
    renderToStaticMarkup(
      React.createElement(PasswordRecovery, { link, close: () => {} }),
    );
  assert.match(render(null), /auth-screen/);
  assert.match(render(null), /If an account exists|if an account exists/);
  assert.match(
    render(resetLink("?auth=reset-password&token=synthetic")),
    /Choose a new password/,
  );
  assert.match(
    render(resetLink("?auth=reset-password&error=INVALID_TOKEN")),
    /invalid or expired/,
  );
  assert.doesNotMatch(
    render(resetLink("?auth=reset-password&token=secret-reset-token")),
    /secret-reset-token/,
  );
});

import { useEffect, useState } from "react";
import { api } from "./request";
export function resetLink(search: string) {
  const params = new URLSearchParams(search);
  if (params.get("auth") !== "reset-password") return null;
  const token = params.get("token");
  return {
    token: token && token.length <= 512 ? token : "",
    invalid: !!params.get("error") || !token || token.length > 512,
  };
}
export function PasswordRecovery({
  link,
  close,
}: {
  link?: ReturnType<typeof resetLink>;
  close: () => void;
}) {
  const [step, setStep] = useState(
    link?.invalid ? "invalid" : link?.token ? "reset" : "request",
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [email, setEmail] = useState(""),
    [code, setCode] = useState(false);
  useEffect(() => {
    if (link) window.history.replaceState(null, "", "/?auth=reset-password");
  }, [link]);
  const back = () => {
    window.history.replaceState(null, "", "/");
    close();
  };
  return (
    <main className="auth-screen">
      <div className="card">
        <a className="brand" href="/">
          CarProof<span>AI</span>
        </a>
        <p className="eyebrow">YOUR PRIVATE WORKSPACE</p>
        <h1>
          {step === "success"
            ? "Password changed"
            : step === "sent"
              ? "Check your email"
              : step === "invalid"
                ? "Request a new reset link"
                : step === "reset"
                  ? "Choose a new password"
                  : "Reset your password"}
        </h1>
        {error && <p role="alert">{error}</p>}
        {step === "invalid" && (
          <>
            <p>
              This reset link is invalid or expired. Request a new email to
              continue.
            </p>
            <button
              onClick={() => {
                setStep("request");
                setError("");
              }}
            >
              Request reset email
            </button>
          </>
        )}
        {step === "success" && (
          <p role="status">
            Your password was changed. Sign in with your new password to return
            to your workspace.
          </p>
        )}
        {step === "sent" && (
          <>
            <p role="status">
              If an account exists for that email, password reset instructions
              will arrive shortly. Check your spam folder too.
            </p>
            <button className="secondary" onClick={() => setStep("request")}>
              Request another email
            </button>
          </>
        )}
        {step === "request" && (
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              setBusy(true);
              setError("");
              try {
                await api(
                  code
                    ? "/auth/forget-password/email-otp"
                    : "/auth/request-password-reset",
                  {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ email }),
                  },
                );
                setStep(code ? "reset" : "sent");
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <p>We’ll send instructions if an account exists for this email.</p>
            <label>
              Email
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                required
                maxLength={254}
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={code}
                onChange={(e) => setCode(e.target.checked)}
              />{" "}
              Use an email verification code instead of a link
            </label>
            <button disabled={busy}>
              {busy ? "Please wait…" : "Send reset email"}
            </button>
          </form>
        )}
        {step === "reset" && (
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              setError("");
              const values = new FormData(event.currentTarget);
              if (values.get("password") !== values.get("confirm")) {
                setError("The passwords do not match.");
                return;
              }
              setBusy(true);
              try {
                await api(
                  code
                    ? "/auth/email-otp/reset-password"
                    : "/auth/reset-password",
                  {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(
                      code
                        ? {
                            email,
                            otp: values.get("otp"),
                            password: values.get("password"),
                          }
                        : {
                            token: link?.token,
                            newPassword: values.get("password"),
                          },
                    ),
                  },
                );
                window.history.replaceState(null, "", "/");
                setStep("success");
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {code && (
              <>
                <p>
                  If an account exists, enter the reset code from your email.
                </p>
                <label>
                  Reset code
                  <input
                    name="otp"
                    autoComplete="one-time-code"
                    inputMode="numeric"
                    pattern="[0-9]{6,10}"
                    required
                  />
                </label>
              </>
            )}
            <label>
              New password
              <input
                type="password"
                name="password"
                autoComplete="new-password"
                minLength={8}
                maxLength={128}
                required
              />
            </label>
            <label>
              Confirm new password
              <input
                type="password"
                name="confirm"
                autoComplete="new-password"
                minLength={8}
                maxLength={128}
                required
              />
            </label>
            <button disabled={busy}>
              {busy ? "Changing password…" : "Change password"}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => {
                setStep("request");
                setError("");
              }}
            >
              Request a new reset email
            </button>
          </form>
        )}
        <button className="secondary" disabled={busy} onClick={back}>
          Back to sign in
        </button>
      </div>
    </main>
  );
}

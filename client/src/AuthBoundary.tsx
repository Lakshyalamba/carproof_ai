import { PasswordRecovery, resetLink } from "./PasswordRecovery";
import React, { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { api, invalidateRequests, expectUser } from "./request";
type Session = {
  mode: "demo" | "live";
  publicDemo?: boolean;
  user: {
    id: string;
    name: string;
    email: string;
    emailVerified: boolean;
  } | null;
  configured: boolean;
};
export function AuthBoundary({
  children,
}: {
  children: (session: Session, signOut: () => void) => React.ReactNode;
}) {
  const [link, setLink] = useState(() => resetLink(window.location.search));
  const [recovering, setRecovering] = useState(!!link);
  const [session, setSession] = useState<Session | null>(null),
    [error, setError] = useState(""),
    [checking, setChecking] = useState(true),
    [signUp, setSignUp] = useState(false),
    [busy, setBusy] = useState(false);
  const current = useRef<Session | null>(null),
    generation = useRef(0),
    logoutPending = useRef(false),
    channel = useRef<BroadcastChannel | null>(null);
  function clear() {
    generation.current++;
    invalidateRequests();
    current.current = null;
    expectUser(null);
    flushSync(() => {
      setSession(null);
      setChecking(true);
    });
  }
  async function check(clearFirst = false) {
    if (logoutPending.current) return;
    if (clearFirst) clear();
    const g = generation.current;
    try {
      const response = await fetch("/api/session", {
        credentials: "same-origin",
        cache: "no-store",
      });
      const result = await response.json();
      if (g !== generation.current) return;
      if (!response.ok) throw Error(result.error || "Unable to check sign-in");
      if (current.current?.user?.id !== result.user?.id) invalidateRequests();
      current.current = result;
      expectUser(result.user?.id || null);
      setSession(result);
      setError("");
    } catch (e) {
      if (g !== generation.current) return;
      current.current = null;
      expectUser(null);
      setSession(null);
      setError((e as Error).message);
    } finally {
      if (g === generation.current) setChecking(false);
    }
  }
  async function signOut() {
    logoutPending.current = true;
    setSignUp(false);
    clear();
    window.history.replaceState(null, "", "/");
    setError("");
    try {
      await api("/auth/sign-out", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      logoutPending.current = false;
      channel.current?.postMessage("session-changed");
      await check();
    } catch {
      setChecking(false);
      setError(
        "Sign-out could not reach the server. Retry sign-out before sharing this device.",
      );
    }
  }
  useEffect(() => {
    void check();
    const hidden = () => {
      clear();
    };
    const shown = () => void check(true);
    const invalid = () => {
      clear();
      setChecking(false);
      setError(
        "Your session has ended. Sign in again to return to your private workspace.",
      );
      setSession({ mode: "live", user: null, configured: true });
    };
    window.addEventListener("pagehide", hidden);
    window.addEventListener("pageshow", shown);
    window.addEventListener("session-invalid", invalid);
    channel.current = new BroadcastChannel("carproof-session");
    channel.current.onmessage = () => void check(true);
    const timer = setInterval(() => void check(), 60000);
    return () => {
      generation.current++;
      window.removeEventListener("pagehide", hidden);
      window.removeEventListener("pageshow", shown);
      window.removeEventListener("session-invalid", invalid);
      channel.current?.close();
      clearInterval(timer);
    };
  }, []);
  if (recovering)
    return (
      <PasswordRecovery
        link={link}
        close={() => {
          setLink(null);
          setRecovering(false);
          void check(true);
        }}
      />
    );
  if (checking)
    return (
      <main className="auth-screen">
        <div className="session-card">
          <a className="brand" href="/">
            CarProof<span>AI</span>
          </a>
          <h1>Opening your workspace</h1>
          <p className="loading" role="status">
            Checking your secure session…
          </p>
        </div>
      </main>
    );
  if (session?.mode === "demo" || session?.user)
    return (
      <React.Fragment key={session.user?.id || "demo"}>
        {children(session, () => void signOut())}
      </React.Fragment>
    );
  return (
    <main className="auth-screen">
      <div className="card">
        <a className="brand" href="/">
          CarProof<span>AI</span>
        </a>
        <p className="eyebrow">YOUR PRIVATE WORKSPACE</p>
        <h1>{signUp ? "Create an account" : "Sign in"}</h1>
        <p>
          Your car’s records, open questions and next steps. All in one private
          workspace.
        </p>
        {error && <p role="alert">{error}</p>}
        {logoutPending.current ? (
          <button onClick={() => void signOut()}>Retry sign-out</button>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const values = Object.fromEntries(
                new FormData(event.currentTarget),
              );
              setBusy(true);
              setError("");
              void api(signUp ? "/auth/sign-up/email" : "/auth/sign-in/email", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(values),
              })
                .then(async () => {
                  channel.current?.postMessage("session-changed");
                  await check(true);
                })
                .catch((e: Error) => setError(e.message))
                .finally(() => setBusy(false));
            }}
          >
            {signUp && (
              <label>
                Name
                <input
                  name="name"
                  aria-label="Name"
                  autoComplete="name"
                  required
                  maxLength={100}
                />
              </label>
            )}
            <label>
              Email
              <input
                name="email"
                type="email"
                aria-label="Email"
                autoComplete="username"
                required
              />
            </label>
            <label>
              Password
              <input
                name="password"
                type="password"
                aria-label="Password"
                autoComplete={signUp ? "new-password" : "current-password"}
                minLength={8}
                maxLength={128}
                required
              />
            </label>
            <button disabled={busy}>
              {busy ? "Please wait…" : signUp ? "Create account" : "Sign in"}
            </button>
          </form>
        )}
        {!signUp && (
          <button
            className="secondary"
            disabled={busy}
            onClick={() => {
              setError("");
              setRecovering(true);
            }}
          >
            Forgot password?
          </button>
        )}
        <button
          className="secondary"
          disabled={busy}
          onClick={() => {
            setSignUp(!signUp);
            setError("");
          }}
        >
          {signUp ? "Already have an account? Sign in" : "Create an account"}
        </button>
        <button className="secondary" onClick={() => void check(true)}>
          Check session again
        </button>
        <p className="muted">
          The credential-free synthetic demo is a separate server mode; live
          sign-in never opens demo cases.
        </p>
      </div>
    </main>
  );
}

export function VerifyEmail({
  email,
  verified,
}: {
  email: string;
  verified: boolean;
}) {
  const [sent, setSent] = useState(false),
    [done, setDone] = useState(verified),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  if (done) return null;
  return (
    <details className="no-print verify-email">
      <summary>Verify email before claiming legacy cases</summary>
      <p>
        Only a verified email account can receive explicitly selected legacy
        cases.
      </p>
      {!sent ? (
        <button
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void api("/auth/email-otp/send-verification-otp", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ email, type: "email-verification" }),
            })
              .then(() => {
                setSent(true);
                setMessage("Verification code sent.");
              })
              .catch((e: Error) => setMessage(e.message))
              .finally(() => setBusy(false));
          }}
        >
          Send verification code
        </button>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const otp = new FormData(event.currentTarget).get("otp");
            setBusy(true);
            void api("/auth/email-otp/verify-email", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ email, otp }),
            })
              .then(() => {
                setDone(true);
                setMessage("Email verified.");
              })
              .catch((e: Error) => setMessage(e.message))
              .finally(() => setBusy(false));
          }}
        >
          <label>
            Verification code
            <input
              name="otp"
              autoComplete="one-time-code"
              aria-label="Verification code"
              required
              minLength={6}
              maxLength={10}
            />
          </label>
          <button disabled={busy}>Verify email</button>
        </form>
      )}
      <p role="status">{message}</p>
    </details>
  );
}

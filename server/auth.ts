import {
  recoveryPaths,
  recoveryBody,
  recoveryResult,
  isResetRequest,
} from "./password-recovery";
import { publicDemo } from "./portfolio";
import type { Request, Response, NextFunction, Express } from "express";
import {
  createAuthServer,
  handleAuthProxyRequest,
  serializeSetCookie,
  extractNeonAuthCookies,
  type RequestContext,
} from "@neon/auth/server";
import { inWorkspace } from "./workspace";
export type AuthProxy = typeof handleAuthProxyRequest;
export type AuthUser = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
};
export type SessionVerifier = (
  req: Request,
  res: Response,
) => Promise<AuthUser | null>;
export const authConfigured = () =>
  !!process.env.NEON_AUTH_BASE_URL &&
  (process.env.NEON_AUTH_COOKIE_SECRET?.length || 0) >= 32;
const allowedOrigins = () =>
  new Set(
    (
      process.env.AUTH_ALLOWED_ORIGINS ||
      "http://127.0.0.1:3001,http://127.0.0.1:5173,http://localhost:3001,http://localhost:5173"
    )
      .split(",")
      .map((s) => s.trim()),
  );
function origin(req: Request) {
  return req.get("origin") || [...allowedOrigins()][0];
}
function config() {
  return {
    baseUrl: process.env.NEON_AUTH_BASE_URL!,
    cookieSecret: process.env.NEON_AUTH_COOKIE_SECRET!,
    sessionDataTtl: 1,
    sameSite: "lax" as const,
    log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
  };
}
export const verifySession: SessionVerifier = async (req, res) => {
  if (!authConfigured())
    throw Object.assign(
      Error(
        "Live sign-in is not configured. Set NEON_AUTH_BASE_URL and NEON_AUTH_COOKIE_SECRET locally.",
      ),
      { status: 503 },
    );
  if (!extractNeonAuthCookies(req.headers.cookie || "")) return null;
  const context: RequestContext = {
    getCookies: () => extractNeonAuthCookies(req.headers.cookie || ""),
    setCookie: (name, value, options) => {
      res.append("Set-Cookie", serializeSetCookie({ name, value, ...options }));
    },
    getHeader: (name) => req.get(name) || null,
    getOrigin: () => origin(req),
    getFramework: () => "express",
  };
  const auth = createAuthServer({ ...config(), context: () => context });
  // Toolkit 0.8 accepts the literal query string to bypass signed-cookie caching.
  // Every private API request must validate the current upstream session.
  const { data, error } = await auth.getSession({
    query: { disableCookieCache: "true" },
  } as any);
  if (error && [401, 403].includes(error.status)) return null;
  if (error)
    throw Object.assign(
      Error("Sign-in service temporarily unavailable. Please retry."),
      { status: 503 },
    );
  const user = data?.user;
  return user?.id
    ? {
        id: user.id,
        name: user.name,
        email: user.email,
        emailVerified: user.emailVerified,
      }
    : null;
};
export function csrf(req: Request, res: Response, next: NextFunction) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  if (!req.get("origin") || !allowedOrigins().has(req.get("origin")!)) {
    res.status(403).json({ error: "Request origin is not allowed" });
    return;
  }
  next();
}
export function installAuth(
  app: Express,
  isDemo: boolean,
  verify: SessionVerifier = verifySession,
  proxy: AuthProxy = handleAuthProxyRequest,
) {
  app.use("/api", (_req, res, next) => {
    res.set("Cache-Control", "no-store, private").set("Pragma", "no-cache");
    next();
  });
  app.get("/api/session", async (req, res) => {
    if (isDemo) {
      res.json({ mode: "demo", publicDemo, user: null, configured: true });
      return;
    }
    const user = await verify(req, res);
    res.json({ mode: "live", user, configured: authConfigured() });
  });
  const allowedPaths = new Set([
    "sign-in/email",
    "sign-up/email",
    "sign-out",
    "email-otp/send-verification-otp",
    "email-otp/verify-email",
    "forget-password/email-otp",
    "email-otp/reset-password",
    ...recoveryPaths,
  ]);
  const attempts = new Map<string, { count: number; until: number }>();
  app.post("/api/auth/*path", csrf, async (req, res) => {
    if (isDemo) {
      res
        .status(400)
        .json({ error: "Demo mode uses synthetic data without sign-in" });
      return;
    }
    if (!authConfigured()) {
      res.status(503).json({
        error:
          "Configure NEON_AUTH_BASE_URL and NEON_AUTH_COOKIE_SECRET locally",
      });
      return;
    }
    const path = req.path.replace(/^\/api\/auth\//, "");
    if (!allowedPaths.has(path)) {
      res.sendStatus(404);
      return;
    }
    const key = req.ip || "local",
      now = Date.now();
    for (const [k, v] of attempts) if (v.until < now) attempts.delete(k);
    const attempt = attempts.get(key) || { count: 0, until: now + 60000 };
    attempt.count++;
    attempts.set(key, attempt);
    if (attempt.count > 20) {
      res
        .status(429)
        .json({ error: "Too many sign-in attempts. Wait a minute and retry." });
      return;
    }
    if (attempts.size > 1000) attempts.delete(attempts.keys().next().value!);
    let requestBody = req.body;
    if (recoveryPaths.has(path)) {
      try {
        requestBody = recoveryBody(path, req.body, origin(req));
      } catch {
        res
          .status(400)
          .json({
            error:
              "Enter a valid email, reset code or link, and a password of 8–128 characters.",
          });
        return;
      }
    }
    const headers = new Headers();
    for (const name of ["content-type", "cookie", "origin", "user-agent"]) {
      const v = req.get(name);
      if (v) headers.set(name, v);
    }
    try {
      const response = await proxy({
        ...config(),
        request: new globalThis.Request(new URL(req.originalUrl, origin(req)), {
          method: req.method,
          headers,
          body: JSON.stringify(requestBody),
        }),
        path,
      });
      for (const cookie of response.headers.getSetCookie())
        res.append("Set-Cookie", cookie);
      if (recoveryPaths.has(path)) {
        const result = recoveryResult(path, response.status);
        res.status(result.status).json(result.body);
        return;
      }
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        res.status(response.status).json({
          error:
            response.status === 401
              ? "Invalid email or password."
              : response.status === 403
                ? "Verify your email before signing in."
                : response.status === 429
                  ? "Too many attempts. Please retry later."
                  : "Sign-in request could not be completed. Check the details and retry.",
        });
        return;
      }
      // Upstream token/session values stay in HTTP-only cookies, never response JSON.
      res.json({ success: true, verificationRequired: !body?.user });
    } catch {
      if (isResetRequest(path)) {
        const result = recoveryResult(path, 503);
        res.status(result.status).json(result.body);
        return;
      }
      res.status(503).json({
        error: "Sign-in service temporarily unavailable. Please retry.",
      });
    }
  });
  app.use("/api", async (req, res, next) => {
    if (req.path === "/status") return next();
    if (isDemo) return inWorkspace("local", () => next());
    const user = await verify(req, res);
    if (!user) {
      res.status(401).json({ error: "Sign in to access this workspace" });
      return;
    }
    res.set("X-CarProof-User", user.id);
    return inWorkspace(`user:${user.id}`, () => csrf(req, res, next));
  });
}

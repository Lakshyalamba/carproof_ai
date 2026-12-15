import { z } from "zod";
export const recoveryPaths = new Set([
  "request-password-reset",
  "reset-password",
  "forget-password/email-otp",
  "email-otp/reset-password",
]);
export const isResetRequest = (path: string) =>
  path === "request-password-reset" || path === "forget-password/email-otp";
const email = z.string().trim().email().max(254);
const password = z.string().min(8).max(128);
export function recoveryBody(path: string, input: unknown, origin: string) {
  if (isResetRequest(path)) {
    const body = z.object({ email }).parse(input);
    return path === "request-password-reset"
      ? { ...body, redirectTo: `${origin}/?auth=reset-password` }
      : body;
  }
  if (path === "reset-password")
    return z
      .object({ token: z.string().min(1).max(512), newPassword: password })
      .parse(input);
  return z
    .object({ email, otp: z.string().regex(/^\d{6,10}$/), password })
    .parse(input);
}
export function recoveryResult(path: string, status: number) {
  // SMTP errors and unknown-account responses must have the same public shape.
  // Local rate limiting and service connectivity errors are handled separately.
  if (isResetRequest(path))
    return {
      status: 200,
      body: {
        success: true,
        message:
          "If an account exists for that email, password reset instructions will arrive shortly.",
      },
    };
  if (status >= 200 && status < 300)
    return { status: 200, body: { success: true } };
  if (status === 429)
    return {
      status: 429,
      body: {
        error:
          "Too many attempts. Wait a minute and request a new reset email.",
      },
    };
  if (status >= 500)
    return {
      status: 503,
      body: {
        error: "Password service temporarily unavailable. Please retry.",
      },
    };
  return {
    status: 400,
    body: {
      error:
        "This reset link or code is invalid or expired. Request a new reset email.",
    },
  };
}

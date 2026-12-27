let epoch = 0;
let expectedUser: string | null = null;
export function expectUser(user: string | null) {
  expectedUser = user;
}
export function invalidateRequests() {
  epoch++;
}
// Shared same-origin request path for JSON and private document bytes.
export async function request(url: string, options?: RequestInit) {
  const started = epoch;
  const response = await fetch("/api" + url, {
    credentials: "same-origin",
    ...options,
  });
  if (started !== epoch) throw Error("Session changed; retry this request");
  if (
    expectedUser &&
    response.headers.get("X-CarProof-User") &&
    response.headers.get("X-CarProof-User") !== expectedUser
  ) {
    window.dispatchEvent(new Event("session-invalid"));
    throw Error("Workspace session changed");
  }
  if (response.status === 401)
    window.dispatchEvent(new Event("session-invalid"));
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const retryAfter =
      response.status === 429 ? Number(response.headers.get("Retry-After")) : 0;
    const retryMessage =
      Number.isFinite(retryAfter) && retryAfter > 0
        ? ` Try again in ${Math.ceil(retryAfter / 60)} minute${retryAfter > 60 ? "s" : ""}.`
        : "";
    throw Error(
      (typeof body?.error === "string"
        ? body.error
        : `Request failed (HTTP ${response.status})`) + retryMessage,
    );
  }
  return response;
}
export async function api<T = unknown>(
  url: string,
  options?: RequestInit,
): Promise<T> {
  return (await request(url, options)).json();
}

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
    throw Error(
      typeof body?.error === "string"
        ? body.error
        : `Request failed (HTTP ${response.status})`,
    );
  }
  return response;
}
export async function api(url: string, options?: RequestInit) {
  return (await request(url, options)).json();
}

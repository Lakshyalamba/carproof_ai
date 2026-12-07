export function authHttp(base: string) {
  const cookies = new Map<string, string>();
  const origin = (
    process.env.AUTH_ALLOWED_ORIGINS || "http://127.0.0.1:3001"
  ).split(",")[0];
  const fetcher = async (path: string, options: RequestInit = {}) => {
    const headers = new Headers(options.headers);
    headers.set("Origin", origin);
    if (cookies.size)
      headers.set(
        "Cookie",
        [...cookies].map(([k, v]) => `${k}=${v}`).join("; "),
      );
    const response = await fetch(base + path, {
      ...options,
      headers,
      signal: options.signal || AbortSignal.timeout(180000),
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(";");
      const at = pair.indexOf("=");
      const key = pair.slice(0, at),
        value = pair.slice(at + 1);
      if (!value || /Max-Age=0/i.test(cookie)) cookies.delete(key);
      else cookies.set(key, value);
    }
    return response;
  };
  return {
    fetch: fetcher,
    cookie: () => [...cookies].map(([k, v]) => `${k}=${v}`).join("; "),
    signIn: async (email: string, password: string) => {
      const r = await fetcher("/api/auth/sign-in/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (!r.ok) throw Error(`Test sign-in failed (HTTP ${r.status})`);
    },
  };
}

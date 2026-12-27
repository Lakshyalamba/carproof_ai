export function portfolioRequests(base: string) {
  const origin = new URL(base);
  if (
    (origin.protocol !== "https:" &&
      !(origin.protocol === "http:" && origin.hostname === "127.0.0.1")) ||
    origin.username ||
    origin.password ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash
  )
    throw Error("Use a loopback HTTP or credential-free HTTPS origin");

  return (path: string, options?: RequestInit) => {
    const target = new URL(path, origin);
    if (
      !path.startsWith("/") ||
      target.origin !== origin.origin ||
      target.username ||
      target.password
    )
      throw Error("Portfolio request must stay on the configured origin");
    return fetch(target, {
      ...options,
      redirect: "error",
      credentials: "omit",
    });
  };
}

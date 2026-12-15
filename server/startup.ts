import type { Server } from "node:http";
export async function startServer(
  server: Pick<Server, "once" | "removeListener" | "listen" | "address">,
  port: number,
  host: string,
  report = (message: string) => console.log(message),
  failure = (message: string) => {
    console.error(message);
    process.exitCode = 1;
  },
): Promise<boolean> {
  try {
    if (!Number.isInteger(port) || port < 0 || port > 65535)
      throw Object.assign(Error(), { code: "INVALID_PORT" });
    await new Promise<void>((resolve, reject) => {
      const failed = (error: Error) => {
        server.removeListener("listening", ready);
        reject(error);
      };
      const ready = () => {
        server.removeListener("error", failed);
        resolve();
      };
      server.once("error", failed);
      server.once("listening", ready);
      try {
        server.listen(port, host);
      } catch (error) {
        server.removeListener("listening", ready);
        server.removeListener("error", failed);
        reject(error);
      }
    });
    const address = server.address();
    const actualPort =
      address && typeof address !== "string" ? address.port : port;
    report(`CarProof API listening on http://${host}:${actualPort}`);
    return true;
  } catch (error) {
    const raw = (error as NodeJS.ErrnoException)?.code;
    const code =
      typeof raw === "string" && /^[A-Z_0-9]+$/.test(raw)
        ? raw
        : "LISTEN_FAILED";
    failure(
      `CarProof startup failed (${code}) on ${host}:${port}. Check the port, address and socket permissions.`,
    );
    return false;
  }
}

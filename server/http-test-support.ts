import { Duplex } from "node:stream";
import { IncomingMessage, ServerResponse } from "node:http";
import type { Socket } from "node:net";
import type { Express } from "express";
// Exercise the real Express middleware and routes without a listening socket.
export async function call(
  app: Express,
  url: string,
  body: unknown,
  cookie = "a",
  method = "POST",
  headers: Record<string, string> = {},
) {
  const bytes = Buffer.isBuffer(body) ? body : JSON.stringify(body),
    chunks: Buffer[] = [];
  const socket = new Duplex({
    read() {},
    write(chunk, _encoding, done) {
      chunks.push(Buffer.from(chunk));
      done();
    },
  });
  const req = new IncomingMessage(socket as Socket);
  req.method = method;
  req.url = url;
  req.headers = {
    host: "127.0.0.1:3001",
    origin: "http://127.0.0.1:3001",
    cookie,
    "content-type": "application/json",
    "content-length": String(Buffer.byteLength(bytes)),
    ...headers,
  };
  const res = new ServerResponse(req);
  res.end = ((chunk: unknown) => {
    if (chunk) chunks.push(Buffer.from(chunk as string));
    res.emit("finish");
    res.emit("close");
    return res;
  }) as typeof res.end;
  const finished = new Promise<void>((resolve, reject) => {
    res.on("finish", resolve);
    res.on("error", reject);
  });
  app(req, res);
  req.push(bytes);
  req.complete = true;
  req.push(null);
  await finished;
  socket.destroy();
  const raw = Buffer.concat(chunks).toString();
  return {
    status: res.statusCode,
    body: (() => {
      try {
        return JSON.parse(raw);
      } catch {
        return raw;
      }
    })(),
    retry: res.getHeader("Retry-After"),
  };
}

import { constants } from "node:fs";
import { PdfError } from "./pdf-limits";
import { boundedBytes, limits } from "./pdf-resources";
import { open, writeFile, unlink } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { publicDemo } from "./portfolio";
import { workspaceOwner } from "./workspace";
export const MAX_PDF_BYTES = limits.bytes;
export function remotePdfStorage() {
  return (
    !publicDemo &&
    process.env.DEMO_MODE === "false" &&
    process.env.PDF_STORAGE === "s3"
  );
}
const client = () => new S3Client({ forcePathStyle: true, maxAttempts: 3 });
function location(file: string) {
  const bucket = process.env.PDF_STORAGE_BUCKET;
  const prefix = `s3://${bucket}/`;
  if (
    !bucket ||
    !file.startsWith(prefix) ||
    file.slice(prefix.length).includes("..")
  )
    throw Error("Invalid private document location");
  return { Bucket: bucket, Key: file.slice(prefix.length) };
}
export async function storePdf(
  bytes: Buffer,
  localPath: string,
  intent?: (file: string) => Promise<void>,
) {
  if (bytes.length > MAX_PDF_BYTES) throw new PdfError("PDF_TOO_LARGE");
  if (!remotePdfStorage()) {
    await intent?.(localPath);
    try {
      await writeFile(localPath, bytes, { flag: "wx", mode: 0o600 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST")
        await unlink(localPath).catch(() => {});
      throw new PdfError("PDF_STORAGE");
    }
    return localPath;
  }
  const bucket = process.env.PDF_STORAGE_BUCKET;
  if (
    !bucket ||
    !process.env.AWS_ENDPOINT_URL_S3 ||
    !process.env.AWS_ACCESS_KEY_ID ||
    !process.env.AWS_SECRET_ACCESS_KEY
  )
    throw Object.assign(Error("Private PDF storage is not configured"), {
      status: 503,
    });

  const owner = createHash("sha256").update(workspaceOwner()).digest("hex");
  const file = `s3://${bucket}/${owner}/${randomUUID()}.pdf`;
  await intent?.(file);
  const s3 = client();
  try {
    await s3.send(
      new PutObjectCommand({
        ...location(file),
        Body: bytes,
        ContentType: "application/pdf",
        CacheControl: "private, no-store",
      }),
      { abortSignal: AbortSignal.timeout(30000) },
    );
    return file;
  } catch {
    throw Object.assign(
      Error("Private PDF storage is temporarily unavailable"),
      { status: 503 },
    );
  } finally {
    s3.destroy();
  }
}
// Call only after ownership has been checked by the document/case boundary.
// Local paths remain supported for existing local documents and synthetic demos.
export async function readPdf(
  file: string,
  parent?: AbortSignal,
): Promise<Buffer> {
  const timer = AbortSignal.timeout(limits.readMs);
  const signal = parent ? AbortSignal.any([timer, parent]) : timer;
  let s3: S3Client | undefined;
  try {
    if (!file.startsWith("s3://")) {
      signal.throwIfAborted();
      const handle = await open(
        file,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
      try {
        const info = await handle.stat();
        if (!info.isFile()) throw new PdfError("PDF_INVALID");
        if (info.size > MAX_PDF_BYTES) throw new PdfError("PDF_TOO_LARGE");
        signal.throwIfAborted();
        return await boundedBytes(
          handle.createReadStream({ signal, autoClose: false }),
          MAX_PDF_BYTES,
          info.size,
          signal,
        );
      } finally {
        await handle.close();
      }
    }
    if (!remotePdfStorage()) throw new PdfError("PDF_STORAGE");
    s3 = client();
    const response = await s3.send(new GetObjectCommand(location(file)), {
      abortSignal: signal,
    });
    if (!response.Body || !(Symbol.asyncIterator in response.Body))
      throw new PdfError("PDF_STORAGE");
    return await boundedBytes(
      response.Body,
      MAX_PDF_BYTES,
      response.ContentLength,
      signal,
    );
  } catch (error) {
    if (error instanceof PdfError) throw error;
    throw new PdfError(parent?.aborted ? "PDF_CANCELLED" : "PDF_STORAGE");
  } finally {
    s3?.destroy();
  }
}
export async function removeUncommittedPdf(
  file: string,
  clientOverride?: Pick<S3Client, "send" | "destroy">,
) {
  if (!file.startsWith("s3://")) return;
  const s3 = clientOverride || client();
  try {
    await s3.send(new DeleteObjectCommand(location(file)), {
      abortSignal: AbortSignal.timeout(30000),
    });
  } catch (error) {
    if ((error as Error).name !== "NoSuchKey") throw error;
  } finally {
    s3.destroy();
  }
}

// Idempotent cleanup; only server-persisted originals reach this boundary.
export async function removeStoredPdf(file: string) {
  if (publicDemo) throw Error("Public synthetic originals cannot be deleted");
  if (file.startsWith("s3://")) return removeUncommittedPdf(file);
  try {
    await unlink(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

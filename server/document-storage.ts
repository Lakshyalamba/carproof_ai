import { readFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { publicDemo } from "./portfolio";
import { workspaceOwner } from "./workspace";
export const MAX_PDF_BYTES = 10 * 1024 * 1024;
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
export async function storePdf(bytes: Buffer, localPath: string) {
  if (!remotePdfStorage()) return localPath;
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
  if (bytes.length > MAX_PDF_BYTES) throw Error("PDF exceeds upload limit");
  const owner = createHash("sha256").update(workspaceOwner()).digest("hex");
  const file = `s3://${bucket}/${owner}/${randomUUID()}.pdf`;
  const s3 = client();
  try {
    await s3.send(
      new PutObjectCommand({
        ...location(file),
        Body: bytes,
        ContentType: "application/pdf",
        CacheControl: "private, no-store",
      }),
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
export async function readPdf(file: string): Promise<Buffer> {
  if (!file.startsWith("s3://")) return readFile(file);
  if (!remotePdfStorage()) throw Error("Remote PDF storage is not enabled");
  const s3 = client();
  try {
    const response = await s3.send(new GetObjectCommand(location(file)));
    if (!response.Body || (response.ContentLength || 0) > MAX_PDF_BYTES)
      throw Error("Invalid PDF object");
    const bytes = Buffer.from(await response.Body.transformToByteArray());
    if (bytes.length > MAX_PDF_BYTES) throw Error("Invalid PDF object");
    return bytes;
  } catch {
    throw Object.assign(
      Error("Original PDF is temporarily unavailable. Retry the source page."),
      { status: 503 },
    );
  } finally {
    s3.destroy();
  }
}
export async function removeUncommittedPdf(file: string) {
  if (!file.startsWith("s3://")) return;
  const s3 = client();
  try {
    await s3.send(new DeleteObjectCommand(location(file)));
  } finally {
    s3.destroy();
  }
}

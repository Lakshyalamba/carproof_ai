import type { ReactNode } from "react";
import type { Citation, Doc, Fact } from "../../server/domain";
import { Badge, Empty, dateLabel } from "./ui";

export type Correction = { doc: Doc; fact: Fact; index: number };

const statusLabel: Record<string, string> = {
  ready: "Ready to review",
  review: "Needs review",
  processing: "Extracting evidence",
  failed: "Extraction failed",
};

export function CaseDocuments({
  docs,
  publicDemo,
  busy,
  uploading,
  uploadStatus,
  onUpload,
  onDelete,
  onRetry,
  onCorrect,
  setPreview,
  citation,
}: {
  docs: Doc[];
  publicDemo: boolean;
  busy: boolean;
  uploading: boolean;
  uploadStatus: string;
  onUpload: (form: HTMLFormElement) => void;
  onDelete: (doc: Doc) => void;
  onRetry: (id: string) => void;
  onCorrect: (value: Correction) => void;
  setPreview: (source: Citation) => void;
  citation: (source: Citation, label?: string) => ReactNode;
}) {
  return (
    <div className="documents-layout">
      <section className="card">
        <h2>{publicDemo ? "Sample source files" : "Upload evidence"}</h2>
        <p className="muted">
          {publicDemo
            ? "Original synthetic PDFs. Explore their pages without changing the sample."
            : "PDFs up to 10 MB · Text, scanned and mixed pages supported."}
        </p>
        {!publicDemo && (
          <form
            className="upload"
            onSubmit={(event) => {
              event.preventDefault();
              onUpload(event.currentTarget);
            }}
          >
            <label>
              Document type
              <select name="kind">
                <option value="listing">Vehicle listing</option>
                <option value="service">Service invoice</option>
                <option value="inspection">Inspection report</option>
              </select>
            </label>
            <p className="muted">
              Choose what the PDF represents so gaps in your records are clear.
            </p>
            <label>
              Choose a PDF
              <input
                name="file"
                type="file"
                accept="application/pdf"
                required
                aria-label="PDF file"
              />
            </label>
            <button type="submit" disabled={busy || uploading}>
              {uploading ? "Uploading…" : "Upload evidence"}
            </button>
            {uploading && <progress aria-label="Uploading document" />}
            <p role="status">{uploadStatus}</p>
          </form>
        )}
        {!docs.length && (
          <Empty title="No documents yet">
            Start with the vehicle listing, then add dated service records.
          </Empty>
        )}
        {docs.map((d) => (
          <article className="doc" key={d.id}>
            <div className="sectionhead">
              <div>
                <span className="file-icon" aria-hidden="true">
                  PDF
                </span>
                <h3>{d.name}</h3>
                <p>
                  {d.kind === "service"
                    ? "Service invoice"
                    : d.kind === "listing"
                      ? "Vehicle listing"
                      : "Inspection report"}{" "}
                  · {d.facts.length} extracted{" "}
                  {d.facts.length === 1 ? "record" : "records"}
                </p>
              </div>
              <Badge
                tone={
                  d.status === "failed"
                    ? "alert"
                    : d.status === "review"
                      ? "amber"
                      : d.status === "processing"
                        ? "blue"
                        : "neutral"
                }
              >
                {statusLabel[d.status] || d.status}
              </Badge>
            </div>
            {d.status === "processing" && (
              <p className="loading" role="status">
                {d.job?.state === "pending"
                  ? "Queued for extraction"
                  : "Reading the document and preserving original page references…"}
                {d.job &&
                  ` · Attempt ${d.job.attempts} of ${d.job.maxAttempts}`}
                {d.job?.error && ` · ${d.job.error}`}
              </p>
            )}
            {d.error && (
              <p className="error" role="alert">
                {d.error}
              </p>
            )}
            <button
              className="secondary"
              onClick={() =>
                setPreview({
                  documentId: d.id,
                  page: d.facts[0]?.page || 1,
                  excerpt: d.facts[0]?.excerpt || "",
                })
              }
            >
              Open PDF
            </button>
            {!publicDemo && (
              <button
                className="secondary"
                disabled={busy}
                onClick={() => onDelete(d)}
              >
                Delete document
              </button>
            )}
            {(d.status === "failed" || (d.status === "processing" && !d.job)) &&
              d.retryable !== false &&
              !publicDemo && (
                <button disabled={busy} onClick={() => onRetry(d.id)}>
                  {d.status === "processing"
                    ? "Retry stalled extraction"
                    : "Retry extraction"}
                </button>
              )}
            {d.facts.length > 0 && (
              <p className="facts-heading">Extracted facts</p>
            )}
            <div className="document-facts">
              {d.facts.map((f, i) => (
                <div className="fact-row" key={i}>
                  <div>
                    <strong>
                      {f.km === null
                        ? "Unknown mileage"
                        : `${f.km.toLocaleString()} km`}
                    </strong>
                    <p>
                      {dateLabel(f.date)} · page {f.page} ·{" "}
                      {f.identity || "Identity unknown"}
                    </p>
                    <small>
                      {f.extractionMethod?.startsWith("demo")
                        ? "Synthetic fixture extraction"
                        : f.extractionMethod === "gemini-vision"
                          ? "Scanned page · AI transcription"
                          : f.extractionMethod === "external-ocr"
                            ? "Scanned page · OCR transcription"
                            : "Extracted from original PDF"}
                      {f.mileageProvenance === "buyer"
                        ? " · Mileage entered by buyer"
                        : f.corrected
                          ? " · Buyer corrected"
                          : ""}
                    </small>
                    {f.reviewReasons?.length ? (
                      <p className="reviewstatus">
                        Needs review · {f.reviewReasons.join(" ")}
                      </p>
                    ) : null}
                  </div>
                  <div>
                    {citation(
                      {
                        documentId: d.id,
                        page: f.page,
                        excerpt: f.excerpt,
                      },
                      "Review page",
                    )}
                    {!publicDemo && (
                      <button
                        className="quiet"
                        onClick={() =>
                          onCorrect({
                            doc: d,
                            fact: f,
                            index: i,
                          })
                        }
                      >
                        Correct fields
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </article>
        ))}
      </section>
      <section className="note">
        <h3>What each document adds</h3>
        <p>
          <b>Listing</b>
          <br />
          The seller’s stated mileage and vehicle details.
        </p>
        <p>
          <b>Service invoice</b>
          <br />
          Dated readings and documented work.
        </p>
        <p>
          <b>Inspection report</b>
          <br />
          An independent check of condition and identity.
        </p>
        <p>
          Uncertain values stay unknown until reviewed against the original
          page.
        </p>
      </section>
    </div>
  );
}

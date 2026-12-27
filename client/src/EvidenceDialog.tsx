import { Component, lazy, Suspense, type ReactNode } from "react";
import type { Citation, Doc, Finding } from "../../server/domain";
import { comparisonRecords } from "./RecordComparison";
import { Dialog, dateLabel } from "./ui";

const PdfPagePreview = lazy(() =>
  import("./PdfPagePreview").then(({ PdfPagePreview }) => ({
    default: PdfPagePreview,
  })),
);

class ViewerBoundary extends Component<
  { children: ReactNode; originalUrl: string },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed)
      return (
        <p role="alert">
          The PDF viewer could not load.{" "}
          <a href={this.props.originalUrl} target="_blank" rel="noreferrer">
            Open original PDF in a new tab
          </a>
        </p>
      );
    return this.props.children;
  }
}

export function EvidenceDialog({
  preview,
  docs,
  activeFinding,
  setPreview,
}: {
  preview: Citation;
  docs: Doc[];
  activeFinding?: Finding;
  setPreview: (citation: Citation | null) => void;
}) {
  const originalUrl = `/api/documents/${preview.documentId}/file#page=${preview.page}`;
  return (
    <Dialog
      title="Source evidence"
      onClose={() => setPreview(null)}
      className="evidence-dialog"
    >
      <div className="evidence-layout">
        <section className="evidence-context">
          <span className="evidence-label">
            {activeFinding ? "Mileage discrepancy" : "Source review"}
          </span>
          <h3>
            {activeFinding
              ? "The mileage records disagree."
              : "Check the original record."}
          </h3>
          {activeFinding && <p>{activeFinding.detail}</p>}
          <div className="source-switcher">
            {(activeFinding ? comparisonRecords(activeFinding, docs) : []).map(
              (record) => (
                <button
                  className={
                    preview.documentId === record.citation.documentId &&
                    preview.page === record.citation.page
                      ? "selected"
                      : ""
                  }
                  aria-pressed={
                    preview.documentId === record.citation.documentId &&
                    preview.page === record.citation.page
                  }
                  key={`${record.citation.documentId}:${record.citation.page}`}
                  onClick={() => setPreview(record.citation)}
                >
                  <strong>{record.km?.toLocaleString()} km</strong>
                  <span>{dateLabel(record.date)}</span>
                  <small>
                    {record.name} · p. {record.citation.page}
                  </small>
                </button>
              ),
            )}
          </div>
          <p className="muted">
            {activeFinding
              ? "Inspect both original pages. A discrepancy is a reason to ask for clarification, not a purchase verdict."
              : "Compare the extracted facts with the original page before relying on this record."}
          </p>
        </section>
        <section className="evidence-page">
          <ViewerBoundary key={preview.documentId} originalUrl={originalUrl}>
            <Suspense fallback={<p role="status">Loading PDF viewer…</p>}>
              <PdfPagePreview
                key={`${preview.documentId}:${preview.page}`}
                documentId={preview.documentId}
                page={preview.page}
                name={
                  docs.find((d) => d.id === preview.documentId)?.name ||
                  "Original PDF"
                }
                sourceControl={
                  <label className="source-picker">
                    <span>Selected source</span>
                    <select
                      aria-label="Evidence page"
                      value={`${preview.documentId}:${preview.page}`}
                      onChange={(e) => {
                        const f = docs
                          .flatMap((d) =>
                            d.facts.map((f) => ({ documentId: d.id, ...f })),
                          )
                          .find(
                            (f) =>
                              `${f.documentId}:${f.page}` === e.target.value,
                          );
                        if (f)
                          setPreview({
                            documentId: f.documentId,
                            page: f.page,
                            excerpt: f.excerpt,
                          });
                      }}
                    >
                      {docs.flatMap((d) =>
                        [
                          ...new Set(
                            d.facts.length ? d.facts.map((f) => f.page) : [1],
                          ),
                        ].map((page) => (
                          <option
                            key={`${d.id}:${page}`}
                            value={`${d.id}:${page}`}
                          >
                            {d.name} · page {page}
                          </option>
                        )),
                      )}
                    </select>
                  </label>
                }
                supportingDetails={
                  <details className="source-details">
                    <summary>Supporting excerpt and original file</summary>
                    <p>
                      {preview.excerpt ||
                        "No extracted excerpt is available. Inspect the original page."}
                    </p>
                    <a target="_blank" rel="noreferrer" href={originalUrl}>
                      Open original PDF in a new tab
                    </a>
                  </details>
                }
              />
            </Suspense>
          </ViewerBoundary>
        </section>
      </div>
    </Dialog>
  );
}

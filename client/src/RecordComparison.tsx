import React from "react";
import type { Citation, Doc, Finding } from "../../server/domain";
import { dateLabel } from "./ui";
export type ComparisonRecord = {
  citation: Citation;
  name: string;
  date: string | null;
  km: number | null;
};
export function comparisonRecords(
  finding: Finding,
  docs: Doc[],
): ComparisonRecord[] {
  return finding.citations.map((citation) => {
    const doc = docs.find((d) => d.id === citation.documentId);
    const fact =
      doc?.facts.find(
        (f) => f.page === citation.page && f.excerpt === citation.excerpt,
      ) || doc?.facts.find((f) => f.page === citation.page);
    return {
      citation,
      name: doc?.name || "Source document",
      date: fact?.date || null,
      km: fact?.km ?? null,
    };
  });
}
export const sampleRecords: ComparisonRecord[] = [
  {
    name: "scanned-invoice.pdf",
    date: "2025-06-14",
    km: 58000,
    citation: {
      documentId: "mileage-service",
      page: 2,
      excerpt: "Synthetic service invoice · 2025-06-14 · Odometer: 58000 km",
    },
  },
  {
    name: "listing.pdf",
    date: "2026-11-20",
    km: 42000,
    citation: {
      documentId: "mileage-listing",
      page: 1,
      excerpt: "Synthetic listing · 2026-11-20 · Odometer: 42000 km",
    },
  },
];
export function RecordComparison({
  records,
  onSource,
  preview = false,
}: {
  records: ComparisonRecord[];
  onSource?: (c: Citation) => void;
  preview?: boolean;
}) {
  return (
    <section className="record-panel" aria-label="Mileage record comparison">
      <div className="record-heading">
        <span className="evidence-label">Mileage discrepancy</span>
        <h2>The mileage records disagree.</h2>
      </div>
      <div className="record-columns">
        {records.map((record, index) => (
          <article
            className="comparison-record"
            key={`${record.citation.documentId}:${record.citation.page}`}
          >
            <div className="record-order">
              <span>
                {index === 0 ? "01 · Older record" : "02 · Newer record"}
              </span>
              <time dateTime={record.date || undefined}>
                {dateLabel(record.date)}
              </time>
            </div>
            <p className="odometer">
              {record.km?.toLocaleString() ?? "Unknown"}
              <span>km</span>
            </p>
            <p className="record-source">
              {record.name}
              <span>
                Original page {record.citation.page}
                {record.name.includes("scan") ? " · scanned invoice" : ""}
              </span>
            </p>
            {onSource ? (
              <button
                className="source-action"
                aria-label={`View source page: ${record.name}, page ${record.citation.page}`}
                onClick={() => onSource(record.citation)}
              >
                View source page <span aria-hidden="true">↗</span>
              </button>
            ) : (
              <a
                className="source-action"
                href={`/demo?case=mileage&source=${encodeURIComponent(record.citation.documentId)}&page=${record.citation.page}`}
              >
                View source page <span aria-hidden="true">↗</span>
              </a>
            )}
          </article>
        ))}
      </div>
      <p className="record-caution">
        {preview ? "Synthetic sample · " : ""}A lower reading in a newer record
        needs an explanation. This is not proof of tampering.
      </p>
    </section>
  );
}

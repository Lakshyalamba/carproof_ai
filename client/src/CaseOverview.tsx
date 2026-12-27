import React from "react";
import type { Citation, Doc, Finding } from "../../server/domain";
import { RecordComparison, comparisonRecords } from "./RecordComparison";
import { Badge, Empty, dateLabel } from "./ui";

export function CaseOverview({
  findings,
  docs,
  publicDemo,
  setPreview,
  citation,
  switchView,
}: {
  findings: Finding[];
  docs: Doc[];
  publicDemo: boolean;
  setPreview: (citation: Citation) => void;
  citation: (citation: Citation, label?: string) => React.ReactNode;
  switchView: (view: "report" | "documents") => void;
}) {
  return (
    <div className="overview-layout">
      <section>
        <div className="card findings-card">
          {!findings.length && (
            <div className="good">
              <strong>No decreasing mileage detected</strong>
              <p>
                The available linked records are consistent on this check. Other
                faults or missing history may still exist.
              </p>
            </div>
          )}
          {findings.map((f, i) =>
            f.severity === "alert" ? (
              <RecordComparison
                key={i}
                records={comparisonRecords(f, docs)}
                onSource={setPreview}
              />
            ) : (
              <article className="finding review" key={i}>
                <span className="evidence-label review-label">
                  Needs review
                </span>
                <h2>{f.title}</h2>
                <p>{f.detail}</p>
                <div>
                  {f.citations.map((c, index) => (
                    <React.Fragment key={index}>{citation(c)}</React.Fragment>
                  ))}
                </div>
              </article>
            ),
          )}
          <button className="report-entry" onClick={() => switchView("report")}>
            Open Buyer Report · Questions for the seller
          </button>
        </div>
        <div className="card">
          <div className="sectionhead">
            <h2>Evidence timeline</h2>
            <button className="quiet" onClick={() => switchView("documents")}>
              All documents
            </button>
          </div>
          {!docs.length ? (
            <Empty title="Build the evidence trail">
              Upload a listing, service invoice or inspection report in
              Documents.
            </Empty>
          ) : (
            docs
              .flatMap((d) => d.facts.map((f) => ({ d, f })))
              .sort((a, b) =>
                (a.f.date || "9999").localeCompare(b.f.date || "9999"),
              )
              .map(({ d, f }, i) => (
                <article className="timeline" key={i}>
                  <div className="date">
                    {dateLabel(f.date)}
                    <small>{d.kind}</small>
                  </div>
                  <div>
                    <h3>
                      {f.km === null
                        ? "Mileage unknown"
                        : `${f.km.toLocaleString()} km`}
                    </h3>
                    <p>
                      {f.identity || "Vehicle identifier unknown"} ·{" "}
                      {f.items.join(", ") || "No service work documented"}
                    </p>
                    {(f.mileageProvenance === "buyer" || f.corrected) && (
                      <p className="fact-provenance">
                        {f.mileageProvenance === "buyer"
                          ? "Mileage entered by buyer"
                          : "Buyer corrected"}
                      </p>
                    )}
                    {f.reviewReasons?.length ? (
                      <p className="reviewstatus">
                        Needs review · {f.reviewReasons.join(" ")}
                      </p>
                    ) : null}
                    {citation(
                      {
                        documentId: d.id,
                        page: f.page,
                        excerpt: f.excerpt,
                      },
                      d.name,
                    )}
                  </div>
                </article>
              ))
          )}
        </div>
      </section>
      <section className="overview-aside">
        <div className="card">
          <p className="eyebrow">DOCUMENT COVERAGE</p>
          <h2>What’s available?</h2>
          {["listing", "service", "inspection"].map((kind) => (
            <div className="coverage-row" key={kind}>
              <span>
                {kind === "service"
                  ? "Service invoices"
                  : kind === "listing"
                    ? "Vehicle listing"
                    : "Inspection report"}
              </span>
              <Badge
                tone={docs.some((d) => d.kind === kind) ? "neutral" : "amber"}
              >
                {docs.filter((d) => d.kind === kind).length || "Missing"}
              </Badge>
            </div>
          ))}
          <button className="secondary" onClick={() => switchView("documents")}>
            {publicDemo ? "Explore source documents" : "Add evidence"}
          </button>
        </div>
        <div className="note">
          <h3>Evidence, not a verdict</h3>
          <p>
            A finding is a reason to investigate. Missing records stay unknown.
            Confirm the original documents with the seller.
          </p>
          {publicDemo && (
            <p>
              All records and maintenance references in this sample are
              synthetic.
            </p>
          )}
        </div>
      </section>
    </div>
  );
}

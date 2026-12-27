import { ReportEvidence } from "./ReportEvidence";
import { formatMoney, PurchasePlanner } from "./PurchasePlanner";
import {
  summarizePurchase,
  type PurchasePlan,
} from "../../server/purchase-money";
import type { VehicleIntelligence } from "../../server/vehicle-intelligence";
import { createPoller } from "./polling";
import React, { useEffect, useState, useRef } from "react";
import type { Citation } from "../../server/domain";
import type {
  BuyerReport as Report,
  ReportItem,
} from "../../server/buyer-report";
import { api } from "./request";

function FollowUp({
  item,
  readOnly,
  save,
  children,
}: {
  item: ReportItem;
  readOnly: boolean;
  save: (input: { addressed: boolean; note: string }) => Promise<void>;
  children: React.ReactNode;
}) {
  const [addressed, setAddressed] = useState(item.addressed),
    [note, setNote] = useState(item.note),
    [status, setStatus] = useState(""),
    [saving, setSaving] = useState(false);
  return (
    <article className={`finding report-item ${item.severity}`}>
      <div className="followup-state">
        <span>
          {item.needsReview
            ? "Evidence changed · review again"
            : item.addressed
              ? "Addressed"
              : "To verify"}
        </span>
      </div>
      <h4 className="seller-question">{item.action}</h4>
      <p className="report-evidence">
        <strong>{item.title}.</strong> {item.detail}
      </p>
      {children}
      <form
        hidden={readOnly}
        className="private-followup no-print"
        onSubmit={(event) => {
          event.preventDefault();
          setSaving(true);
          setStatus("");
          void save({ addressed, note })
            .then(() => setStatus("Progress saved"))
            .catch((error: Error) => setStatus(error.message))
            .finally(() => setSaving(false));
        }}
      >
        <label className="checkline">
          <input
            type="checkbox"
            aria-label={`Addressed: ${item.title}`}
            checked={addressed}
            onChange={(event) => {
              setAddressed(event.target.checked);
              setStatus("Unsaved changes");
            }}
          />
          Addressed with the seller or inspector
        </label>
        <label>
          Private note{" "}
          <textarea
            aria-label={`Private note: ${item.title}`}
            maxLength={1000}
            value={note}
            onChange={(event) => {
              setNote(event.target.value);
              setStatus("Unsaved changes");
            }}
            placeholder="Your inspection notes (not included when printing)"
          />
        </label>
        <button disabled={saving}>
          {saving ? "Saving…" : "Save follow-up"}
        </button>{" "}
        <span role="status">{status}</span>
      </form>
    </article>
  );
}
export function BuyerReport({
  caseId,
  revision,
  readOnly = false,
  onCitation,
  onReference,
  onInvestigation,
  analysis,
  purchasePlan,
  onPlanSave,
}: {
  caseId: string;
  revision?: string;
  readOnly?: boolean;
  onCitation: (citation: Citation) => void;
  onReference: (url: string) => void;
  onInvestigation: () => void;
  analysis?: VehicleIntelligence;
  purchasePlan?: PurchasePlan;
  onPlanSave: () => void;
}) {
  const [includeCost, setIncludeCost] = useState(false);
  const [generatedOn] = useState(() => new Date().toISOString().slice(0, 10));
  const purchase = summarizePurchase(purchasePlan);
  const [printPreview, setPrintPreview] = useState(false);
  const [report, setReport] = useState<Report | null>(null),
    [error, setError] = useState("");
  const loader = useRef<ReturnType<typeof createPoller> | null>(null);
  useEffect(() => {
    let active = true;
    const controller = createPoller({
      visible: () => !document.hidden,
      run: async (_full, signal) => {
        try {
          const value = await api<Report>(`/cases/${caseId}/report`, {
            signal,
          });
          if (active && !signal.aborted) {
            setReport(value);
            setError("");
          }
        } catch (error) {
          if (active && !signal.aborted) setError((error as Error).message);
        }
        return false;
      },
    });
    loader.current = controller;
    void controller.refresh();
    const visible = () => controller.visibilityChanged();
    document.addEventListener("visibilitychange", visible);
    return () => {
      active = false;
      controller.stop();
      document.removeEventListener("visibilitychange", visible);
    };
  }, [caseId, revision]);
  if (!report)
    return (
      <section className="buyer-report card">
        <h2>Buyer Report</h2>
        <p role={error ? "alert" : "status"}>
          {error || "Preparing your follow-ups…"}
        </p>
      </section>
    );
  const vehicle = report.vehicle;
  return (
    <section
      className={
        "buyer-report card" + (printPreview ? " printable-preview" : "")
      }
      aria-label="Buyer Report"
    >
      <div className="sectionhead">
        <div>
          <p className="eyebrow">BUYER REPORT</p>
          <h2>Questions for the seller</h2>
        </div>
        <div className="print-controls no-print">
          <button
            className="secondary"
            onClick={() => setPrintPreview(!printPreview)}
          >
            {printPreview ? "Back to checklist" : "Preview printable report"}
          </button>
          {printPreview && (
            <button onClick={() => window.print()}>Print / save PDF</button>
          )}
          <a
            className="button secondary"
            href={`/api/cases/${encodeURIComponent(caseId)}/export`}
          >
            Export investigation JSON
          </a>
        </div>
      </div>
      <div className="report-identity print-only">
        <p>
          {vehicle.year} {vehicle.make} {vehicle.model} ·{" "}
          {vehicle.variant || "Variant unconfirmed"}
        </p>
        <p>{vehicle.name}</p>
        <p>Report generated {generatedOn}</p>
      </div>
      <p className="report-intro">
        Resolve these questions before you pay. Confirm the documents and
        vehicle identity with the seller.
      </p>
      {!readOnly && (
        <p className="report-completion no-print">
          {report.items.filter((item) => item.addressed).length} of{" "}
          {report.items.length} addressed · Notes are private and excluded from
          print.
        </p>
      )}
      {readOnly && (
        <p className="sample-report-note">
          Synthetic, read-only sample. Inspection progress is not saved.
        </p>
      )}
      {error && (
        <p role="alert" className="no-print">
          {error}
        </p>
      )}
      {(
        ["discrepancy", "missing evidence", "maintenance follow-up"] as const
      ).map((category) => (
        <section className="report-group" key={category} aria-label={category}>
          <h3>
            {category === "discrepancy"
              ? "Discrepancies"
              : category === "missing evidence"
                ? "Missing evidence"
                : "Maintenance follow-up"}
          </h3>
          {!report.items.some((item) => item.category === category) && (
            <p>
              {category === "discrepancy"
                ? "No decreasing mileage was detected in the available linked records. Other faults or missing history may still exist."
                : "No additional missing-evidence item was identified from the current documents."}
            </p>
          )}
          {report.items
            .filter((item) => item.category === category)
            .map((item) => (
              <FollowUp
                key={item.id + item.fingerprint}
                item={item}
                readOnly={readOnly}
                save={async (input) => {
                  await api(`/cases/${caseId}/report/items/${item.id}`, {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      ...input,
                      fingerprint: item.fingerprint,
                    }),
                  });
                  await loader.current?.refresh();
                }}
              >
                <div className="report-sources">
                  {item.citations.map((citation, index) => (
                    <div key={index}>
                      <button
                        className="citation no-print"
                        onClick={() => onCitation(citation)}
                      >
                        Open{" "}
                        {report.documents.find(
                          (d) => d.id === citation.documentId,
                        )?.name || "source"}{" "}
                        · p. {citation.page}
                      </button>
                      <span className="print-source">
                        Source:{" "}
                        {report.documents.find(
                          (d) => d.id === citation.documentId,
                        )?.name || "document"}{" "}
                        · page {citation.page}
                      </span>
                    </div>
                  ))}
                </div>
                {item.references.map((ref) => (
                  <blockquote key={ref.passageId}>
                    <strong>{ref.title}</strong>
                    <span className="synthetic">
                      {ref.synthetic
                        ? "Synthetic evaluation content · not an OEM manual"
                        : "Reference evidence"}
                    </span>
                    <p>{ref.excerpt}</p>
                    <button
                      className="citation no-print"
                      onClick={() => onReference(ref.url)}
                    >
                      Open maintenance source · {ref.section}
                    </button>
                    <span className="print-source">
                      Source: {ref.sourceId} · {ref.section} · {ref.variant}
                    </span>
                  </blockquote>
                ))}
              </FollowUp>
            ))}
        </section>
      ))}
      <section className="report-coverage">
        <p>{report.summary}</p> <h3>Document coverage</h3>
        <ul className="coverage">
          {report.coverage.map((row) => (
            <li key={row.kind}>
              <strong>{row.kind}</strong>: {row.available} reviewed /{" "}
              {row.total} uploaded
            </li>
          ))}
        </ul>
        <ul className="report-documents">
          {report.documents.map((d) => (
            <li key={d.id}>
              {d.name} · {d.kind} · {d.status}
              {d.pages.length ? ` · pages ${d.pages.join(", ")}` : ""}
            </li>
          ))}
        </ul>
      </section>
      {analysis && (
        <ReportEvidence
          data={analysis}
          documents={report.documents}
          onCitation={onCitation}
        />
      )}
      {!readOnly && (
        <>
          <PurchasePlanner
            key={caseId}
            caseId={caseId}
            saved={purchasePlan}
            onSave={onPlanSave}
          />
          {purchase && (
            <label className="checkline no-print">
              <input
                type="checkbox"
                checked={includeCost}
                onChange={(event) => setIncludeCost(event.target.checked)}
              />
              Include saved cost summary in print
            </label>
          )}
          {includeCost && purchase && (
            <section className="report-cost-summary">
              <h3>Buyer-entered estimates</h3>
              {purchase.askingMinor !== null && (
                <p>
                  Asking price:{" "}
                  {formatMoney(purchase.askingMinor, purchase.currency)}
                </p>
              )}
              <p>
                Entered extras:{" "}
                {formatMoney(purchase.extrasMinor, purchase.currency)}
              </p>
              <p>
                {purchase.totalMinor !== null
                  ? `Estimated purchase budget: ${formatMoney(purchase.totalMinor, purchase.currency)}`
                  : "Purchase price missing. Total budget unavailable."}
              </p>
            </section>
          )}
        </>
      )}
      {report.maintenance && (
        <p>
          Maintenance evidence saved{" "}
          {new Date(report.maintenance.capturedAt).toLocaleString()} ·{" "}
          {report.maintenance.mode}
        </p>
      )}
      <button className="no-print" onClick={onInvestigation}>
        Open investigation / ask a maintenance question
      </button>
      <p className="print-disclaimer">
        Private notes and uploaded PDF pages are excluded from printing. Sources
        are listed by document name and original page or maintenance section.
        Cost estimates are excluded unless you choose to print them.
      </p>
    </section>
  );
}

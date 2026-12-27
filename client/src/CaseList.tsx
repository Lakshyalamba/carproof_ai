import type { Case, Doc } from "../../server/domain";
import { Empty } from "./ui";

export function CaseList({
  cases,
  caseDocuments,
  loading,
  publicDemo,
  createCase,
  choose,
  compare,
}: {
  cases: Case[];
  caseDocuments: Doc[];
  loading: boolean;
  publicDemo: boolean;
  createCase: () => void;
  choose: (vehicle: Case) => void;
  compare?: () => void;
}) {
  return (
    <>
      <div className="title">
        <div>
          <p className="eyebrow">YOUR WORKSPACE</p>
          <h1>Your investigations</h1>
          <p>
            Keep the records, open questions and next steps for each car
            together.
          </p>
        </div>
        {!publicDemo && (
          <div className="case-list-actions">
            {compare && (
              <button className="secondary" onClick={compare}>
                Compare cases
              </button>
            )}
            <button onClick={() => createCase()}>Create case</button>
          </div>
        )}
      </div>
      {loading ? (
        <div className="loading" role="status">
          Loading your investigations…
        </div>
      ) : !cases.length ? (
        <Empty
          title={
            publicDemo
              ? "Sample investigation unavailable"
              : "Your first investigation starts here"
          }
          action={
            publicDemo ? undefined : (
              <button onClick={() => createCase()}>Create case</button>
            )
          }
        >
          {publicDemo
            ? "Reload the read-only sample to try again."
            : "Add the car you’re considering, then upload its listing and service records."}
        </Empty>
      ) : (
        <div className="case-list">
          {cases.map((vehicle) => {
            const documents = caseDocuments.filter(
              (doc) => doc.caseId === vehicle.id,
            );
            const processing = documents.filter(
              (doc) => doc.status === "processing",
            ).length;
            const review = documents.filter((doc) =>
              ["review", "failed"].includes(doc.status),
            ).length;
            const status = !vehicle.variant
              ? "Confirm variant"
              : review
                ? "Evidence needs review"
                : processing
                  ? "Processing documents"
                  : documents.length
                    ? "Ready to investigate"
                    : "Awaiting evidence";
            return (
              <button
                className="case-card"
                key={vehicle.id}
                onClick={() => choose(vehicle)}
              >
                <div className="case-row-title">
                  <h2>{vehicle.name}</h2>
                  <p>
                    {vehicle.year} {vehicle.make} {vehicle.model} ·{" "}
                    {vehicle.variant || "Variant unconfirmed"}
                  </p>
                </div>
                <div className="case-row-meta">
                  <span
                    className={`case-status ${review || !vehicle.variant ? "attention" : processing ? "progressing" : ""}`}
                  >
                    {status}
                  </span>
                  <span>
                    {documents.length} source{" "}
                    {documents.length === 1 ? "document" : "documents"}
                    {processing > 0 && ` · ${processing} processing`}
                  </span>
                </div>
                <span className="text-link">
                  Open investigation <span aria-hidden="true">→</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}

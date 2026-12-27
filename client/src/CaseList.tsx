import type { Case, Doc } from "../../server/domain";
import { Empty } from "./ui";

export function CaseList({
  cases,
  caseDocuments,
  loading,
  publicDemo,
  createCase,
  choose,
}: {
  cases: Case[];
  caseDocuments: Doc[];
  loading: boolean;
  publicDemo: boolean;
  createCase: () => void;
  choose: (vehicle: Case) => void;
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
          <button onClick={() => createCase()}>Create case</button>
        )}
      </div>
      {loading ? (
        <div className="loading" role="status">
          Loading your investigations…
        </div>
      ) : !cases.length ? (
        <Empty
          title="Your first investigation starts here"
          action={<button onClick={() => createCase()}>Create case</button>}
        >
          Add the car you’re considering, then upload its listing and service
          records.
        </Empty>
      ) : (
        <div className="case-list">
          {cases.map((c) => (
            <button className="case-card" key={c.id} onClick={() => choose(c)}>
              <div className="case-row-title">
                <h2>{c.name}</h2>
                <p>
                  {c.year} {c.make} {c.model} ·{" "}
                  {c.variant || "Variant unconfirmed"}
                </p>
              </div>
              <div className="case-row-meta">
                <span>
                  {caseDocuments.filter((d) => d.caseId === c.id).length} source
                  documents
                </span>
                <span
                  className={
                    caseDocuments.some(
                      (d) =>
                        d.caseId === c.id &&
                        ["review", "failed"].includes(d.status),
                    ) || !c.variant
                      ? "review-label"
                      : "muted"
                  }
                >
                  {!c.variant
                    ? "Confirm variant"
                    : caseDocuments.some(
                          (d) =>
                            d.caseId === c.id &&
                            ["review", "failed"].includes(d.status),
                        )
                      ? "Evidence needs review"
                      : caseDocuments.some(
                            (d) =>
                              d.caseId === c.id && d.status === "processing",
                          )
                        ? "Processing documents"
                        : "Ready to investigate"}
                </span>
              </div>
              <span className="text-link">Open investigation</span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

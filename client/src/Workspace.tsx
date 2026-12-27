import { CaseComparison } from "./CaseComparison";
import { useCaseData } from "./useCaseData";
import React, { useEffect, useRef, useState } from "react";
import type { Case, Citation } from "../../server/domain";
import { VerifyEmail } from "./AuthBoundary";
import { api } from "./request";
import { BuyerReport } from "./BuyerReport";
import { EvidenceDialog } from "./EvidenceDialog";
import { CaseDocuments, type Correction } from "./CaseDocuments";
import { MaintenanceView } from "./MaintenanceView";
import type { MaintenanceAnswer, MaintenanceReference } from "./workspace-api";
import { CaseList } from "./CaseList";
import { VehicleIntelligence } from "./VehicleIntelligence";
import { CaseOverview } from "./CaseOverview";
import { PublicEntry } from "./PublicEntry";
import { Badge, Dialog, Empty } from "./ui";
import { comparisonRecords, sampleRecords } from "./RecordComparison";
const json = (body: unknown) => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
type View = "overview" | "documents" | "maintenance" | "report" | "cases";
function viewFromUrl(): View {
  return (
    (
      {
        "#buyer-report": "report",
        "#documents": "documents",
        "#maintenance": "maintenance",
        "#cases": "cases",
      } as Record<string, View>
    )[location.hash] || "overview"
  );
}
export function Workspace({
  demoMode,
  publicDemo = false,
  user,
  signOut,
}: {
  demoMode: boolean;
  publicDemo?: boolean;
  user: { id: string; email: string; emailVerified: boolean } | null;
  signOut: () => void;
}) {
  const [comparing, setComparing] = useState(false);
  const [id, setId] = useState(
      new URLSearchParams(location.search).get("case") ||
        (demoMode ? "mileage" : ""),
    ),
    [view, setView] = useState<View>(() =>
      !demoMode && !new URLSearchParams(location.search).has("case")
        ? "cases"
        : viewFromUrl(),
    ),
    [error, setError] = useState(""),
    [preview, setPreview] = useState<Citation | null>(null),
    [reference, setReference] = useState<MaintenanceReference | null>(null),
    [question, setQuestion] = useState("What maintenance might be due?"),
    [reply, setReply] = useState<MaintenanceAnswer | null>(null),
    [busy, setBusy] = useState(false),
    [showNew, setShowNew] = useState(false),
    [correction, setCorrection] = useState<Correction | null>(null),
    [uploading, setUploading] = useState(false),
    [uploadStatus, setUploadStatus] = useState(""),
    [deleting, setDeleting] = useState<{
      kind: "case" | "document";
      id: string;
      name: string;
    } | null>(null);
  const {
    cases,
    caseDocuments,
    data,
    loading,
    answers,
    selected,
    epoch,
    refresh,
    clearDetail,
  } = useCaseData(id, {
    reset() {
      setReply(null);
      setPreview(null);
      setReference(null);
      setUploadStatus("");
      setDeleting(null);
      setCorrection(null);
    },
    evidenceChanged() {
      setReply(null);
      dismissReference();
    },
    detailLoaded(detail) {
      setPreview((current) =>
        current &&
        !detail.documents.some((doc) => doc.id === current.documentId)
          ? null
          : current,
      );
    },
    caseMissing(next) {
      selected.current = next;
      setId(next);
      if (!next) setView("cases");
    },
    error: setError,
  });
  const referenceRequest = useRef<AbortController | null>(null);
  useEffect(() => () => referenceRequest.current?.abort(), [id]);

  const isEntry =
    publicDemo &&
    location.pathname !== "/demo" &&
    location.pathname !== "/demo/";
  function switchView(next: View) {
    dismissReference();
    setView(next);
    history.replaceState(
      null,
      "",
      `${location.pathname}?case=${encodeURIComponent(id)}${{ report: "#buyer-report", documents: "#documents", maintenance: "#maintenance", cases: "#cases", overview: "" }[next]}`,
    );
  }
  function choose(c: Case) {
    dismissReference();
    setComparing(false);
    selected.current = c.id;
    setId(c.id);
    setError("");
    setView("overview");
    history.replaceState(null, "", `?case=${encodeURIComponent(c.id)}`);
  }
  useEffect(() => {
    const nav = () => {
      if (location.hash !== "#workspace") {
        dismissReference();
        setView(viewFromUrl());
      }
    };
    window.addEventListener("hashchange", nav);
    return () => window.removeEventListener("hashchange", nav);
  }, []);
  useEffect(() => {
    if (!data) return;
    const params = new URLSearchParams(location.search),
      source = params.get("source"),
      page = Number(params.get("page"));
    const doc = data.documents.find((d) => d.id === source);
    const fact = doc?.facts.find((f) => f.page === page);
    if (doc && fact)
      setPreview({
        documentId: doc.id,
        page: fact.page,
        excerpt: fact.excerpt,
      });
  }, [data?.case.id]);
  async function act(fn: () => Promise<void>) {
    setError("");
    setBusy(true);
    try {
      await fn();
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function citation(c: Citation, label = "Open source") {
    return (
      <button className="citation" onClick={() => setPreview(c)}>
        {label} <span>· p. {c.page}</span>
      </button>
    );
  }
  function dismissReference() {
    referenceRequest.current?.abort();
    setReference(null);
  }
  function openReference(url: string) {
    dismissReference();
    const controller = new AbortController();
    referenceRequest.current = controller;
    const target = selected.current;
    const g = epoch.current;
    const valid = () =>
      !controller.signal.aborted &&
      selected.current === target &&
      epoch.current === g;
    void api<MaintenanceReference>(url.replace(/^\/api/, ""), {
      signal: controller.signal,
    })
      .then((value) => {
        if (valid()) setReference(value);
      })
      .catch((e: Error) => {
        if (valid()) setError(e.message);
      });
  }
  async function ask(q = question) {
    const target = id;
    await act(async () => {
      const result = await api<MaintenanceAnswer>(
        `/cases/${target}/questions`,
        json({ question: q }),
      );
      if (selected.current === target) setReply(result);
    });
  }
  function uploadDocument(form: HTMLFormElement) {
    const body = new FormData(form);
    const target = id;
    setUploading(true);
    setUploadStatus("Uploading your PDF…");
    void act(async () => {
      await api(`/cases/${target}/documents`, { method: "POST", body });
      if (selected.current === target) {
        setUploading(false);
        form.reset();
        setUploadStatus(
          "Upload received. Follow the extraction status on the file below.",
        );
      }
    }).finally(() => setUploading(false));
  }
  function selectVariant(variant: string) {
    const target = id;
    void act(async () => {
      await api(`/cases/${target}/variant`, {
        ...json({ variant }),
        method: "PATCH",
      });
      if (selected.current !== target) return;
      const result = await api<MaintenanceAnswer>(
        `/cases/${target}/questions`,
        json({ question }),
      );
      if (selected.current === target) setReply(result);
    });
  }
  function openSavedAnswer(answerId: string) {
    const target = id;
    void act(async () => {
      const result = await api<MaintenanceAnswer>(
        `/cases/${target}/answers/${answerId}`,
      );
      if (selected.current === target) setReply(result);
    });
  }
  const docs = data?.documents || [];
  const activeFinding = data?.findings.find((f) => f.severity === "alert");
  const title = {
    overview: "Investigation overview",
    documents: "Source documents",
    maintenance: "Maintenance Q&A",
    report: "Buyer Report",
    cases: "Your investigations",
  }[view];
  if (isEntry)
    return (
      <PublicEntry
        records={
          activeFinding ? comparisonRecords(activeFinding, docs) : sampleRecords
        }
      />
    );
  return (
    <>
      <a className="skip-link" href="#workspace">
        Skip to workspace
      </a>
      <aside className="sidebar">
        <a className="brand" href="/">
          CarProof<span>AI</span>
        </a>
        <p className="eyebrow">EVIDENCE BEFORE ASSURANCE</p>
        <button className="workspace-link" onClick={() => switchView("cases")}>
          {publicDemo ? "Sample investigation" : "All investigations"}
          <span>{cases.length}</span>
        </button>
        <div className="navlabel">
          {publicDemo ? "READ-ONLY SAMPLE" : "YOUR VEHICLES"}
        </div>
        <nav aria-label="Vehicle cases">
          {cases.map((c) => (
            <button
              key={c.id}
              className={`case ${c.id === id && view !== "cases" ? "active" : ""}`}
              aria-current={
                c.id === id && view !== "cases" ? "page" : undefined
              }
              onClick={() => choose(c)}
            >
              <strong>{c.name}</strong>
              <small>
                {c.year} {c.model} · {c.variant || "Variant unknown"}
              </small>
            </button>
          ))}
        </nav>
        {!publicDemo && (
          <button className="new secondary" onClick={() => setShowNew(true)}>
            ＋ Create case
          </button>
        )}
        <div className="sidebarfoot">
          <span className="shield-mark">✓</span>
          <p>
            {publicDemo
              ? "A synthetic case. A real workflow."
              : "Your evidence stays in your workspace."}
          </p>
          <small>
            {publicDemo
              ? "No uploads or edits. Each visitor sees the same sample."
              : "Use original records to confirm every finding."}
          </small>
        </div>
      </aside>
      <main id="workspace" tabIndex={-1}>
        <header>
          <span>
            {publicDemo
              ? "PORTFOLIO / SAMPLE"
              : demoMode
                ? "LOCAL DEMO / SYNTHETIC"
                : "PRIVATE WORKSPACE"}
          </span>
          <div className="header-actions">
            <Badge tone={publicDemo ? "blue" : "neutral"}>
              {publicDemo
                ? "Synthetic · read-only"
                : demoMode
                  ? "Local demo"
                  : "Private"}
            </Badge>
            {user && (
              <details className="account">
                <summary aria-label="Account menu">Account</summary>
                <p className="account-email">{user.email}</p>
                <button onClick={signOut}>Sign out</button>
                <VerifyEmail email={user.email} verified={user.emailVerified} />
              </details>
            )}
          </div>
        </header>
        {error && (
          <div className="error" role="alert">
            <div>
              <strong>We couldn’t complete that action</strong>
              <p>{error}</p>
            </div>
            <button
              className="secondary"
              onClick={() => {
                setError("");
                void refresh();
              }}
            >
              Reload workspace
            </button>
            <button
              className="icon-button secondary"
              aria-label="Dismiss error"
              onClick={() => setError("")}
            >
              ✕
            </button>
          </div>
        )}
        {view === "cases" ? (
          !publicDemo && comparing ? (
            <CaseComparison
              cases={cases}
              close={() => setComparing(false)}
              open={choose}
            />
          ) : (
            <CaseList
              cases={cases}
              caseDocuments={caseDocuments}
              loading={loading}
              publicDemo={publicDemo}
              createCase={() => setShowNew(true)}
              choose={choose}
              compare={
                !publicDemo && cases.length >= 2
                  ? () => setComparing(true)
                  : undefined
              }
            />
          )
        ) : (
          <>
            {loading && !data ? (
              <div className="loading" role="status">
                Opening the case and its evidence…
              </div>
            ) : !data ? (
              <Empty
                title="No investigation selected"
                action={
                  <button onClick={() => switchView("cases")}>
                    View investigations
                  </button>
                }
              >
                Open a case or create one to begin reviewing records.
              </Empty>
            ) : (
              <>
                <div className="title investigation-title">
                  <div>
                    <p className="eyebrow">{data.case.name}</p>
                    <h1>
                      {data.case.year} {data.case.make} {data.case.model}
                    </h1>
                    <p>
                      <Badge>
                        {data.case.variant || "Variant unconfirmed"}
                      </Badge>
                      <span className="divider">/</span>
                      {docs.length} source{" "}
                      {docs.length === 1 ? "document" : "documents"}
                    </p>
                  </div>
                  {!publicDemo && (
                    <button
                      className="secondary case-delete no-print"
                      disabled={busy}
                      onClick={() =>
                        setDeleting({
                          kind: "case",
                          id: data.case.id,
                          name: data.case.name,
                        })
                      }
                    >
                      Delete case
                    </button>
                  )}
                </div>
                <nav className="case-tabs no-print" aria-label="Case views">
                  {(
                    [
                      ["overview", "Overview"],
                      ["documents", "Documents"],
                      ["maintenance", "Maintenance Q&A"],
                      ["report", "Buyer Report"],
                    ] as [View, string][]
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      aria-pressed={view === key}
                      onClick={() => switchView(key)}
                    >
                      {label}
                      {key === "documents" && <span>{docs.length}</span>}
                    </button>
                  ))}
                </nav>
                <div
                  className={`view-heading no-print ${view === "overview" || view === "report" ? "context-heading" : ""}`}
                >
                  <h2>{title}</h2>
                  <p>
                    {
                      {
                        overview: "Start with what needs an explanation.",
                        documents:
                          "Every fact stays linked to its original page.",
                        maintenance:
                          "Ask a question. Check the supporting source.",
                        report:
                          "Take these follow-ups to the seller or your inspection.",
                        cases: "",
                      }[view]
                    }
                  </p>
                </div>
                {view === "report" ? (
                  <BuyerReport
                    key={id}
                    caseId={id}
                    readOnly={publicDemo}
                    revision={data.evidenceVersion}
                    onCitation={setPreview}
                    onReference={openReference}
                    onInvestigation={() => switchView("maintenance")}
                    analysis={data.intelligence}
                    purchasePlan={data.purchasePlan}
                    onPlanSave={() => void refresh()}
                  />
                ) : view === "overview" ? (
                  <>
                    <CaseOverview
                      findings={data.findings}
                      docs={docs}
                      publicDemo={publicDemo}
                      setPreview={setPreview}
                      citation={citation}
                      switchView={switchView}
                    />
                    {data.intelligence && (
                      <VehicleIntelligence
                        analysis={data.intelligence}
                        open={setPreview}
                        openReference={openReference}
                        openReport={() => switchView("report")}
                        onConfirm={
                          publicDemo
                            ? undefined
                            : (recordId, confirmed) => {
                                void act(async () => {
                                  await api(
                                    `/cases/${id}/service-confirmations/${recordId}`,
                                    { ...json({ confirmed }), method: "PUT" },
                                  );
                                });
                              }
                        }
                        busy={busy}
                      />
                    )}
                  </>
                ) : view === "documents" ? (
                  <CaseDocuments
                    docs={docs}
                    publicDemo={publicDemo}
                    busy={busy}
                    uploading={uploading}
                    uploadStatus={uploadStatus}
                    onUpload={uploadDocument}
                    onDelete={(doc) =>
                      setDeleting({
                        kind: "document",
                        id: doc.id,
                        name: doc.name,
                      })
                    }
                    onRetry={(id) =>
                      void act(async () => {
                        await api(`/documents/${id}/retry`, json({}));
                      })
                    }
                    onCorrect={setCorrection}
                    setPreview={setPreview}
                    citation={citation}
                  />
                ) : (
                  <MaintenanceView
                    publicDemo={publicDemo}
                    busy={busy}
                    hasMileageFinding={!!activeFinding}
                    variant={data.case.variant}
                    question={question}
                    setQuestion={setQuestion}
                    ask={ask}
                    reply={reply}
                    answers={answers}
                    citation={citation}
                    openReference={openReference}
                    onVariant={selectVariant}
                    onSavedAnswer={openSavedAnswer}
                  />
                )}
              </>
            )}
          </>
        )}
      </main>
      {showNew && (
        <Dialog
          title="Create an investigation"
          onClose={() => setShowNew(false)}
        >
          <p>
            Start with the vehicle details. You can add source documents next.
          </p>
          <form
            className="newform"
            onSubmit={(e) => {
              e.preventDefault();
              const values = Object.fromEntries(new FormData(e.currentTarget));
              void act(async () => {
                const c = await api<Case>("/cases", json(values));
                choose(c);
                setShowNew(false);
              });
            }}
          >
            <label className="full">
              Case name
              <input
                name="name"
                required
                maxLength={150}
                placeholder="e.g. The Swift from the dealer"
              />
            </label>
            <fieldset>
              <legend>Vehicle details</legend>
              <label>
                Make
                <input name="make" required placeholder="Maruti Suzuki" />
              </label>
              <label>
                Model
                <input name="model" required placeholder="Swift" />
              </label>
              <label>
                Year
                <input
                  name="year"
                  type="number"
                  min={1950}
                  max={2030}
                  required
                  placeholder="2019"
                />
              </label>
              <label>
                Variant
                <input name="variant" placeholder="e.g. Petrol" />
              </label>
            </fieldset>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <div className="form-actions">
              <button
                className="secondary"
                type="button"
                onClick={() => setShowNew(false)}
              >
                Cancel
              </button>
              <button type="submit" disabled={busy}>
                {busy ? "Creating…" : "Create case"}
              </button>
            </div>
          </form>
        </Dialog>
      )}
      {correction && (
        <Dialog
          title="Review extracted fields"
          onClose={() => setCorrection(null)}
        >
          <p>
            Compare these values with {correction.doc.name}, page{" "}
            {correction.fact.page}. Leave uncertain values blank.
          </p>
          <blockquote>{correction.fact.excerpt}</blockquote>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const values = Object.fromEntries(new FormData(e.currentTarget));
              void act(async () => {
                await api(
                  `/documents/${correction.doc.id}/facts/${correction.index}`,
                  {
                    ...json({
                      ...correction.fact,
                      km: values.km === "" ? null : Number(values.km),
                      date: values.date || null,
                      identity: String(values.identity).toUpperCase() || null,
                    }),
                    method: "PATCH",
                  },
                );
                setCorrection(null);
              });
            }}
          >
            <label>
              Odometer (km)
              <input
                name="km"
                type="number"
                min={0}
                step="any"
                defaultValue={correction.fact.km ?? ""}
              />
            </label>
            <label>
              Document date
              <input
                name="date"
                type="date"
                defaultValue={correction.fact.date || ""}
              />
            </label>
            <label>
              Registration / VIN
              <input
                name="identity"
                defaultValue={correction.fact.identity || ""}
              />
            </label>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <p className="muted">
              The original page and excerpt are preserved. Updated evidence may
              reopen report follow-ups.
            </p>
            <div className="form-actions">
              <button
                className="secondary"
                type="button"
                onClick={() => setCorrection(null)}
              >
                Cancel
              </button>
              <button type="submit" disabled={busy}>
                Save corrections
              </button>
            </div>
          </form>
        </Dialog>
      )}
      {reference && (
        <Dialog
          title="Maintenance source"
          onClose={dismissReference}
          className="reference-dialog"
        >
          <Badge tone={reference.synthetic ? "amber" : "blue"}>
            {reference.synthetic
              ? "Synthetic content · not an OEM manual"
              : "Reference evidence"}
          </Badge>
          <h3>{reference.title}</h3>
          <p>
            {reference.make} {reference.model} · {reference.variant} ·{" "}
            {reference.yearFrom}–{reference.yearTo}
          </p>
          <p className="muted">
            {reference.section} · Source ID: {reference.sourceId}
          </p>
          <h3>Supporting excerpt</h3>
          <blockquote>{reference.excerpt}</blockquote>
          <details>
            <summary>Read the original passage</summary>
            <p>{reference.text}</p>
          </details>
        </Dialog>
      )}
      {preview && (
        <EvidenceDialog
          preview={preview}
          docs={docs}
          activeFinding={activeFinding}
          setPreview={setPreview}
        />
      )}
      {deleting && (
        <Dialog
          title={`Delete ${deleting.kind}?`}
          onClose={() => {
            if (!busy) setDeleting(null);
          }}
        >
          <p>
            Delete <strong>{deleting.name}</strong>?{" "}
            {deleting.kind === "case"
              ? "This removes the case, all its documents, extracted facts, saved answers, report progress and private notes."
              : "This removes the document and its extracted facts. Saved answers, report progress and private notes for this case will be cleared so old evidence cannot be reused."}
          </p>
          <p>
            Original files become inaccessible immediately. Storage cleanup runs
            in the background. This cannot be undone.
          </p>
          <button
            className="secondary"
            disabled={busy}
            onClick={() => setDeleting(null)}
          >
            Cancel
          </button>{" "}
          <button
            disabled={busy}
            onClick={() =>
              void act(async () => {
                await api(
                  `/${deleting.kind === "case" ? "cases" : "documents"}/${deleting.id}`,
                  { method: "DELETE" },
                );
                setPreview(null);
                setReference(null);
                setReply(null);
                setCorrection(null);
                referenceRequest.current?.abort();
                clearDetail();
                setDeleting(null);
              })
            }
          >
            {busy ? "Deleting…" : `Delete ${deleting.kind}`}
          </button>
        </Dialog>
      )}
    </>
  );
}

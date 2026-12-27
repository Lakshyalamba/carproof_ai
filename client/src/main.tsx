import { createPoller } from "./polling";
import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Case, Doc, Fact, Finding, Citation } from "../../server/domain";
import "./style.css";
import { AuthBoundary, VerifyEmail } from "./AuthBoundary";
import { api } from "./request";
import { BuyerReport } from "./BuyerReport";
import { PdfPagePreview } from "./PdfPagePreview";
import { Badge, Dialog, Empty, dateLabel } from "./ui";
import {
  RecordComparison,
  comparisonRecords,
  sampleRecords,
} from "./RecordComparison";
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
const statusLabel: Record<string, string> = {
  ready: "Ready to review",
  review: "Needs review",
  processing: "Extracting evidence",
  failed: "Extraction failed",
};
function PublicEntry({
  records = sampleRecords,
}: {
  records?: import("./RecordComparison").ComparisonRecord[];
}) {
  const [signInInfo, setSignInInfo] = useState(false);
  const configuredWorkspace = import.meta.env.VITE_PRIVATE_WORKSPACE_URL;
  const workspaceUrl =
    configuredWorkspace ||
    (["localhost", "127.0.0.1"].includes(location.hostname)
      ? `${location.protocol}//${location.hostname}:3004/`
      : "");
  const safeWorkspaceUrl =
    workspaceUrl &&
    (() => {
      try {
        const u = new URL(workspaceUrl);
        return (
          u.protocol === "https:" ||
          (u.protocol === "http:" &&
            ["localhost", "127.0.0.1"].includes(u.hostname))
        );
      } catch {
        return false;
      }
    })();
  return (
    <div className="public-entry">
      <nav>
        <a className="brand" href="/">
          CarProof<span>AI</span>
        </a>
        {safeWorkspaceUrl ? (
          <a className="text-button" href={workspaceUrl}>
            Sign in
          </a>
        ) : (
          <button className="text-button" onClick={() => setSignInInfo(true)}>
            Sign in
          </button>
        )}
      </nav>
      <main>
        <div className="entry-copy">
          <p className="eyebrow">VEHICLE INVESTIGATION WORKSPACE</p>
          <h1>Know which questions to ask before you buy.</h1>
          <p className="lead">
            Compare a used car’s records, inspect the evidence, and take a
            specific checklist to the seller.
          </p>
          <a className="button" href="/demo?case=mileage">
            Open sample investigation
          </a>
          <p className="muted">
            Read-only sample · Synthetic documents · No sign-in required
          </p>
        </div>
        <div className="entry-example">
          <div className="sample-vehicle">
            <span>Sample investigation</span>
            <strong>2019 Maruti Suzuki Swift · Petrol</strong>
          </div>
          <RecordComparison records={records} preview />
        </div>
        <div className="entry-steps">
          <p>
            <b>Compare the records</b>
            <br />
            Dates, odometer readings and vehicle identity in one place.
          </p>
          <p>
            <b>Inspect the original page</b>
            <br />
            Open the source behind each finding.
          </p>
          <p>
            <b>Prepare for the seller</b>
            <br />
            Ask for the evidence that would resolve the uncertainty.
          </p>
        </div>
      </main>
      <footer>
        CarProof AI · Evidence before assurance. Private workspaces stay
        separate from the sample.
      </footer>
      {signInInfo && (
        <Dialog
          title="Private workspace sign-in"
          onClose={() => setSignInInfo(false)}
        >
          <p>
            The public sample is read-only and does not connect to private
            accounts. Sign in through your separate CarProof workspace to upload
            records and save private notes.
          </p>
          <p className="muted">
            For local development, start the live app using the README’s sign-in
            setup. This sample never asks for your password.
          </p>
          <button onClick={() => setSignInInfo(false)}>Back to sample</button>
        </Dialog>
      )}
    </div>
  );
}
function App({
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
  const [cases, setCases] = useState<Case[]>([]),
    [caseDocuments, setCaseDocuments] = useState<Doc[]>([]),
    [id, setId] = useState(
      new URLSearchParams(location.search).get("case") ||
        (demoMode ? "mileage" : ""),
    ),
    [view, setView] = useState<View>(() =>
      !demoMode && !new URLSearchParams(location.search).has("case")
        ? "cases"
        : viewFromUrl(),
    ),
    [data, setData] = useState<{
      case: Case;
      documents: Doc[];
      findings: Finding[];
      evidenceVersion?: string;
    } | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [preview, setPreview] = useState<Citation | null>(null),
    [reference, setReference] = useState<any>(null),
    [question, setQuestion] = useState("What maintenance might be due?"),
    [reply, setReply] = useState<any>(null),
    [busy, setBusy] = useState(false),
    [showNew, setShowNew] = useState(false),
    [correction, setCorrection] = useState<{
      doc: Doc;
      fact: Fact;
      index: number;
    } | null>(null),
    [answers, setAnswers] = useState<{ id: string; question: string }[]>([]),
    [uploading, setUploading] = useState(false),
    [uploadStatus, setUploadStatus] = useState(""),
    [deleting, setDeleting] = useState<{
      kind: "case" | "document";
      id: string;
      name: string;
    } | null>(null);
  const selected = useRef(id),
    epoch = useRef(0),
    poller = useRef<ReturnType<typeof createPoller> | null>(null);
  selected.current = id;
  const isEntry =
    publicDemo &&
    location.pathname !== "/demo" &&
    location.pathname !== "/demo/";
  function switchView(next: View) {
    setView(next);
    history.replaceState(
      null,
      "",
      `${location.pathname}?case=${encodeURIComponent(id)}${{ report: "#buyer-report", documents: "#documents", maintenance: "#maintenance", cases: "#cases", overview: "" }[next]}`,
    );
  }
  function choose(c: Case) {
    selected.current = c.id;
    setId(c.id);
    setError("");
    setView("overview");
    history.replaceState(null, "", `?case=${encodeURIComponent(c.id)}`);
  }
  async function refresh() {
    await poller.current?.refresh();
  }
  useEffect(() => {
    epoch.current++;
    setLoading(true);
    setData(null);
    setReply(null);
    setAnswers([]);
    setPreview(null);
    setReference(null);
    setUploadStatus("");
    setDeleting(null);
    let documents: Doc[] = [];
    let version: string | undefined;
    const controller = createPoller({
      visible: () => !document.hidden,
      interval: () => {
        const pending = documents.filter((d) => d.status === "processing");
        if (pending.some((d) => d.job?.state !== "pending")) return 5000;
        const wait = Math.min(
          ...pending.map((d) => Date.parse(d.job?.retryAt || "") - Date.now()),
        );
        return Number.isFinite(wait)
          ? Math.min(60000, Math.max(5000, wait))
          : 5000;
      },
      run: async (full, signal) => {
        const g = epoch.current;
        const valid = () =>
          g === epoch.current && selected.current === id && !signal.aborted;
        try {
          if (full) {
            const s = await api("/cases?summary=1", { signal });
            if (!valid()) return false;
            setCases(s.cases);
            setCaseDocuments(s.documents);
            documents = s.documents;
            if (!s.cases.some((c: Case) => c.id === id)) {
              setData(null);
              setAnswers([]);
              setId(s.cases[0]?.id || "");
              if (!s.cases.length) setView("cases");
              return false;
            }
            const [d, a] = await Promise.all([
              api(`/cases/${id}`, { signal }),
              api(`/cases/${id}/answers`, { signal }),
            ]);
            if (!valid()) return false;
            if (version && version !== d.evidenceVersion) {
              setReply(null);
              setReference(null);
            }
            version = d.evidenceVersion;
            setData(d);
            setAnswers(a);
            setPreview((p) =>
              p && !d.documents.some((doc: Doc) => doc.id === p.documentId)
                ? null
                : p,
            );
          } else {
            const pending = documents
              .filter((d) => d.status === "processing")
              .slice(0, 100);
            if (!pending.length) return false;
            const rows = await api(
              `/extraction-jobs?ids=${encodeURIComponent(pending.map((d) => d.id).join(","))}`,
              { signal },
            );
            if (!valid()) return false;
            const changed = pending.some((d) => {
              const row = rows.find((r: any) => r.documentId === d.id);
              return !row || row.status !== d.status;
            });
            documents = documents.flatMap((d) => {
              if (!pending.some((p) => p.id === d.id)) return [d];
              const row = rows.find((r: any) => r.documentId === d.id);
              return row
                ? [{ ...d, status: row.status, job: { ...d.job, ...row } }]
                : [];
            });
            setCaseDocuments(documents);
            if (changed) {
              const d = await api(`/cases/${id}`, { signal });
              if (!valid()) return false;
              if (version && version !== d.evidenceVersion) {
                setReply(null);
                setReference(null);
              }
              version = d.evidenceVersion;
              setData(d);
              setPreview((p) =>
                p && !d.documents.some((doc: Doc) => doc.id === p.documentId)
                  ? null
                  : p,
              );
            } else
              setData((current) =>
                current
                  ? {
                      ...current,
                      documents: current.documents.map(
                        (d) => documents.find((x) => x.id === d.id) || d,
                      ),
                    }
                  : current,
              );
          }
          if (valid()) setError("");
          return documents.some((d) => d.status === "processing");
        } catch (e) {
          if (valid()) setError((e as Error).message);
          if (valid() && !full) void controller.refresh();
          return documents.some((d) => d.status === "processing");
        } finally {
          if (valid()) setLoading(false);
        }
      },
    });
    poller.current = controller;
    void controller.refresh();
    const visible = () => controller.visibilityChanged();
    const nav = () => {
      if (location.hash !== "#workspace") setView(viewFromUrl());
    };
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("hashchange", nav);
    return () => {
      epoch.current++;
      controller.stop();
      if (poller.current === controller) poller.current = null;
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("hashchange", nav);
    };
  }, [id]);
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
  function openReference(url: string) {
    const target = selected.current,
      g = epoch.current;
    void api(url.replace(/^\/api/, ""))
      .then((value) => {
        if (selected.current === target && epoch.current === g)
          setReference(value);
      })
      .catch((e: Error) => {
        if (selected.current === target && epoch.current === g)
          setError(e.message);
      });
  }
  async function ask(q = question) {
    const target = id;
    await act(async () => {
      const result = await api(
        `/cases/${target}/questions`,
        json({ question: q }),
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
          ▤ &nbsp; {publicDemo ? "Sample investigation" : "All investigations"}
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
                <button onClick={() => setShowNew(true)}>Create case</button>
              )}
            </div>
            {loading ? (
              <div className="loading" role="status">
                Loading your investigations…
              </div>
            ) : !cases.length ? (
              <Empty
                title="Your first investigation starts here"
                action={
                  <button onClick={() => setShowNew(true)}>Create case</button>
                }
              >
                Add the car you’re considering, then upload its listing and
                service records.
              </Empty>
            ) : (
              <div className="case-list">
                {cases.map((c) => (
                  <button
                    className="case-card"
                    key={c.id}
                    onClick={() => choose(c)}
                  >
                    <div className="case-row-title">
                      <h2>{c.name}</h2>
                      <p>
                        {c.year} {c.make} {c.model} ·{" "}
                        {c.variant || "Variant unconfirmed"}
                      </p>
                    </div>
                    <div className="case-row-meta">
                      <span>
                        {caseDocuments.filter((d) => d.caseId === c.id).length}{" "}
                        source documents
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
                                    d.caseId === c.id &&
                                    d.status === "processing",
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
                <div className="title">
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
                </div>
                {!publicDemo && (
                  <button
                    className="secondary no-print"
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
                  />
                ) : view === "overview" ? (
                  <>
                    <div className="overview-layout">
                      <section>
                        <div className="card findings-card">
                          {!data.findings.length && (
                            <div className="good">
                              <strong>No decreasing mileage detected</strong>
                              <p>
                                The available linked records are consistent on
                                this check. Other faults or missing history may
                                still exist.
                              </p>
                            </div>
                          )}
                          {data.findings.map((f, i) =>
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
                                    <React.Fragment key={index}>
                                      {citation(c)}
                                    </React.Fragment>
                                  ))}
                                </div>
                              </article>
                            ),
                          )}
                          <button
                            className="report-entry"
                            onClick={() => switchView("report")}
                          >
                            Open Buyer Report · Questions for the seller
                          </button>
                        </div>
                        <div className="card">
                          <div className="sectionhead">
                            <h2>Evidence timeline</h2>
                            <button
                              className="quiet"
                              onClick={() => switchView("documents")}
                            >
                              All documents
                            </button>
                          </div>
                          {!docs.length ? (
                            <Empty title="Build the evidence trail">
                              Upload a listing, service invoice or inspection
                              report in Documents.
                            </Empty>
                          ) : (
                            docs
                              .flatMap((d) => d.facts.map((f) => ({ d, f })))
                              .sort((a, b) =>
                                (a.f.date || "9999").localeCompare(
                                  b.f.date || "9999",
                                ),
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
                                      {f.identity ||
                                        "Vehicle identifier unknown"}{" "}
                                      ·{" "}
                                      {f.items.join(", ") ||
                                        "No service work documented"}
                                    </p>
                                    {f.reviewReasons?.length ? (
                                      <p className="reviewstatus">
                                        Needs review ·{" "}
                                        {f.reviewReasons.join(" ")}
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
                                tone={
                                  docs.some((d) => d.kind === kind)
                                    ? "neutral"
                                    : "amber"
                                }
                              >
                                {docs.filter((d) => d.kind === kind).length ||
                                  "Missing"}
                              </Badge>
                            </div>
                          ))}
                          <button
                            className="secondary"
                            onClick={() => switchView("documents")}
                          >
                            {publicDemo
                              ? "Explore source documents"
                              : "Add evidence"}
                          </button>
                        </div>
                        <div className="note">
                          <h3>Evidence, not a verdict</h3>
                          <p>
                            A finding is a reason to investigate. Missing
                            records stay unknown. Confirm the original documents
                            with the seller.
                          </p>
                          {publicDemo && (
                            <p>
                              All records and maintenance references in this
                              sample are synthetic.
                            </p>
                          )}
                        </div>
                      </section>
                    </div>
                  </>
                ) : view === "documents" ? (
                  <>
                    <div className="documents-layout">
                      <section className="card">
                        <h2>
                          {publicDemo
                            ? "Sample source files"
                            : "Upload evidence"}
                        </h2>
                        <p className="muted">
                          {publicDemo
                            ? "Original synthetic PDFs. Explore their pages without changing the sample."
                            : "PDFs up to 10 MB · Text, scanned and mixed pages supported."}
                        </p>
                        {!publicDemo && (
                          <form
                            className="upload"
                            onSubmit={(e) => {
                              e.preventDefault();
                              const form = e.currentTarget,
                                body = new FormData(form),
                                target = id;
                              setUploading(true);
                              setUploadStatus("Uploading your PDF…");
                              void act(async () => {
                                await api(`/cases/${target}/documents`, {
                                  method: "POST",
                                  body,
                                });
                                if (selected.current === target) {
                                  setUploading(false);
                                  form.reset();
                                  setUploadStatus(
                                    "Upload received. Follow the extraction status on the file below.",
                                  );
                                }
                              }).finally(() => setUploading(false));
                            }}
                          >
                            <label>
                              Document type
                              <select name="kind">
                                <option value="listing">Vehicle listing</option>
                                <option value="service">Service invoice</option>
                                <option value="inspection">
                                  Inspection report
                                </option>
                              </select>
                            </label>
                            <p className="muted">
                              Choose what the PDF represents so gaps in your
                              records are clear.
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
                            <button disabled={busy || uploading}>
                              {uploading ? "Uploading…" : "Upload evidence"}
                            </button>
                            {uploading && (
                              <progress aria-label="Uploading document" />
                            )}
                            <p role="status">{uploadStatus}</p>
                          </form>
                        )}
                        {!docs.length && (
                          <Empty title="No documents yet">
                            Start with the vehicle listing, then add dated
                            service records.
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
                                onClick={() =>
                                  setDeleting({
                                    kind: "document",
                                    id: d.id,
                                    name: d.name,
                                  })
                                }
                              >
                                Delete document
                              </button>
                            )}
                            {(d.status === "failed" ||
                              (d.status === "processing" && !d.job)) &&
                              d.retryable !== false &&
                              !publicDemo && (
                                <button
                                  disabled={busy}
                                  onClick={() =>
                                    void act(async () => {
                                      await api(
                                        `/documents/${d.id}/retry`,
                                        json({}),
                                      );
                                    })
                                  }
                                >
                                  {d.status === "processing"
                                    ? "Retry stalled extraction"
                                    : "Retry extraction"}
                                </button>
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
                                          : f.extractionMethod ===
                                              "external-ocr"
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
                                        Needs review ·{" "}
                                        {f.reviewReasons.join(" ")}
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
                                          setCorrection({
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
                          Uncertain values stay unknown until reviewed against
                          the original page.
                        </p>
                      </section>
                    </div>
                  </>
                ) : (
                  <section className="maintenance-layout">
                    <div className="card">
                      <p className="eyebrow">ASK ABOUT THIS VEHICLE</p>
                      <h2>What would you like to verify?</h2>
                      <p className="muted">
                        {publicDemo
                          ? "Sample answers use synthetic fixtures. No live AI or vector retrieval is exercised."
                          : "Answers use this case and references matching its make, model, year and variant."}
                      </p>
                      <div className="suggestions">
                        {[
                          ...(data.findings.some((f) => f.severity === "alert")
                            ? ["Why is this mileage flagged?"]
                            : []),
                          "What maintenance might be due?",
                          "What service work is documented?",
                        ].map((q) => (
                          <button
                            className="quiet"
                            key={q}
                            onClick={() => setQuestion(q)}
                          >
                            {q}
                          </button>
                        ))}
                      </div>
                      <form
                        className="ask"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void ask();
                        }}
                      >
                        <label className="question-label">
                          Your question
                          <textarea
                            aria-label="Question"
                            value={question}
                            onChange={(e) => setQuestion(e.target.value)}
                            required
                            maxLength={2000}
                          />
                        </label>
                        <button disabled={busy}>
                          {busy ? "Checking evidence…" : "Ask CarProof"}
                        </button>
                      </form>
                      {busy && (
                        <p role="status" className="loading">
                          Checking the records and applicable references…
                        </p>
                      )}
                      {reply ? (
                        <div className={`answer state-${reply.state}`}>
                          <div className="sectionhead">
                            <h3>
                              {(
                                {
                                  answered: "Evidence-backed response",
                                  ambiguous_variant:
                                    "Confirm the vehicle variant",
                                  unavailable: "Reference evidence unavailable",
                                  provider_error:
                                    "Provider temporarily unavailable",
                                  provider_unavailable:
                                    "Provider temporarily unavailable",
                                  grounding_failed:
                                    "The answer could not be verified",
                                  insufficient_evidence:
                                    "More evidence is needed",
                                } as Record<string, string>
                              )[reply.state] || "Evidence needs attention"}
                            </h3>
                            <Badge
                              tone={
                                reply.state === "answered" ? "blue" : "amber"
                              }
                            >
                              {reply.state === "answered"
                                ? "Sources checked"
                                : "Needs follow-up"}
                            </Badge>
                          </div>
                          <p className="asked-question">{reply.question}</p>
                          <p className="mode-label">{reply.mode}</p>
                          <div
                            className="answer-prose"
                            role={
                              reply.state !== "answered" ? "status" : undefined
                            }
                          >
                            {reply.text
                              .split(/\n\s*\n/)
                              .map((paragraph: string, index: number) => (
                                <div className="answer-claim" key={index}>
                                  <p>{paragraph}</p>
                                  {reply.references
                                    .filter((r: any) =>
                                      paragraph.includes(r.excerpt),
                                    )
                                    .map((r: any) => (
                                      <button
                                        key={r.passageId}
                                        className="source-action"
                                        onClick={() => openReference(r.url)}
                                      >
                                        View supporting source · {r.section}
                                      </button>
                                    ))}
                                </div>
                              ))}
                          </div>
                          {reply.retryable && (
                            <button
                              disabled={busy}
                              onClick={() => void ask(reply.question)}
                            >
                              Retry question
                            </button>
                          )}
                          {reply.state === "ambiguous_variant" && (
                            <div
                              className="variantchoices"
                              aria-label="Select vehicle variant"
                            >
                              {reply.variants.map((variant: string) => (
                                <button
                                  disabled={busy}
                                  key={variant}
                                  onClick={() =>
                                    void act(async () => {
                                      await api(`/cases/${id}/variant`, {
                                        ...json({ variant }),
                                        method: "PATCH",
                                      });
                                      setReply(
                                        await api(
                                          `/cases/${id}/questions`,
                                          json({ question }),
                                        ),
                                      );
                                    })
                                  }
                                >
                                  Select {variant}
                                </button>
                              ))}
                            </div>
                          )}
                          <div className="sources">
                            {reply.citations.map((c: Citation, i: number) => (
                              <React.Fragment key={i}>
                                {citation(c)}
                              </React.Fragment>
                            ))}
                          </div>
                          {reply.references.map((r: any, index: number) => (
                            <details className="reference-detail" key={index}>
                              <summary>
                                {r.section} · {r.variant}
                                {r.synthetic ? " · Synthetic reference" : ""}
                              </summary>
                              <h4>{r.title}</h4>
                              <p>{r.excerpt}</p>
                              <button
                                className="source-action"
                                onClick={() => openReference(r.url)}
                              >
                                Open maintenance source · {r.section}
                              </button>
                              <small>
                                {r.sourceId}
                                {r.synthetic ? " · Not an OEM manual" : ""}
                              </small>
                            </details>
                          ))}
                        </div>
                      ) : (
                        <div className="qa-empty">
                          <h3>Start with a question about these records.</h3>
                          <p>
                            Every supported answer includes sources you can
                            inspect. Missing evidence and uncertain variants
                            stay explicit.
                          </p>
                        </div>
                      )}
                    </div>
                    <section>
                      {answers.length > 0 && (
                        <div className="card saved-answers">
                          <h2>Saved questions</h2>
                          {answers.map((a) => (
                            <button
                              className="secondary"
                              key={a.id}
                              onClick={() =>
                                void act(async () =>
                                  setReply(
                                    await api(`/cases/${id}/answers/${a.id}`),
                                  ),
                                )
                              }
                            >
                              {a.question || "Saved answer"}
                            </button>
                          ))}
                        </div>
                      )}
                      <div className="note">
                        <h3>The right variant matters</h3>
                        <p>
                          Petrol and Diesel versions can have different service
                          intervals. Confirm the engine variant before relying
                          on a maintenance schedule.
                        </p>
                        <Badge tone={data.case.variant ? "neutral" : "amber"}>
                          {data.case.variant || "Variant not confirmed"}
                        </Badge>
                      </div>
                    </section>
                  </section>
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
                const c = await api("/cases", json(values));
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
                autoFocus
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
              <button disabled={busy}>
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
              <button disabled={busy}>Save corrections</button>
            </div>
          </form>
        </Dialog>
      )}
      {reference && (
        <Dialog
          title="Maintenance source"
          onClose={() => setReference(null)}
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
                {(activeFinding
                  ? comparisonRecords(activeFinding, docs)
                  : []
                ).map((record) => (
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
                ))}
              </div>
              <p className="muted">
                {activeFinding
                  ? "Inspect both original pages. A discrepancy is a reason to ask for clarification, not a purchase verdict."
                  : "Compare the extracted facts with the original page before relying on this record."}
              </p>
            </section>
            <section className="evidence-page">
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
                    <a
                      target="_blank"
                      rel="noreferrer"
                      href={`/api/documents/${preview.documentId}/file#page=${preview.page}`}
                    >
                      Open original PDF in a new tab
                    </a>
                  </details>
                }
              />
            </section>
          </div>
        </Dialog>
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
                epoch.current++;
                setPreview(null);
                setReference(null);
                setReply(null);
                setCorrection(null);
                setData(null);
                setLoading(true);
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
createRoot(document.getElementById("root")!).render(
  <AuthBoundary>
    {(session, signOut) => (
      <App
        demoMode={session.mode === "demo"}
        publicDemo={session.publicDemo}
        user={session.user}
        signOut={signOut}
      />
    )}
  </AuthBoundary>,
);

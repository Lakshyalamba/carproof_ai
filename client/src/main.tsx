import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Case, Doc, Finding, Citation } from "../../server/domain";
import "./style.css";
async function api(url: string, options?: RequestInit) {
  const r = await fetch("/api" + url, options);
  const data = await r.json();
  if (!r.ok) throw Error(data.error || "Request failed");
  return data;
}
const json = (body: unknown) => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
function App() {
  const [cases, setCases] = useState<Case[]>([]),
    [id, setId] = useState("mileage"),
    [data, setData] = useState<{
      case: Case;
      documents: Doc[];
      findings: Finding[];
    } | null>(null),
    [mode, setMode] = useState(""),
    [error, setError] = useState(""),
    [preview, setPreview] = useState<Citation | null>(null),
    [referencePreview, setReferencePreview] = useState<any>(null),
    [question, setQuestion] = useState("What maintenance might be due?"),
    [reply, setReply] = useState<any>(null),
    [busy, setBusy] = useState(false),
    [showNew, setShowNew] = useState(false);
  async function refresh() {
    try {
      const s = await api("/cases");
      setCases(s.cases);
      setMode(s.mode);
      if (id) setData(await api("/cases/" + id));
    } catch (e) {
      setError((e as Error).message);
    }
  }
  useEffect(() => {
    setReply(null);
    setPreview(null);
    setReferencePreview(null);
    void refresh();
    const t = setInterval(() => void refresh(), 3000);
    return () => clearInterval(t);
  }, [id]);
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
  function citation(c: Citation, label?: string) {
    return (
      <button className="citation" onClick={() => setPreview(c)}>
        {label || "Open source"} · p. {c.page}
      </button>
    );
  }
  return (
    <>
      <aside>
        <a className="brand" href="/">
          ◈ CarProof <span>AI</span>
        </a>
        <p className="eyebrow">BUY WITH A CLEARER PICTURE</p>
        <div className="navlabel">YOUR INVESTIGATIONS</div>
        {cases.map((c) => (
          <button
            key={c.id}
            className={"case " + (id === c.id ? "active" : "")}
            onClick={() => setId(c.id)}
          >
            <strong>{c.name}</strong>
            <small>
              {c.year} {c.model} · {c.variant || "Variant unknown"}
            </small>
          </button>
        ))}
        <button className="new" onClick={() => setShowNew(!showNew)}>
          ＋ New vehicle case
        </button>
        <div className="sidebarfoot">
          Evidence before assurance.
          <br />A finding is a reason to investigate.
        </div>
      </aside>
      <main>
        <header>
          <span>WORKSPACE / VEHICLE CASE</span>
          <span className="mode">{mode}</span>
        </header>
        {error && (
          <div role="alert" className="error">
            {error}
            <button onClick={() => setError("")}>Dismiss</button>
          </div>
        )}
        {showNew && (
          <form
            className="card newform"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void act(async () => {
                const c = await api("/cases", json(Object.fromEntries(f)));
                setId(c.id);
                setShowNew(false);
              });
            }}
          >
            <h2>Start an investigation</h2>
            {["name", "make", "model", "year", "variant"].map((n) => (
              <label key={n}>
                {n}
                <input
                  name={n}
                  required={n !== "variant"}
                  type={n === "year" ? "number" : "text"}
                  placeholder={
                    n === "name"
                      ? "e.g. My shortlisted Swift"
                      : n === "year"
                        ? "2019"
                        : n
                  }
                />
              </label>
            ))}
            <button disabled={busy}>Create case</button>
          </form>
        )}
        {!data ? (
          <p>Create a vehicle case to begin.</p>
        ) : (
          <>
            <div className="title">
              <div>
                <p className="eyebrow">VEHICLE INVESTIGATION</p>
                <h1>
                  {data.case.year} {data.case.make} {data.case.model}
                </h1>
                <p>
                  {data.case.variant || "Variant unconfirmed"}{" "}
                  <span className="divider">/</span> {data.case.name}
                </p>
              </div>
              <span className="casebadge">
                {data.documents.length} evidence files
              </span>
            </div>
            <div className="stats">
              <div>
                <span>Evidence collected</span>
                <strong>
                  {data.documents.filter((d) => d.status === "ready").length}
                  <small>documents ready</small>
                </strong>
              </div>
              <div>
                <span>Needs your attention</span>
                <strong>
                  {data.findings.length}
                  <small>investigation findings</small>
                </strong>
              </div>
              <div>
                <span>Maintenance reference</span>
                <strong className="textstat">
                  {data.case.variant ? "Check sources" : "Variant needed"}
                  <small>Matching source required</small>
                </strong>
              </div>
            </div>
            <div className="grid">
              <section className="left">
                <div className="card">
                  <div className="sectionhead">
                    <h2>Investigation findings</h2>
                    <span>DETERMINISTIC CHECKS</span>
                  </div>
                  {!data.findings.length && (
                    <div className="good">
                      No decreasing mileage detected in available linked
                      records. This does not certify the vehicle.
                    </div>
                  )}
                  {data.findings.map((f, i) => (
                    <article className={"finding " + f.severity} key={i}>
                      <span className="eyebrow">
                        {f.severity === "alert"
                          ? "REVIEW MILEAGE"
                          : "MISSING OR AMBIGUOUS EVIDENCE"}
                      </span>
                      <h3>{f.title}</h3>
                      <p>{f.detail}</p>
                      <div className="sources">
                        {f.citations.map((c, i) => (
                          <React.Fragment key={i}>
                            {citation(
                              c,
                              data.documents.find((d) => d.id === c.documentId)
                                ?.kind,
                            )}
                          </React.Fragment>
                        ))}
                      </div>
                    </article>
                  ))}
                </div>
                <div className="card">
                  <h2>Service & evidence timeline</h2>
                  <p className="muted">
                    Source dates and readings, in chronological order.
                  </p>
                  {data.documents
                    .flatMap((d) => d.facts.map((f, i) => ({ d, f, i })))
                    .sort((a, b) =>
                      (a.f.date || "9999").localeCompare(b.f.date || "9999"),
                    )
                    .map(({ d, f, i }) => (
                      <article className="timeline" key={d.id + i}>
                        <div className="date">
                          {f.date || "Unknown date"}
                          <small>{d.kind}</small>
                        </div>
                        <div>
                          <h3>
                            {f.km === null
                              ? "Unknown reading"
                              : f.km.toLocaleString() + " km"}
                          </h3>
                          {f.reviewReasons?.length ? (
                            <p className="reviewstatus" role="status">
                              Review required: {f.reviewReasons.join(" ")}
                            </p>
                          ) : null}
                          {f.extractionMethod && (
                            <small className="muted">
                              {
                                {
                                  "gemini-text": "Text PDF · AI extraction",
                                  "gemini-vision":
                                    "Scanned page · AI transcription",
                                  "external-ocr": "Scanned page · OCR",
                                  "demo-text": "Demo · text extraction",
                                  "demo-fixture":
                                    "Demo · synthetic scan fixture",
                                }[f.extractionMethod]
                              }
                            </small>
                          )}
                          {f.corrected && (
                            <small className="muted">
                              Buyer-corrected fields · original excerpt
                              preserved
                            </small>
                          )}
                          <p>
                            {f.identity || "Vehicle identifier unknown"} ·{" "}
                            {f.items.join(", ") || "No service work documented"}
                          </p>
                          {citation({
                            documentId: d.id,
                            page: f.page,
                            excerpt: f.excerpt,
                          })}
                          <button
                            className="quiet"
                            onClick={() => {
                              const value = prompt(
                                "Correct odometer reading (km), or blank for unknown",
                                String(f.km ?? ""),
                              );
                              if (value === null) return;
                              const date = prompt(
                                "Correct date (YYYY-MM-DD), or blank for unknown",
                                f.date || "",
                              );
                              if (date === null) return;
                              const identity = prompt(
                                "Correct registration / VIN, or blank for unknown",
                                f.identity || "",
                              );
                              if (identity === null) return;
                              void act(async () => {
                                await api(`/documents/${d.id}/facts/${i}`, {
                                  ...json({
                                    ...f,
                                    km: value === "" ? null : Number(value),
                                    date: date || null,
                                    identity: identity.toUpperCase() || null,
                                  }),
                                  method: "PATCH",
                                });
                              });
                            }}
                          >
                            Correct fields
                          </button>
                        </div>
                      </article>
                    ))}
                  {!data.documents.length && (
                    <p>No evidence yet. Upload the first document.</p>
                  )}
                </div>
                <div className="card">
                  <h2>Ask about this vehicle</h2>
                  <p className="muted">
                    Answers grounded in this case and matching references.
                  </p>
                  <div className="suggestions">
                    {[
                      "Why is this mileage flagged?",
                      "What maintenance might be due?",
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
                      void act(async () =>
                        setReply(
                          await api(
                            `/cases/${id}/questions`,
                            json({ question }),
                          ),
                        ),
                      );
                    }}
                  >
                    <input
                      aria-label="Question"
                      value={question}
                      onChange={(e) => setQuestion(e.target.value)}
                      required
                    />
                    <button disabled={busy}>
                      {busy ? "Working…" : "Ask CarProof"}
                    </button>
                  </form>
                  {reply && (
                    <div className="answer">
                      <span className="eyebrow">{reply.mode}</span>
                      <p
                        role={reply.state === "answered" ? undefined : "status"}
                      >
                        {reply.text}
                      </p>
                      {reply.retryable && (
                        <button
                          disabled={busy}
                          onClick={() =>
                            void act(async () =>
                              setReply(
                                await api(
                                  `/cases/${id}/questions`,
                                  json({ question: reply.question }),
                                ),
                              ),
                            )
                          }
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
                              key={variant}
                              disabled={busy}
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
                      <div>
                        {reply.citations.map((c: Citation, i: number) => (
                          <React.Fragment key={i}>{citation(c)}</React.Fragment>
                        ))}
                      </div>
                      {reply.references.map((r: any, i: number) => (
                        <blockquote key={i}>
                          <strong>{r.title}</strong>
                          <br />
                          {r.section}
                          <span className="synthetic">
                            {r.synthetic
                              ? "Synthetic evaluation content · not an OEM manual"
                              : "Reference evidence"}
                          </span>
                          <p>{r.excerpt}</p>
                          <a
                            className="citation"
                            href={r.url}
                            onClick={(e) => {
                              e.preventDefault();
                              void act(async () =>
                                setReferencePreview(
                                  await api(r.url.replace(/^\/api/, "")),
                                ),
                              );
                            }}
                          >
                            Open maintenance source · {r.section}
                          </a>
                          <small>
                            Source ID: {r.sourceId} · {r.variant}
                          </small>
                        </blockquote>
                      ))}
                      <small>
                        Tools exercised:{" "}
                        {Array.isArray(reply.calls)
                          ? reply.calls.join(", ")
                          : reply.calls}
                      </small>
                    </div>
                  )}
                </div>
              </section>
              <section>
                <div className="card">
                  <h2>Document desk</h2>
                  <p className="muted">PDF files · up to 10 MB each</p>
                  <form
                    className="upload"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const form = e.currentTarget;
                      const body = new FormData(form);
                      void act(async () => {
                        await api(`/cases/${id}/documents`, {
                          method: "POST",
                          body,
                        });
                        form.reset();
                      });
                    }}
                  >
                    <label>
                      Document type
                      <select name="kind">
                        <option value="listing">Listing</option>
                        <option value="service">Service invoice</option>
                        <option value="inspection">Inspection report</option>
                      </select>
                    </label>
                    <input
                      aria-label="PDF file"
                      name="file"
                      type="file"
                      accept="application/pdf"
                      required
                    />
                    <button disabled={busy}>Upload evidence</button>
                  </form>
                  {data.documents.map((d) => (
                    <div className="doc" key={d.id}>
                      <strong>{d.name}</strong>
                      <small>
                        {d.kind} · {d.status}
                      </small>
                      {d.error && <p className="error">{d.error}</p>}
                      <button
                        className="quiet"
                        onClick={() =>
                          setPreview({ documentId: d.id, page: 1, excerpt: "" })
                        }
                      >
                        Preview PDF
                      </button>
                      {d.status === "failed" && (
                        <button
                          onClick={() =>
                            void act(async () => {
                              await api(`/documents/${d.id}/retry`, json({}));
                            })
                          }
                        >
                          Retry
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                <div className="note">
                  <h3>What the evidence can tell you</h3>
                  <p>
                    Readings can conflict because of entry errors, mismatched
                    records, or other causes. Confirm the original documents and
                    vehicle identity with the seller.
                  </p>
                  <p>
                    Demo reference content is synthetic. Use the actual OEM
                    manual for buying or maintenance decisions.
                  </p>
                </div>
              </section>
            </div>
          </>
        )}
        {referencePreview && (
          <div className="overlay">
            <div
              className="preview referencepreview"
              role="dialog"
              aria-modal="true"
              aria-label="Maintenance source"
            >
              <div className="sectionhead">
                <h2>Maintenance source</h2>
                <button onClick={() => setReferencePreview(null)}>
                  Close reference
                </button>
              </div>
              <span className="synthetic">
                {referencePreview.synthetic
                  ? "Synthetic evaluation content · not an OEM manual"
                  : "Reference evidence"}
              </span>
              <h3>{referencePreview.title}</h3>
              <p>
                {referencePreview.make} {referencePreview.model} ·{" "}
                {referencePreview.variant} · {referencePreview.yearFrom}–
                {referencePreview.yearTo}
              </p>
              <p>
                {referencePreview.section} · Source ID:{" "}
                {referencePreview.sourceId}
              </p>
              <h3>Supporting excerpt</h3>
              <blockquote>{referencePreview.excerpt}</blockquote>
              <h3>Original reference passage</h3>
              <p>{referencePreview.text}</p>
            </div>
          </div>
        )}
        {preview && (
          <div className="overlay">
            <div className="preview">
              <div className="sectionhead">
                <h2>Source evidence · page {preview.page}</h2>
                <button onClick={() => setPreview(null)}>Close</button>
              </div>
              <p>{preview.excerpt}</p>
              <a
                target="_blank"
                rel="noreferrer"
                href={`/api/documents/${preview.documentId}/file#page=${preview.page}`}
              >
                Open original PDF in a new tab
              </a>
              <iframe
                title="Original source page"
                src={`/api/documents/${preview.documentId}/file#page=${preview.page}`}
              />
            </div>
          </div>
        )}
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);

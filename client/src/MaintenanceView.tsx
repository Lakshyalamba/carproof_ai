import React from "react";
import type { Citation } from "../../server/domain";
import type { MaintenanceAnswer, SavedAnswer } from "./workspace-api";
import { Badge } from "./ui";

export function MaintenanceView({
  publicDemo,
  busy,
  hasMileageFinding,
  variant,
  question,
  setQuestion,
  ask,
  reply,
  answers,
  citation,
  openReference,
  onVariant,
  onSavedAnswer,
}: {
  publicDemo: boolean;
  busy: boolean;
  hasMileageFinding: boolean;
  variant: string | undefined;
  question: string;
  setQuestion: (question: string) => void;
  ask: (question?: string) => Promise<void>;
  reply: MaintenanceAnswer | null;
  answers: SavedAnswer[];
  citation: (source: Citation, label?: string) => React.ReactNode;
  openReference: (url: string) => void;
  onVariant: (variant: string) => void;
  onSavedAnswer: (id: string) => void;
}) {
  return (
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
            ...(hasMileageFinding ? ["Why is this mileage flagged?"] : []),
            "What maintenance might be due?",
            "What service work is documented?",
          ].map((q) => (
            <button className="quiet" key={q} onClick={() => setQuestion(q)}>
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
          <button type="submit" disabled={busy}>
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
                    ambiguous_variant: "Confirm the vehicle variant",
                    unavailable: "Reference evidence unavailable",
                    provider_error: "Provider temporarily unavailable",
                    provider_unavailable: "Provider temporarily unavailable",
                    grounding_failed: "The answer could not be verified",
                    insufficient_evidence: "More evidence is needed",
                  } as Record<string, string>
                )[reply.state] || "Evidence needs attention"}
              </h3>
              <Badge tone={reply.state === "answered" ? "blue" : "amber"}>
                {reply.state === "answered"
                  ? "Sources checked"
                  : "Needs follow-up"}
              </Badge>
            </div>
            <p className="asked-question">{reply.question}</p>
            <p className="mode-label">{reply.mode}</p>
            <div
              className="answer-prose"
              role={reply.state !== "answered" ? "status" : undefined}
            >
              {reply.text
                .split(/\n\s*\n/)
                .map((paragraph: string, index: number) => (
                  <div className="answer-claim" key={index}>
                    <p>{paragraph}</p>
                    {reply.references
                      .filter((r) => paragraph.includes(r.excerpt))
                      .map((r) => (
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
              <button disabled={busy} onClick={() => void ask(reply.question)}>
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
                    onClick={() => onVariant(variant)}
                  >
                    Select {variant}
                  </button>
                ))}
              </div>
            )}
            <div className="sources">
              {reply.citations.map((c: Citation, i: number) => (
                <React.Fragment key={i}>{citation(c)}</React.Fragment>
              ))}
            </div>
            {reply.references.map((r, index) => (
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
              Every supported answer includes sources you can inspect. Missing
              evidence and uncertain variants stay explicit.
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
                onClick={() => onSavedAnswer(a.id)}
              >
                {a.question || "Saved answer"}
              </button>
            ))}
          </div>
        )}
        <div className="note">
          <h3>The right variant matters</h3>
          <p>
            Petrol and Diesel versions can have different service intervals.
            Confirm the engine variant before relying on a maintenance schedule.
          </p>
          <Badge tone={variant ? "neutral" : "amber"}>
            {variant || "Variant not confirmed"}
          </Badge>
        </div>
      </section>
    </section>
  );
}

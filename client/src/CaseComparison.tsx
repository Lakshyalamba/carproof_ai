import { useEffect, useState } from "react";
import type { Case } from "../../server/domain";
import type { compareOwnedCases } from "../../server/buyer-decision";
import { api } from "./request";
import { formatMoney } from "./PurchasePlanner";

type Comparison = ReturnType<typeof compareOwnedCases>;
export function CaseComparison({
  cases,
  close,
  open,
}: {
  cases: Case[];
  close: () => void;
  open: (c: Case) => void;
}) {
  const [ids, setIds] = useState<string[]>([]);
  const [result, setResult] = useState<Comparison>([]);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [revision, refresh] = useState(0);
  const current = JSON.stringify(ids);
  useEffect(() => {
    const controller = new AbortController();
    const requested: string[] = JSON.parse(current);
    setResult([]);
    setError("");
    setPending(requested.length >= 2);
    if (requested.length >= 2)
      void api<Comparison>(
        `/cases/compare?ids=${encodeURIComponent(requested.join(","))}`,
        { signal: controller.signal },
      )
        .then((data) => {
          if (!controller.signal.aborted) setResult(data);
        })
        .catch((error: Error) => {
          if (!controller.signal.aborted) setError(error.message);
        })
        .finally(() => {
          if (!controller.signal.aborted) setPending(false);
        });
    return () => controller.abort();
  }, [current, revision]);
  return (
    <section className="comparison-panel card" aria-label="Vehicle comparison">
      <div className="sectionhead">
        <h2>Compare investigations</h2>
        <button className="secondary" onClick={close}>
          Close comparison
        </button>
      </div>
      <p>
        Choose two or three cases. Differences reflect the records available for
        each vehicle.
      </p>
      <fieldset>
        <legend>Cases to compare</legend>
        {cases.map((c) => (
          <label key={c.id} className="checkline">
            <input
              type="checkbox"
              checked={ids.includes(c.id)}
              disabled={ids.length === 3 && !ids.includes(c.id)}
              onChange={(event) =>
                setIds(
                  event.target.checked
                    ? [...ids, c.id]
                    : ids.filter((id) => id !== c.id),
                )
              }
            />{" "}
            {c.name}
          </label>
        ))}
      </fieldset>
      {pending && <p role="status">Refreshing case evidence…</p>}
      {error && <p role="alert">{error}</p>}
      {ids.length >= 2 && (
        <button
          className="secondary"
          disabled={pending}
          onClick={() => refresh(revision + 1)}
        >
          Refresh comparison
        </button>
      )}
      {!!result.length && (
        <>
          <p>
            {new Set(
              result.flatMap((c) => (c.purchase ? [c.purchase.currency] : [])),
            ).size > 1
              ? "Budgets use different currencies. Values are shown separately without conversion."
              : "Blank evidence and buyer estimates do not establish vehicle quality."}
          </p>
          <div className="comparison-grid">
            {result.map((item) => (
              <article key={item.id} className="card">
                <h3>{item.name}</h3>
                <p>
                  {item.year} {item.make} {item.model} ·{" "}
                  {item.variant || "Variant unconfirmed"}
                </p>
                <dl>
                  <dt>Latest supported record</dt>
                  <dd>
                    {item.latestMileage
                      ? `${item.latestMileage.km.toLocaleString()} km · ${item.latestMileage.date}`
                      : "Unknown or unresolved"}
                  </dd>
                  <dt>Mileage evidence</dt>
                  <dd>
                    {item.coverage.find(
                      (row) => row.category === "Mileage history",
                    )?.status ?? "Not provided"}
                  </dd>
                  <dt>Documents</dt>
                  <dd>{item.documentCount} uploaded</dd>
                  <dt>Documented service actions</dt>
                  <dd>{item.documentedServiceCount}</dd>
                  <dt>Maintenance planning</dt>
                  <dd>{item.maintenance}</dd>
                  <dt>Buyer-entered asking price</dt>
                  <dd>
                    {item.purchase?.askingMinor != null
                      ? formatMoney(
                          item.purchase.askingMinor,
                          item.purchase.currency,
                        )
                      : "Not entered"}
                  </dd>
                  <dt>Buyer-entered budget</dt>
                  <dd>
                    {item.purchase?.totalMinor != null
                      ? formatMoney(
                          item.purchase.totalMinor,
                          item.purchase.currency,
                        )
                      : "Not entered"}
                  </dd>
                </dl>
                <details>
                  <summary>Evidence completeness</summary>
                  <ul>
                    {item.coverage
                      .filter((row) => row.category !== "Mileage history")
                      .map((row) => (
                        <li key={row.category}>
                          {row.category} · {row.status}
                        </li>
                      ))}
                  </ul>
                </details>
                {item.concerns.length > 0 && (
                  <ul>
                    {item.concerns.map((value, index) => (
                      <li key={index}>{value}</li>
                    ))}
                  </ul>
                )}
                <button
                  onClick={() => {
                    const selected = cases.find((c) => c.id === item.id);
                    if (selected) open(selected);
                  }}
                >
                  Open investigation
                </button>
              </article>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

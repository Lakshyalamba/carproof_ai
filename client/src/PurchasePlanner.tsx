import { useState } from "react";
import {
  costLabels,
  currencies,
  summarizePurchase,
  validAmount,
  type CostField,
  type PurchasePlan,
} from "../../server/purchase-money";
import { api } from "./request";

export function formatMoney(minor: number, currency: string) {
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency,
  }).format(minor / 100);
}
export function PurchasePlanner({
  caseId,
  saved,
  onSave,
}: {
  caseId: string;
  saved?: PurchasePlan;
  onSave: () => void;
}) {
  const [currency, setCurrency] = useState<PurchasePlan["currency"]>(
    saved?.currency ?? "INR",
  );
  const [amounts, setAmounts] = useState<PurchasePlan["amounts"]>(
    saved?.amounts ?? {},
  );
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);
  const clean = Object.fromEntries(
    Object.entries(amounts).filter(([, value]) => value !== ""),
  );
  const valid = Object.values(clean).every((value) => validAmount.test(value));
  const totals = valid ? summarizePurchase({ currency, amounts: clean }) : null;
  return (
    <details className="buyer-planning no-print">
      <summary>Purchase cost planning</summary>
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (!valid) return;
          setPending(true);
          setStatus("");
          try {
            await api(`/cases/${encodeURIComponent(caseId)}/purchase-plan`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ currency, amounts: clean }),
            });
            setStatus("Private estimates saved.");
            onSave();
          } catch (error) {
            setStatus(
              error instanceof Error
                ? error.message
                : "Unable to save estimates.",
            );
          } finally {
            setPending(false);
          }
        }}
      >
        <p>
          Buyer-entered estimates stay private. Use one currency for the entire
          plan. A blank amount stays unknown.
        </p>
        <label>
          Currency
          <select
            value={currency}
            onChange={(e) => {
              const next = currencies.find(
                (option) => option === e.target.value,
              );
              if (next && next !== currency) {
                setCurrency(next);
                setAmounts({});
                setStatus(
                  "Currency changed. Re-enter amounts in the selected currency.",
                );
              }
            }}
          >
            {currencies.map((option) => (
              <option key={option}>{option}</option>
            ))}
          </select>
        </label>
        <div className="cost-grid">
          {(Object.keys(costLabels) as CostField[]).map((name) => (
            <label key={name}>
              {costLabels[name]}
              <input
                inputMode="decimal"
                maxLength={12}
                value={amounts[name] ?? ""}
                onChange={(e) =>
                  setAmounts((current) => ({
                    ...current,
                    [name]: e.target.value,
                  }))
                }
              />
            </label>
          ))}
        </div>
        <p role="status">
          {!valid
            ? "Enter nonnegative amounts with up to two decimal places."
            : totals?.totalMinor == null
              ? `${formatMoney(totals?.extrasMinor ?? 0, currency)} in entered extras. Add a purchase price for a total.`
              : `Estimated purchase budget: ${formatMoney(totals.totalMinor, currency)}`}
        </p>
        <button type="submit" disabled={!valid || pending}>
          Save private estimates
        </button>
        {status && <p role="status">{status}</p>}
      </form>
    </details>
  );
}

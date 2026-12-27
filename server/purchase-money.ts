export const costLabels = {
  asking: "Asking price",
  negotiated: "Negotiated price",
  maintenance: "Immediate maintenance",
  repairs: "Repairs",
  insurance: "Insurance",
  registration: "Registration or transfer",
  other: "Other expenses",
  reserve: "Contingency reserve",
} as const;
export const currencies = ["INR", "USD", "EUR", "GBP", "CAD", "AUD"] as const;
export type CostField = keyof typeof costLabels;
export type PurchasePlan = {
  currency: (typeof currencies)[number];
  amounts: Partial<Record<CostField, string>>;
};
export const validAmount = /^\d{1,9}(?:\.\d{1,2})?$/;
export function minorUnits(value: string) {
  const [whole, fraction = ""] = value.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}
export function summarizePurchase(plan?: PurchasePlan) {
  if (!plan) return null;
  const purchase = plan.amounts.negotiated ?? plan.amounts.asking;
  const extra = Object.entries(plan.amounts).filter(
    ([key]) => key !== "asking" && key !== "negotiated",
  );
  const extrasMinor = extra.reduce(
    (total, [, amount]) => total + minorUnits(amount),
    0,
  );
  return {
    currency: plan.currency,
    askingMinor:
      plan.amounts.asking === undefined
        ? null
        : minorUnits(plan.amounts.asking),
    totalMinor:
      purchase === undefined ? null : minorUnits(purchase) + extrasMinor,
    extrasMinor,
  };
}

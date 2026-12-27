import { createRequire } from "node:module";
import { isDeepStrictEqual } from "node:util";
import synthetic from "../data/reference.json";
import { matches, ReferenceSchema, type Case, type Reference } from "./domain";
import {
  component,
  mentionedItems,
  parseRules,
  sameSchedule,
  supports,
  type Rule,
} from "./maintenance-rules";

export const maintenanceVersion = 1;
export class MaintenanceFailure extends Error {
  constructor(
    readonly reason:
      | "scope"
      | "provenance"
      | "ambiguous_source"
      | "unsupported_instruction"
      | "incomplete_excerpt"
      | "schedule_mismatch",
    readonly passageIds: string[],
  ) {
    super(
      reason === "scope" || reason === "provenance"
        ? "Invalid maintenance citation"
        : "Answer contains an unsupported interval or reading",
    );
  }
}

type Cited = Reference & { excerpt: string };
type Row = { quote: string; rules: Rule[] };
const fixtures = ReferenceSchema.array().parse(synthetic);
const requireLocal = createRequire(import.meta.url);
export function trustedPilot(r: Reference) {
  if (r.synthetic || r.sourceId !== "ford-1919-owners-manual") return false;
  // The synthetic portfolio deliberately excludes the historical pilot.
  const manual = requireLocal(
    "../data/maintenance-pilot.json",
  ) as typeof import("../data/maintenance-pilot.json");
  return manual.passages.some((p) =>
    isDeepStrictEqual(ReferenceSchema.parse(r), {
      ...manual.source,
      ...p,
      synthetic: false,
    }),
  );
}
export function applicable(r: Reference, c: Case) {
  if (
    !matches(r, c) ||
    !c.make.trim() ||
    !c.model.trim() ||
    !c.variant.trim() ||
    !Number.isInteger(c.year)
  )
    return false;
  return (["market", "engine", "fuelType", "transmission"] as const).every(
    (field) => {
      if (r[field] === undefined) return true;
      // The historical research pilot predates market entry. Its displayed
      // excerpt is always qualified as US-only, never a fitment confirmation.
      if (field === "market" && !c.market && trustedPilot(r)) return true;
      return (
        !!r[field]?.trim() &&
        r[field]?.trim().toLowerCase() === c[field]?.trim().toLowerCase()
      );
    },
  );
}

const clauses = (text: string) =>
  text
    .split(/(?:[;\n]|\.(?!\d))/)
    .map((s) => s.trim())
    .filter(Boolean);
function sourceRows(r: Reference): Row[] {
  const fail = (reason: "provenance" | "ambiguous_source"): never => {
    throw new MaintenanceFailure(reason, [r.passageId]);
  };
  if (
    !r.sourceId.trim() ||
    !r.passageId.trim() ||
    !(r.section.trim() || r.page)
  )
    fail("provenance");
  if (!r.synthetic) {
    if (!trustedPilot(r)) fail("provenance");
    // The 1919 manual resolves "these cups" through the reviewed service
    // item. The approximate differential milestone is quotation-only.
    return [
      {
        quote: r.text,
        rules: r.passageId.endsWith(":116-bearing-cups")
          ? parseRules(
              r.text.replace(
                /^These cups .* given /,
                "Give bearing grease cups ",
              ),
            )
          : [],
      },
    ];
  }
  const normalized = ReferenceSchema.parse(r);
  const known = fixtures.find((f) => isDeepStrictEqual(f, normalized));
  if (
    !known &&
    fixtures.some(
      (r0) => r0.sourceId === r.sourceId || r0.passageId === r.passageId,
    )
  )
    fail("provenance");
  if (known) {
    // The workshop history review is not a replacement or recurring rule.
    if (known.passageId === "cp-swift-petrol-2:0")
      return [{ quote: r.text, rules: [] }];
    if (
      !["cp-swift-petrol-1:0", "cp-swift-diesel-1:0"].includes(known.passageId)
    )
      fail("provenance");
    const quote = clauses(r.text)[0];
    const first = quote
      .replace(/^For this .*? only, /, "")
      .replace(/, for the Swift Diesel$/, "");
    const rules = parseRules(first);
    if (!rules.length) fail("ambiguous_source");
    return [{ quote, rules }];
  }
  // New synthetic fixtures must consist of self-contained rows. Never
  // inherit a heading, unit, action or component from an adjacent line.
  if (
    /\b(?:severe|normal|initial|first|only|except|do not|never)\b/i.test(
      r.section,
    )
  )
    fail("ambiguous_source");
  const rows = clauses(r.text).map((quote) => {
    const rules = parseRules(quote);
    if (!rules.length) fail("ambiguous_source");
    return { quote, rules };
  });
  const all = rows.flatMap((row) => row.rules);
  if (
    r.serviceItem &&
    r.serviceItem
      .split(/, | and /i)
      .some((name) => !all.some((rule) => rule.item === component(name)))
  )
    fail("ambiguous_source");
  for (const [unit, value] of [
    ["km", r.intervalKm],
    ["month", r.intervalMonths],
  ] as const) {
    if (
      value !== undefined &&
      !all.every((rule) =>
        rule.spans.some(
          (s) => s.unit === unit && s.low === value && s.high === value,
        ),
      )
    )
      fail("ambiguous_source");
  }
  return rows;
}

// Same scoped and provenance-checked rows used by answer grounding.
export function planningRules(r: Reference, c: Case): Rule[] {
  if (!applicable(r, c)) return [];
  try {
    return sourceRows(r).flatMap((row) => row.rules);
  } catch (error) {
    if (error instanceof MaintenanceFailure) return [];
    throw error;
  }
}

const syntheticLabel =
  "Synthetic reference only — verify the actual vehicle schedule before authorizing work.";
const pilotLabel =
  "Historical US manual only — confirm the vehicle market and applicability.";
export const maintenanceQuestion =
  /\b(?:maintenance|due|service|oil|filters?|intervals?|cost|price|belts?|chains?|brakes?|fluids?|tyres?|tires?|battery|coolant|spark[- ]plugs?|grease|inspect|replace|rotate|lubricate|adjust|clean)\b/i;

// Output is reconstructed from the cited rows, including the original units
// and qualifiers. The model's free text is never used as schedule copy.
export function maintenanceText(refs: Cited[]) {
  const label = refs.every((r) => r.synthetic) ? syntheticLabel : pilotLabel;
  return [
    label,
    ...refs.map((r) =>
      r.synthetic ? r.excerpt : `${r.serviceItem}: ${r.excerpt}`,
    ),
  ].join("\n\n");
}

export function checkMaintenance(
  text: string,
  refs: Cited[],
  allowed: Reference[],
  c: Case,
) {
  const ids = refs.map((r) => r.passageId);
  const reject = (reason: MaintenanceFailure["reason"]): never => {
    throw new MaintenanceFailure(reason, ids);
  };
  if (!refs.length) {
    if (
      mentionedItems(text).size ||
      (/\b(?:replace|inspect|lubricate|rotate|adjust|renew|clean|change|check|every|interval|schedule|due|recommended|recommend|should|must|needs?)\b/i.test(
        text,
      ) &&
        maintenanceQuestion.test(text))
    )
      reject("unsupported_instruction");
    return text;
  }
  if (refs.some((r) => !applicable(r, c))) reject("scope");
  if (refs.some((r) => r.synthetic !== refs[0].synthetic)) reject("provenance");
  const rows = allowed
    .filter((r) => applicable(r, c))
    .flatMap((r) => sourceRows(r).map((row) => ({ ...row, reference: r })));
  const cited = refs.flatMap((ref) => {
    const selected = rows.filter(
      (row) =>
        row.reference.passageId === ref.passageId &&
        (ref.excerpt === ref.text ||
          row.quote === ref.excerpt.replace(/\.$/, "")),
    );
    if (!selected.length) reject("incomplete_excerpt");
    return selected;
  });
  const available = rows.flatMap((row) => row.rules);
  for (const rule of cited.flatMap((row) => row.rules)) {
    if (
      available.some(
        (other) =>
          other.item === rule.item &&
          other.action === rule.action &&
          other.cadence === rule.cadence &&
          (other.condition === rule.condition ||
            [other.condition, rule.condition].includes("unspecified")) &&
          !sameSchedule(other, rule),
      )
    )
      reject("ambiguous_source");
  }
  const used = new Set<string>();
  const readings: string[] = [];
  for (const paragraph of text
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean)) {
    if (paragraph === (refs[0].synthetic ? syntheticLabel : pilotLabel))
      continue;
    if (
      paragraph.startsWith("Documented items: ") &&
      paragraph
        .slice("Documented items: ".length)
        .split(", ")
        .every((item) => component(item) === item)
    )
      continue;
    if (
      /^Demo estimates \(synthetic catalog, not workshop quotes\): (?:[A-Za-z ]+: ₹[\d,]+–[\d,]+(?:; |\.$))+$/.test(
        paragraph,
      )
    )
      continue;
    const exact = refs.find(
      (r) =>
        paragraph === r.excerpt ||
        (!r.synthetic && paragraph === `${r.serviceItem}: ${r.excerpt}`),
    );
    if (exact) {
      used.add(exact.passageId);
      continue;
    }
    for (const clause of clauses(paragraph)) {
      if (
        /^(?:no work confirmed|current maintenance completion is unknown|documented oil filter work is recorded)$/i.test(
          clause,
        )
      )
        continue;
      if (
        /^(?:the )?(?:invoice|listing|odometer|mileage|vehicle) (?:shows|reads|has|is) [\d ,]+(?:[^\S ]\s*)?(?:km|kilomet(?:res?|ers?)|miles?|mi)$/i.test(
          clause,
        )
      ) {
        readings.push(clause);
        continue;
      }
      const rules = parseRules(
        clause.replace(/^Synthetic (?:evaluation|reference): /i, ""),
      );
      if (!rules.length) reject("unsupported_instruction");
      for (const rule of rules) {
        const match = cited.find((row) =>
          row.rules.some((candidate) => supports(candidate, rule)),
        );
        if (!match) throw new MaintenanceFailure("schedule_mismatch", ids);
        used.add(match.reference.passageId);
      }
    }
  }
  if (ids.some((id) => !used.has(id))) reject("unsupported_instruction");
  return readings.join("\n");
}

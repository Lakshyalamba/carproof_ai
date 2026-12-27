// Only complete, explicitly supported instructions are parsed. No substring,
// stemming or similarity matching inside a component name.
const components = new Map<string, string>();
for (const names of [
  ["engine oil", "motor oil"],
  ["oil filter", "engine oil filter"],
  ["air filter", "engine air filter"],
  ["cabin air filter", "cabin filter", "pollen filter"],
  ["fuel filter"],
  ["brake fluid"],
  ["brake pads", "brake pad"],
  ["coolant", "engine coolant"],
  ["transmission fluid", "transmission oil"],
  ["spark plugs", "spark plug"],
  ["timing belt", "cam belt", "cambelt"],
  ["timing chain"],
  ["drive belt"],
  ["tyres", "tires", "tyre", "tire"],
  ["battery"],
  ["brakes"],
  ["fluids"],
  ["differential oil"],
  ["bearing grease cups", "rear axle outer roller bearing grease cups"],
])
  for (const name of names) components.set(name, names[0]);

export function component(value: string) {
  return components.get(
    value.trim().toLowerCase().replace(/^the /, "").replace(/-/g, " "),
  );
}

// Longest first prevents a cabin air filter from satisfying an air-filter query.
// This relevance check never grants support to an instruction.
const itemNames = new RegExp(
  "\\b(?:" +
    [...components.keys()].sort((a, b) => b.length - a.length).join("|") +
    ")\\b",
  "gi",
);
export function mentionedItems(input: string) {
  return new Set(
    (input.replace(/-/g, " ").match(itemNames) || []).map((name) =>
      component(name)!,
    ),
  );
}

type Span = { unit: "km" | "mile" | "month"; low: number; high: number };
export type Rule = {
  item: string;
  action: string;
  cadence: string;
  condition: string;
  earliest: boolean;
  spans: Span[];
};

const number = String.raw`(?:[1-9]\d{0,2}(?:(?:,\d{3})+|(?: \d{3})+)|[1-9]\d*)(?:\.\d+)?`;
const units = "km|kilomet(?:er|re)s?|mi|miles?|months?|years?";
const quantity = new RegExp(
  `^(${number})(?:\\s*(${units}))?(?:\\s*(?:-|–| to )\\s*(${number})\\s*(${units}))?$`,
);
function span(value: string): Span | undefined {
  const m = quantity.exec(value);
  if (!m || !(m[4] || m[2]) || (m[4] && m[2] && m[4] !== m[2])) return;
  const unit = m[4] || m[2];
  const scale = unit.startsWith("year") ? 12 : 1;
  const low = Number(m[1].replace(/[, ]/g, "")) * scale;
  const high = m[3] ? Number(m[3].replace(/[, ]/g, "")) * scale : low;
  if (!Number.isFinite(high) || high > 1e8 || (m[3] && low >= high)) return;
  return {
    unit: unit.startsWith("k")
      ? "km"
      : unit.startsWith("mi")
        ? "mile"
        : "month",
    low,
    high,
  };
}
function sameSpan(a: Span, b: Span) {
  if (a.unit === b.unit) return a.low === b.low && a.high === b.high;
  if (a.unit === "month" || b.unit === "month") return false;
  // International mile. Permit explicit conversions to the nearest metre,
  // never a unit swap or coarse percentage tolerance.
  const km = (s: Span, n: number) => (s.unit === "mile" ? n * 1.609344 : n);
  return (["low", "high"] as const).every(
    (k) => Math.abs(km(a, a[k]) - km(b, b[k])) <= 0.0005,
  );
}
export function sameSchedule(a: Rule, b: Rule) {
  return (
    a.earliest === b.earliest &&
    a.action === b.action &&
    a.item === b.item &&
    a.condition === b.condition &&
    a.cadence === b.cadence &&
    a.spans.length === b.spans.length &&
    a.spans.every((s) => b.spans.some((t) => sameSpan(s, t)))
  );
}

// A combined "or" paraphrase can omit the earliest-trigger wording because
// the displayed server quote restores it. Never add it to an unqualified row.
export function supports(source: Rule, claim: Rule) {
  return (
    (!claim.earliest || source.earliest) &&
    sameSchedule(source, { ...claim, earliest: source.earliest })
  );
}

export function parseRules(line: string): Rule[] {
  let text = line.trim().toLowerCase().replace(/\s+/g, " ").replace(/\.$/, "");
  const condition =
    /^(?:under |for |in )?(normal|severe)(?: (?:operating |driving )?conditions| service| use)?[:,]? /;
  const suffix =
    /,? (?:under|for|in) (normal|severe)(?: (?:operating |driving )?conditions| service| use)?$/;
  const scope = text.match(condition) || text.match(suffix);
  if (scope) text = text.replace(scope[0], "");
  const earliest = /,? whichever (?:comes|occurs) first$/;
  const first = earliest.test(text);
  text = text.replace(earliest, "");
  const instruction =
    /^(inspect|check|replace|change|clean|adjust|rotate|lubricate|give) (.+?) (every|at|initially at|first at|at the first|once at|at approximately|at around) (.+)$/.exec(
      text,
    );
  if (!instruction) return [];
  const [, verb, subjects, frequency, interval] = instruction;
  const spans = interval.split(" or ").map(span);
  if (
    spans.some((s) => !s) ||
    spans.length > 2 ||
    (first && spans.length !== 2)
  )
    return [];
  if (
    spans.length === 2 &&
    spans.filter((s) => s?.unit === "month").length !== 1
  )
    return [];
  const items = subjects
    .replace(/ (?:one|a full) turn$/, "")
    .split(/, (?:and )?| and /)
    .map(component);
  if (items.some((i) => !i)) return [];
  if (
    verb === "give"
      ? items.length !== 1 ||
        items[0] !== "bearing grease cups" ||
        !/ (?:one|a full) turn$/.test(subjects)
      : / turn$/.test(subjects)
  )
    return [];
  const cadence =
    frequency === "every"
      ? "repeat"
      : frequency === "at"
        ? "at"
        : frequency === "once at"
          ? "once"
          : frequency === "at approximately" || frequency === "at around"
            ? "approximate"
            : "initial";
  return items.map((item) => ({
    item: item!,
    action:
      verb === "check"
        ? "inspect"
        : verb === "change"
          ? "replace"
          : verb === "give"
            ? "one full turn"
            : verb,
    condition: scope?.[1] ?? "unspecified",
    cadence,
    earliest: first,
    spans: spans as Span[],
  }));
}

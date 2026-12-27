import { createHash } from "node:crypto";
import { cite, type Case, type Doc, type Fact, type Reference } from "./domain";
import { component, sameSchedule, type Rule } from "./maintenance-rules";
import { planningRules } from "./maintenance-grounding";
import { citedMileage } from "./mileage";
import type { VehicleEvidence } from "./vehicle-evidence";
export type ServiceStatus =
  | "documented-completed"
  | "recommended"
  | "documented-inspection"
  | "mentioned"
  | "unknown";
const verbs: Record<string, string> = {
  replaced: "replace",
  changed: "replace",
  inspected: "inspect",
  checked: "inspect",
  cleaned: "clean",
  adjusted: "adjust",
  rotated: "rotate",
  lubricated: "lubricate",
};
const documentLine =
  /^(completed|performed|recommended|inspected) (?:work|maintenance|service|item|component):/i;
function readServiceLine(line: string) {
  const label = documentLine.exec(line);
  if (!label) return null;
  const description = line.slice(label[0].length).trim().replace(/\.$/, "");
  return description ? { label: label[1].toLowerCase(), description } : null;
}
// Require full text-page context for positive completion. A quoted or
// truncated model excerpt alone cannot establish that the work occurred.
export function verifyServiceLines(excerpt: string, pageText: string) {
  if (
    /\b(?:estimat\w*|quot(?:e|ed|ation)|proposal|proposed|pro[ -]forma|draft|pending|declined|not|never|cancelled|canceled|planned|example|template|instructions?)\b/i.test(
      pageText,
    )
  )
    return [];
  const pageDates = serviceDates(pageText);
  const pageIdentities = serviceIdentities(pageText);
  // A cropped excerpt must not hide a second service event or vehicle.
  if (
    pageDates.length !== 1 ||
    pageIdentities.length !== 1 ||
    serviceDates(excerpt)[0] !== pageDates[0] ||
    serviceIdentities(excerpt)[0] !== pageIdentities[0]
  )
    return [];
  const lines = new Set(pageText.split(/\r?\n/).map((line) => line.trim()));
  return excerpt
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(
      (line) =>
        line.length <= 200 && lines.has(line) && readServiceLine(line) !== null,
    )
    .slice(0, 50);
}
export function validDate(value: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00Z");
  return (
    Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === value
  );
}

function serviceDates(text: string) {
  return [
    ...text.matchAll(/^service date:[ \t]*(\d{4}-\d{2}-\d{2})[ \t]*$/gim),
  ].map((match) => match[1]);
}
function serviceIdentities(text: string) {
  return text.split(/\r?\n/).flatMap((line) => {
    const label = /^(?:VIN|registration):/i.exec(line);
    if (!label) return [];
    const value = line.slice(label[0].length).trim();
    return /^[A-Z0-9 -]{4,26}$/i.test(value)
      ? [value.toUpperCase().replace(/[ -]/g, "")]
      : [];
  });
}
function hasServiceContext(fact: Fact) {
  const dates = serviceDates(fact.excerpt);
  const identities = serviceIdentities(fact.excerpt);
  return (
    dates.length === 1 &&
    dates[0] === fact.date &&
    identities.length === 1 &&
    identities[0] === fact.identity
  );
}

export function serviceRecords(c: Case, docs: Doc[]) {
  const records = docs
    .filter(
      (d) =>
        d.caseId === c.id &&
        d.kind === "service" &&
        ["ready", "review"].includes(d.status),
    )
    .flatMap((doc) =>
      doc.facts.flatMap((fact) => {
        const source = cite(doc, fact);
        const date = validDate(fact.date) ? fact.date : null;
        const identity =
          fact.identity && /^[A-Z0-9]{4,20}$/.test(fact.identity)
            ? fact.identity
            : null;
        const mileage =
          !fact.corrected &&
          fact.mileageProvenance !== "buyer" &&
          fact.km !== null &&
          citedMileage(fact.excerpt, fact.date) === fact.km
            ? fact.km
            : null;
        const text = fact.excerpt;
        const explicit = text.split(/\r?\n/).flatMap((line) => {
          const match = readServiceLine(line.trim());
          if (!match) return [];
          const { label, description } = match;
          const [verb, ...words] = description.toLowerCase().split(/\s+/);
          const recommended = label.toLowerCase() === "recommended";
          const inspected = label.toLowerCase() === "inspected";
          const action = inspected
            ? "inspect"
            : recommended
              ? { change: "replace", check: "inspect" }[verb] || verb
              : verbs[verb];
          const item = component(inspected ? description : words.join(" "));
          if (!item || !action || !Object.values(verbs).includes(action))
            return [];
          let status: ServiceStatus = recommended
            ? "recommended"
            : action === "inspect"
              ? "documented-inspection"
              : "documented-completed";
          if (
            !recommended &&
            (fact.corrected ||
              !fact.verifiedServiceLines?.includes(line.trim()))
          )
            status = "mentioned";
          return [{ component: item, action, status, line: line.trim() }];
        });
        const rows: {
          component: string;
          action: string | null;
          status: ServiceStatus;
          line: string | null;
        }[] = explicit.length
          ? explicit
          : [...new Set(fact.items)].slice(0, 50).map((item) => ({
              component: component(item) ?? item,
              action: null,
              status: "mentioned" as const,
              line: null,
            }));
        if (!rows.length)
          rows.push({
            component: "",
            action: null,
            status: "unknown",
            line: null,
          });
        return rows.map((row) => {
          const id = createHash("sha256")
            .update(JSON.stringify([doc.id, fact, row]))
            .digest("hex")
            .slice(0, 32);
          return {
            id,
            ...row,
            date,
            identity,
            mileage,
            source,
            provenance:
              fact.extractionMethod ??
              fact.mileageProvenance ??
              "source excerpt",
            review:
              !date ||
              !identity ||
              !!fact.reviewReasons?.length ||
              !!fact.corrected ||
              !hasServiceContext(fact),
            buyerConfirmed: c.serviceConfirmations?.includes(id) ?? false,
          };
        });
      }),
    );
  return [...new Map(records.map((r) => [r.id, r])).values()].sort((a, b) =>
    (b.date ?? "").localeCompare(a.date ?? ""),
  );
}
export type ServiceRecord = ReturnType<typeof serviceRecords>[number];

function addMonths(date: string, months: number) {
  const value = new Date(date + "T00:00:00Z");
  const day = value.getUTCDate();
  value.setUTCDate(1);
  value.setUTCMonth(value.getUTCMonth() + months);
  const last = new Date(value);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  value.setUTCDate(Math.min(day, last.getUTCDate()));
  return +value;
}

export function maintenanceThreshold(
  rule: Rule,
  baseline: ServiceRecord,
  latest: { date: string; km: number; identity: string },
  asOf: string,
) {
  if (
    !validDate(asOf) ||
    !validDate(latest.date) ||
    !validDate(baseline.date) ||
    !Number.isInteger(latest.km) ||
    latest.km < 0 ||
    latest.date > asOf ||
    latest.date < baseline.date ||
    latest.identity !== baseline.identity ||
    baseline.review ||
    (baseline.status !== "documented-completed" &&
      baseline.status !== "documented-inspection") ||
    baseline.component !== rule.item ||
    baseline.action !== rule.action ||
    rule.cadence !== "repeat" ||
    rule.condition !== "unspecified" ||
    rule.spans.some(
      (s) => !Number.isFinite(s.low) || s.low !== s.high || s.low <= 0,
    ) ||
    !rule.spans.length ||
    rule.spans.length > 2 ||
    (rule.spans.length === 2 &&
      (!rule.earliest ||
        rule.spans.filter((span) => span.unit === "month").length !== 1))
  )
    return null;
  const distance = rule.spans.find((s) => s.unit !== "month");
  const time = rule.spans.find((s) => s.unit === "month");
  if (
    distance &&
    (baseline.mileage === null ||
      !Number.isInteger(baseline.mileage) ||
      baseline.mileage < 0 ||
      latest.km < baseline.mileage)
  )
    return null;
  if (time && (!Number.isInteger(time.low) || time.low > 1200)) return null;
  const mileageThreshold = distance
    ? Math.ceil(
        baseline.mileage! +
          (distance.unit === "mile" ? distance.low * 1.609344 : distance.low),
      )
    : null;
  const dueAt = time ? addMonths(baseline.date, time.low) : null;
  const remainingKm =
    mileageThreshold === null ? null : mileageThreshold - latest.km;
  const remainingDays =
    dueAt === null ? null : (dueAt - Date.parse(asOf)) / 86400000;
  const limits = [remainingKm, remainingDays].filter(
    (v): v is number => v !== null,
  );
  return {
    status: limits.some((v) => v < 0)
      ? "Beyond documented interval"
      : limits.some((v) => v === 0)
        ? "At documented interval"
        : "Within documented interval",
    distanceInterval: distance
      ? { amount: distance.low, unit: distance.unit }
      : null,
    intervalMonths: time?.low ?? null,
    mileageThreshold,
    remainingKm,
    remainingDays,
    dateThreshold:
      dueAt === null ? null : new Date(dueAt).toISOString().slice(0, 10),
    baseline: baseline.source,
    baselineDate: baseline.date,
    baselineKm: baseline.mileage,
    latest,
    asOf,
    whicheverFirst: rule.earliest,
  };
}
export function maintenancePlan(
  c: Case,
  evidence: VehicleEvidence,
  services: ServiceRecord[],
  references: (Reference & { url?: string })[],
  asOf: string,
) {
  const group = evidence.mileage[0];
  const point = group?.points.at(-1);
  if (
    !group ||
    !point ||
    evidence.mileage.length !== 1 ||
    evidence.identities.length !== 1 ||
    evidence.concerns.length ||
    evidence.excluded.length ||
    group.intervals.some((interval) => interval.changeKm < 0)
  )
    return [];
  const byAction = new Map<
    string,
    { rule: Rule; reference: (typeof references)[number] }[]
  >();
  for (const reference of references) {
    if (reference.market && !c.market) continue;
    for (const rule of planningRules(reference, c)) {
      const key = rule.item + ":" + rule.action;
      const values = byAction.get(key) ?? [];
      values.push({ rule, reference });
      byAction.set(key, values);
    }
  }
  return [...byAction.values()].flatMap(([first, ...rest]) => {
    if (rest.some(({ rule }) => !sameSchedule(first.rule, rule))) return [];
    const matching = services.filter(
      (item) =>
        item.identity === group.identity &&
        item.component === first.rule.item &&
        item.action === first.rule.action &&
        ["documented-completed", "documented-inspection"].includes(item.status),
    );
    const baseline = matching[0];
    if (
      !baseline ||
      matching.some(
        (item) =>
          !item.date ||
          (item.date === baseline.date && item.mileage !== baseline.mileage),
      )
    )
      return [];
    if (
      services.some(
        (item) =>
          item.identity === group.identity &&
          item.date === baseline.date &&
          item.component === first.rule.item &&
          item.action === first.rule.action &&
          item.status === "recommended",
      )
    )
      return [];
    const estimate = maintenanceThreshold(
      first.rule,
      baseline,
      { date: point.date, km: point.km, identity: group.identity },
      asOf,
    );
    return estimate
      ? [
          {
            component: first.rule.item,
            action: first.rule.action,
            synthetic: first.reference.synthetic,
            reference: {
              title: first.reference.title,
              section: first.reference.section,
              url: first.reference.url,
            },
            mileageEvidence: point.evidence,
            ...estimate,
          },
        ]
      : [];
  });
}

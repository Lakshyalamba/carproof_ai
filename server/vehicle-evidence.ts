import { cite, type Citation, type Doc, type Fact } from "./domain";
import { citedMileage } from "./mileage";

const day = 86_400_000;
export type MileagePoint = {
  date: string;
  km: number;
  evidence: (Citation & {
    provenance: NonNullable<Fact["mileageProvenance"]>;
    corrected: boolean;
  })[];
};
export type DocumentConcern = {
  id: string;
  rule:
    | "same-day-mileage"
    | "identity-conflict"
    | "identity-missing"
    | "unplaced-mileage";
  title: string;
  detail: string;
  action: string;
  citations: Citation[];
};
function calendarDate(value: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00Z");
  return (
    Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === value
  );
}

export function vehicleEvidence(
  caseId: string,
  docs: Doc[],
  syntheticFixtures = false,
) {
  const documents = docs.filter((d) => d.caseId === caseId);
  const records = documents
    .filter((d) => d.status === "ready" || d.status === "review")
    .flatMap((d) =>
      d.facts.map((fact) => ({ d, fact, source: cite(d, fact) })),
    );
  const identities = new Map<string, Citation[]>();
  const unidentified: Citation[] = [];
  const concerns: DocumentConcern[] = [];
  const groups = new Map<string, Map<string, Map<number, MileagePoint>>>();
  const excluded: {
    source: Citation;
    reason: string;
    date: string | null;
    buyerKm?: number;
  }[] = [];

  for (const { fact, source } of records) {
    const identity =
      fact.identity && /^[A-Z0-9]{4,20}$/.test(fact.identity)
        ? fact.identity
        : null;
    if (identity) {
      const sources = identities.get(identity) ?? [];
      sources.push(source);
      identities.set(identity, sources);
    } else unidentified.push(source);

    const date = calendarDate(fact.date) ? fact.date : null;
    if (fact.mileageProvenance === "buyer" || fact.corrected) {
      excluded.push({
        source,
        date,
        reason:
          fact.mileageProvenance === "buyer"
            ? "Buyer-entered mileage"
            : "Buyer-corrected record",
        ...(fact.mileageProvenance === "buyer" && fact.km !== null
          ? { buyerKm: fact.km }
          : {}),
      });
      continue;
    }
    // Packaged and seeded fixtures predate the provenance field. Verify the
    // labeled numeric evidence before treating those synthetic records as points.
    const provenance =
      fact.mileageProvenance ?? (syntheticFixtures ? "synthetic" : undefined);
    if (
      fact.km === null ||
      !provenance ||
      citedMileage(fact.excerpt, fact.date) !== fact.km
    ) {
      excluded.push({
        source,
        date,
        reason: "No supported total odometer reading",
      });
      continue;
    }
    if (!date || !identity || fact.reviewReasons?.length) {
      excluded.push({
        source,
        date,
        reason: !date
          ? "Missing or uncertain event date"
          : !identity
            ? "Unconfirmed vehicle identifier"
            : "Original page needs review",
      });
      continue;
    }
    const dates =
      groups.get(identity) ?? new Map<string, Map<number, MileagePoint>>();
    groups.set(identity, dates);
    const readings = dates.get(date) ?? new Map<number, MileagePoint>();
    dates.set(date, readings);
    const point = readings.get(fact.km) ?? { date, km: fact.km, evidence: [] };
    readings.set(fact.km, point);
    point.evidence.push({ ...source, provenance, corrected: !!fact.corrected });
  }

  const mileage = [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([identity, dates]) => {
      const days = [...dates].sort(([a], [b]) => a.localeCompare(b));
      const points: MileagePoint[] = [];
      const intervals: {
        from: MileagePoint;
        to: MileagePoint;
        days: number;
        changeKm: number;
        kmPerDay: number | null;
      }[] = [];
      let previous: MileagePoint | undefined;
      for (const [date, readings] of days) {
        const dayPoints = [...readings.values()].sort((a, b) => a.km - b.km);
        points.push(...dayPoints);
        if (dayPoints.length > 1) {
          concerns.push({
            id: `same-day-mileage:${identity}:${date}`,
            rule: "same-day-mileage",
            title: "Different mileage readings on the same date",
            detail: `Records for ${identity} dated ${date} show different total readings. The records do not establish the order or whether they refer to the same event.`,
            action:
              "Ask the seller for original records with timestamps and confirm which reading belongs to each event.",
            citations: dayPoints.flatMap((point) => point.evidence),
          });
          previous = undefined;
          continue;
        }
        const current = dayPoints[0];
        if (previous) {
          const days =
            (Date.parse(current.date) - Date.parse(previous.date)) / day;
          const changeKm = current.km - previous.km;
          intervals.push({
            from: previous,
            to: current,
            days,
            changeKm,
            kmPerDay: changeKm < 0 ? null : changeKm / days,
          });
        }
        previous = current;
      }
      return { identity, points, intervals };
    });
  if (identities.size > 1)
    concerns.push({
      id: "identity-conflict",
      rule: "identity-conflict",
      title: "Different identifiers on the records",
      detail:
        "The documents show different identifiers. They may describe different vehicles or different identifier types. Each mileage series remains separate.",
      action:
        "Match original identifiers to the vehicle and registration before relying on the records.",
      citations: [...identities.values()].flat(),
    });
  if (unidentified.length)
    concerns.push({
      id: "identity-missing",
      rule: "identity-missing",
      title: "Some records lack an identifier",
      detail: "Available pages cannot all be linked to the same vehicle.",
      action: "Ask for original records that show the VIN or registration.",
      citations: unidentified,
    });
  const undated = excluded.filter(
    (item) => item.reason === "Missing or uncertain event date",
  );
  if (undated.length)
    concerns.push({
      id: "unplaced-mileage",
      rule: "unplaced-mileage",
      title: "Mileage records need a confirmed date",
      detail:
        "A supported reading without a valid event date cannot be inserted into a chronology or used for a rate.",
      action:
        "Confirm each event date from the original record or request a dated copy.",
      citations: undated.map((item) => item.source),
    });

  return {
    documents,
    identities: [...identities]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([value, citations]) => ({ value, citations })),
    concerns,
    mileage,
    excluded,
    service: records
      .filter(({ d }) => d.kind === "service")
      .map(({ fact, source }) => ({
        date: calendarDate(fact.date) ? fact.date : null,
        items: fact.items,
        status: fact.items.length
          ? ("mentioned" as const)
          : ("unknown" as const),
        source,
      }))
      .sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999")),
  };
}
export type VehicleEvidence = ReturnType<typeof vehicleEvidence>;

import type { Doc, Fact } from "./domain";

const odometerLabel =
  /\b(?:odometer(?:\s+reading)?|mileage(?:\s+reading)?|kilomet(?:er|re)s?\s+reading|km\s+reading)\b/gi;
const unitPattern = "(km|kilomet(?:er|re)s?|mi|miles?)";
const unitInHeader = new RegExp("^\\s*\\(\\s*" + unitPattern + "\\s*\\)", "i");
const reading =
  /^\s*(?:[:=]\s*)?(\d{1,3}(?:(?:,\d{3})+|(?:[ \u00a0\u202f]\d{3})+)|\d+)(?![\d,\u00a0\u202f]|\.\d)/;
const unitAfterNumber = new RegExp("^\\s*" + unitPattern + "\\b", "i");
// Only classify qualifiers attached to this label. A separate trip or service
// field must not invalidate a total reading elsewhere on the page.
const nonTotalLabel =
  /\b(?:trip(?:\s+[ab])?(?:\s+(?:meter|distance))?|journey(?:\s+distance)?|(?:distance|mileage)\s+(?:travelled|traveled|since|remaining)|since\s+(?:last|previous)\s+service|(?:remaining|next|last|previous)\s+service|service\s+(?:interval|due|remaining)|fuel\s+range|(?:remaining\s+)?driving\s+range|warranty(?:\s+limit)?|lease|allowance)(?:\s+(?:total|vehicle|actual|verified|confirmed|current|recorded))*\s*$/i;
const nonTotalAfterLabel =
  /^\s*(?:\(\s*)?(?:allowance|limit|interval|remaining|since|range|per\s+(?:trip|journey)|for\s+(?:the\s+)?(?:warranty|trip|journey))\b/i;
const uncertainLabel =
  /\b(?:not(?:\s+(?:the|actual|verified|confirmed))?|non[-\s]+actual|estimated|approximate(?:ly)?|unverified|unconfirmed|reported|target|recommended|maximum)(?:\s+(?:total|vehicle|actual))*[\s:/()[\]‐‑–—-]*$/i;
const uncertainRemainder =
  /^\s*(?:[([,]\s*)?(?:\?|[█*~±]|(?:not\s+(?:(?:the|an?)\s+)?(?:actual|verified|confirmed)|estimated|approx(?:imate(?:ly)?)?\.?|possibly|uncertain|unconfirmed|unverified|interval|recommended|remaining|due|since)\b)/i;
const alternativeMarker =
  /^(?:or|to|and|versus|vs\.?|possibly|alternat(?:e|ively)|corrected\s+to|correction|revised\s+to)(?=[\s:=])/i;
const prospectiveEvent =
  /\b(?:next|scheduled|planned|upcoming)\s+(?:service|inspection)(?:\s+date)?$/i;
const eventDateLabel = /\b(?:service|invoice|listing|inspection)(?:\s+date)?$/i;

function nextReading(text: string) {
  const initial = text.trimStart();
  const unpunctuated = /^[([,;/|‐‑–—-]/.test(initial)
    ? initial.slice(1).trimStart()
    : initial;
  const marker = alternativeMarker.exec(unpunctuated);
  let value = unpunctuated;
  if (marker) {
    const suffix = unpunctuated.slice(marker[0].length);
    const trimmed = suffix.trimStart();
    const separator = /^[:=]/.test(trimmed);
    const after = separator ? trimmed.slice(1) : suffix;
    value = after.trimStart();
    if (value.length === after.length) return null;
  }
  return /^[\d?█*~[]/.test(value) ? value : null;
}

function distanceInNote(note: string) {
  for (const unit of note.matchAll(/(?:km|kilomet(?:er|re)s?|mi|miles?)\b/gi)) {
    let start = unit.index;
    while (start > 0 && /\s/.test(note[start - 1])) start--;
    const end = start;
    while (start > 0 && /[\d, .\u00a0\u202f]/.test(note[start - 1])) start--;
    if (/\b\d/.test(note.slice(Math.max(0, start - 1), end))) return true;
  }
  return false;
}

type Rejection = "non-total" | "ambiguous" | "unsupported";
type MileageResult = { km: number } | { reason: Rejection };
type Reading = MileageResult & {
  start: number;
  end: number;
  date: string | undefined;
  datedEvent: boolean;
};

function measure(text: string, headerUnit?: string) {
  const value = text.match(reading);
  if (!value) return null;
  const suffix = text.slice(value[0].length).match(unitAfterNumber);
  const afterValue = text.slice(value[0].length);
  if (
    !suffix &&
    (/^[a-z]/i.test(afterValue) ||
      /^\s*(?:mph|kph|kmph|knots|meters|metres|m)\b/i.test(afterValue))
  )
    return null;
  const unit = suffix?.[1] ?? headerUnit;
  if (!unit || (headerUnit && /^mi/i.test(headerUnit) !== /^mi/i.test(unit)))
    return null;
  const remainder = text.slice(value[0].length + (suffix?.[0].length ?? 0));
  // A distance followed by a time denominator is a rate, even with an odometer label.
  if (
    /^\s*(?:\/\s*|per\s+)(?:h|hr|hour|hours|min|minute|minutes|s|sec|second|seconds)\b/i.test(
      remainder,
    )
  )
    return null;
  const amount = Number(value[1].replace(/[, \u00a0\u202f]/g, ""));
  const km = /^mi/i.test(unit) ? Math.round(amount * 1.609344) : amount;
  return Number.isSafeInteger(amount) && km <= 2000000
    ? { km, length: value[0].length + (suffix?.[0].length ?? 0) }
    : null;
}

function hasCompetingReading(
  remainder: string,
  km: number,
  headerUnit?: string,
): boolean {
  let candidateText = remainder;
  while (candidateText) {
    const continuation = nextReading(candidateText);
    if (!continuation) {
      const note = candidateText.match(/^\s*[([]([^\])]*)/);
      return (
        uncertainRemainder.test(candidateText) ||
        !!(note && distanceInNote(note[1]))
      );
    }
    const value = measure(continuation, headerUnit);
    if (!value || value.km !== km) return true;
    candidateText = continuation.slice(value.length).replace(/^\s*[)\]]/, "");
  }
  return false;
}

function readings(text: string): Reading[] {
  const labels = [...text.matchAll(odometerLabel)];
  const dates = [...text.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)];
  let dateIndex = 0;
  return labels.map((label, index) => {
    const start = label.index;
    while (dateIndex < dates.length && dates[dateIndex].index < start)
      dateIndex++;
    const prefix = text
      .slice(Math.max(0, start - 80), start)
      .replace(/[:/()[\]‐‑–—-]/g, " ");
    const tail = text.slice(start + label[0].length, labels[index + 1]?.index);
    const header = tail.match(unitInHeader);
    const headerUnit =
      header?.[1] ?? (/^(?:km|kilomet)/i.test(label[0]) ? "km" : undefined);
    const body = tail.slice(header?.[0].length ?? 0);
    const primary = measure(body, headerUnit);
    const competing =
      primary &&
      hasCompetingReading(body.slice(primary.length), primary.km, headerUnit);
    const date = dates[dateIndex - 1];
    const eventPrefix = date
      ? text
          .slice(Math.max(0, date.index - 40), date.index)
          .trimEnd()
          .replace(/[:|]$/, "")
          .trimEnd()
      : "";
    const location = {
      start,
      end:
        start +
        label[0].length +
        (header?.[0].length ?? 0) +
        (primary?.length ?? 0),
      date: date?.[0],
      datedEvent: !!date && eventDateLabel.test(eventPrefix),
    };
    if (
      nonTotalLabel.test(prefix) ||
      nonTotalAfterLabel.test(tail) ||
      prospectiveEvent.test(eventPrefix)
    )
      return { ...location, reason: "non-total" };
    if (uncertainLabel.test(prefix) || competing)
      return { ...location, reason: "ambiguous" };
    return primary
      ? { ...location, km: primary.km }
      : { ...location, reason: "unsupported" };
  });
}

// Use the whole page (or transcription) to detect conflicts outside a narrow quote.
function resolveMileage(
  excerpt: string,
  date: string | null,
  source: string,
): MileageResult {
  if (!excerpt) return { reason: "unsupported" };
  const start = source.indexOf(excerpt);
  if (start < 0) return { reason: "unsupported" };
  // Identical excerpts on different events cannot uniquely cite the selected field.
  if (source.indexOf(excerpt, start + 1) !== -1) return { reason: "ambiguous" };
  const all = readings(source);
  const fields = all.filter(
    (field) => !("reason" in field && field.reason === "non-total"),
  );
  if (!fields.length)
    return { reason: all.length ? "non-total" : "unsupported" };
  const sourceDates = new Set(source.match(/\b\d{4}-\d{2}-\d{2}\b/g));
  const needsEvent = sourceDates.size > 1;
  const eventFields = needsEvent
    ? fields.filter((field) => field.datedEvent && field.date === date)
    : fields;
  if (needsEvent && (!date || fields.some((field) => !field.datedEvent)))
    return { reason: "ambiguous" };
  if (!eventFields.length) return { reason: "ambiguous" };
  const first = eventFields[0];
  if (date && first.datedEvent && first.date !== date)
    return { reason: "ambiguous" };
  if (
    "reason" in first ||
    eventFields.some((field) => !("km" in field) || field.km !== first.km)
  )
    return "reason" in first && eventFields.length === 1
      ? first
      : { reason: "ambiguous" };
  if (
    !eventFields.some(
      (field) => field.start >= start && field.end <= start + excerpt.length,
    )
  )
    return { reason: "unsupported" };
  return { km: first.km };
}

export function citedMileage(
  excerpt: string,
  date: string | null,
  source: string = excerpt,
): number | null {
  const result = resolveMileage(excerpt, date, source);
  return "km" in result ? result.km : null;
}

const reviewMileage = (fact: Fact, reason: string): Fact => ({
  ...fact,
  km: null,
  reviewReasons: [...new Set([...(fact.reviewReasons || []), reason])],
});

export function validateExtractedMileage(
  fact: Fact,
  provenance: "source-text" | "transcription" | "synthetic",
  source: string = fact.excerpt,
): Fact {
  if (fact.km === null) return fact;
  const result = resolveMileage(fact.excerpt, fact.date, source);
  if ("reason" in result || result.km !== fact.km)
    return reviewMileage(
      fact,
      "reason" in result && result.reason === "non-total"
        ? "Odometer reading is unsupported or ambiguous as total vehicle mileage. The cited field is non-total. Review the original page."
        : "Odometer reading is unsupported or ambiguous in the cited evidence. Review the original page.",
    );
  return { ...fact, mileageProvenance: provenance };
}

// Historical live facts never recorded whether mileage passed this validation.
export function reviewLegacyMileage(document: Doc): Doc {
  let changed = false;
  const facts = document.facts.map((fact) => {
    if (fact.km == null || fact.mileageProvenance) return fact;
    changed = true;
    return reviewMileage(
      fact,
      "Odometer reading predates evidence validation. Reprocess the document or confirm the reading on the original page.",
    );
  });
  return changed
    ? {
        ...document,
        facts,
        status: document.status === "ready" ? "review" : document.status,
      }
    : document;
}

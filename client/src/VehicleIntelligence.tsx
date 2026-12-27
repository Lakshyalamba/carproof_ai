import type { Citation } from "../../server/domain";
import type { VehicleIntelligence as Analysis } from "../../server/vehicle-intelligence";
import { dateLabel } from "./ui";

type OpenCitation = (citation: Citation) => void;

function Sources({ items, open }: { items: Citation[]; open: OpenCitation }) {
  return (
    <div className="intelligence-sources">
      {items.map((source, index) => (
        <button key={index} className="citation" onClick={() => open(source)}>
          Open evidence · p. {source.page}
        </button>
      ))}
    </div>
  );
}

function MileagePlot({ group }: { group: Analysis["mileage"][number] }) {
  if (group.points.length < 2) return null;
  const times = group.points.map((p) => Date.parse(p.date));
  const values = group.points.map((p) => p.km);
  const first = times[0],
    last = times[times.length - 1];
  const low = Math.min(...values),
    high = Math.max(...values);
  const horizontal = (value: number) =>
    last === first ? 240 : 56 + ((value - first) / (last - first)) * 368;
  const vertical = (value: number) =>
    high === low ? 62 : 102 - ((value - low) / (high - low)) * 74;
  return (
    <figure className="mileage-plot">
      <svg
        viewBox="0 0 480 130"
        role="img"
        aria-label={`Recorded mileage points for ${group.identity}. See readings below for dates, values and original pages.`}
      >
        <path
          d="M56 20V104H424 M56 28H424 M56 65H424"
          fill="none"
          stroke="var(--line)"
        />
        <text x="5" y="31">
          {high.toLocaleString()}
        </text>
        {high !== low && (
          <text x="5" y="104">
            {low.toLocaleString()}
          </text>
        )}
        <text x="5" y="17">
          km
        </text>
        {group.points.map((point, i) => (
          <circle
            key={i}
            cx={horizontal(times[i])}
            cy={vertical(point.km)}
            r="5"
            fill="var(--blue)"
          />
        ))}
        <text x="56" y="123">
          {dateLabel(group.points[0].date)}
        </text>
        {first !== last && (
          <text x="424" y="123" textAnchor="end">
            {dateLabel(group.points[group.points.length - 1].date)}
          </text>
        )}
      </svg>
      <figcaption>
        Recorded observations only. See dates and sources below.
      </figcaption>
    </figure>
  );
}

const provenance = {
  "source-text": "Source text",
  transcription: "Scanned-page transcription",
  synthetic: "Synthetic evidence",
  buyer: "Buyer entered",
} as const;

export function VehicleIntelligence({
  analysis,
  open,
  openReference,
  openReport,
}: {
  analysis: Analysis;
  open: OpenCitation;
  openReference: (url: string) => void;
  openReport: () => void;
}) {
  const remaining = analysis.actions.filter((item) => !item.addressed);
  return (
    <section
      className="vehicle-intelligence"
      aria-labelledby="intelligence-title"
    >
      <div className="intelligence-header">
        <div>
          <h2 id="intelligence-title">Vehicle intelligence</h2>
          <p>
            {remaining.some((item) => item.priority === "Important discrepancy")
              ? "Evidence conflict needs review."
              : "Review what the available records support."}
          </p>
        </div>
        <button className="secondary" onClick={openReport}>
          Open investigation checklist
        </button>
      </div>
      <details open>
        <summary>Mileage progression</summary>
        {!analysis.mileage.length && (
          <p>
            No supported, dated total odometer readings can be linked to a
            vehicle.
          </p>
        )}
        {analysis.mileage.map((group) => (
          <div className="intelligence-group" key={group.identity}>
            <h3>Recorded identifier {group.identity}</h3>
            <MileagePlot group={group} />
            <ul className="intelligence-rows">
              {group.points.map((point) => (
                <li key={`${point.date}:${point.km}`}>
                  <div>
                    <strong>{point.km.toLocaleString()} km</strong> ·{" "}
                    {dateLabel(point.date)}
                    <small>
                      {[
                        ...new Set(
                          point.evidence.map(
                            (item) => provenance[item.provenance],
                          ),
                        ),
                      ].join(" · ")}
                      {point.evidence.length > 1 &&
                        " · Repeated in available observations"}
                    </small>
                  </div>
                  <Sources items={point.evidence} open={open} />
                </li>
              ))}
            </ul>
            {group.intervals.length > 0 && (
              <ul className="mileage-intervals">
                {group.intervals.map((interval) => (
                  <li key={interval.from.date}>
                    {dateLabel(interval.from.date)} →{" "}
                    {dateLabel(interval.to.date)} ·{" "}
                    {Math.abs(interval.changeKm).toLocaleString()} km{" "}
                    {interval.changeKm < 0
                      ? "lower"
                      : interval.changeKm > 0
                        ? "higher"
                        : "change"}{" "}
                    over {interval.days} days
                    {interval.kmPerDay !== null && (
                      <>
                        {" "}
                        ·{" "}
                        {interval.kmPerDay.toLocaleString(undefined, {
                          maximumFractionDigits: 1,
                        })}{" "}
                        km/day observed
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
        {analysis.excluded.length > 0 && (
          <details>
            <summary>Readings excluded from progression</summary>
            <ul className="intelligence-rows">
              {analysis.excluded.map((item, index) => (
                <li key={index}>
                  <div>
                    {item.reason}
                    {item.buyerKm !== undefined &&
                      ` · ${item.buyerKm.toLocaleString()} km`}{" "}
                    · {dateLabel(item.date)}
                  </div>
                  <Sources items={[item.source]} open={open} />
                </li>
              ))}
            </ul>
          </details>
        )}
      </details>
      <details>
        <summary>Service history and maintenance</summary>
        <p>
          <strong>{analysis.maintenance.status}.</strong>{" "}
          {analysis.maintenance.reason}
        </p>
        {analysis.maintenance.references.map((source) => (
          <button
            className="source-action"
            key={source.url}
            onClick={() => openReference(source.url)}
          >
            {source.synthetic ? "Synthetic reference" : "Maintenance reference"}{" "}
            · {source.variant} · {source.section}
          </button>
        ))}
        {!analysis.service.length && (
          <p>No readable service documents have been provided.</p>
        )}
        <ul className="intelligence-rows">
          {analysis.service.map((event, index) => (
            <li key={index}>
              <div>
                <strong>{dateLabel(event.date)}</strong> ·{" "}
                {event.status === "mentioned"
                  ? "Mentioned in service record"
                  : "Work unknown"}
                {event.items.length > 0 && (
                  <small>{event.items.join(", ")}</small>
                )}
              </div>
              <Sources items={[event.source]} open={open} />
            </li>
          ))}
        </ul>
      </details>
      <details>
        <summary>Evidence completeness</summary>
        <dl className="coverage-matrix">
          {analysis.coverage.map((item) => (
            <div key={item.category}>
              <dt>
                {item.category} <span>{item.status}</span>
              </dt>
              <dd>{item.explanation}</dd>
            </div>
          ))}
        </dl>
      </details>
      <details>
        <summary>
          Investigation priorities{" "}
          <span className="muted">· {remaining.length} open</span>
        </summary>
        {!remaining.length && (
          <p>No open checklist items for the current evidence.</p>
        )}
        {remaining.map((item) => (
          <article className="investigation-action" key={item.id}>
            <p className="eyebrow">
              {item.priority} ·{" "}
              {item.kind === "evidence" ? "Evidence review" : "Buyer follow-up"}
            </p>
            <h3>{item.title}</h3>
            <p>{item.action}</p>
            <Sources items={item.citations} open={open} />
          </article>
        ))}
      </details>
    </section>
  );
}

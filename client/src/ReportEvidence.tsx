import type { VehicleIntelligence as Analysis } from "../../server/vehicle-intelligence";
import type { Citation } from "../../server/domain";

export function ReportEvidence({
  data,
  documents,
  onCitation,
}: {
  data: Analysis;
  documents: { id: string; name: string }[];
  onCitation: (source: Citation) => void;
}) {
  const names = new Map(documents.map(({ id, name }) => [id, name]));
  const citations = (sources: Citation[]) =>
    sources.map((item, index) => {
      const label = `${names.get(item.documentId) ?? "Source document"} · page ${item.page}`;
      return (
        <span key={index} className="report-source-entry">
          <button
            className="citation no-print"
            onClick={() => onCitation(item)}
          >
            {label}
          </button>
          <span className="print-source">{label}</span>
        </span>
      );
    });
  return (
    <section className="report-evidence-summary">
      <h3>Investigation evidence</h3>
      <p>
        Mileage progression uses dated total readings grouped by recorded
        identity. Buyer corrections and uncertain readings are excluded.
      </p>
      {data.mileage.length ? (
        data.mileage.map((group) => (
          <table key={group.identity}>
            <caption>Mileage history · {group.identity}</caption>
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Recorded km</th>
                <th scope="col">Sources</th>
              </tr>
            </thead>
            <tbody>
              {group.points.map((point) => (
                <tr key={point.date + ":" + point.km}>
                  <td>{point.date}</td>
                  <td>{point.km.toLocaleString()}</td>
                  <td>{citations(point.evidence)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ))
      ) : (
        <p>No supported mileage progression.</p>
      )}
      <h4>Service history</h4>
      {data.structuredService.length ? (
        <ul>
          {data.structuredService.map((row) => (
            <li key={row.id}>
              {row.date ?? "Date unknown"} ·{" "}
              {[row.action, row.component].filter(Boolean).join(" ") ||
                "Work unknown"}{" "}
              · {row.status.replaceAll("-", " ")}{" "}
              {row.review && "· review required"} {citations([row.source])}
            </li>
          ))}
        </ul>
      ) : (
        <p>No service record is available.</p>
      )}
      <h4>Maintenance planning</h4>
      <p>
        <strong>{data.maintenance.status}.</strong> {data.maintenance.reason}
      </p>
      {data.maintenance.schedule.map((row) => (
        <p key={row.action + row.component}>
          {row.action} {row.component} · {row.status} ·{" "}
          {row.synthetic ? "Synthetic reference" : "Applicable reference"} ·{" "}
          {row.reference.title}, {row.reference.section} · assessed {row.asOf}
          {row.distanceInterval &&
            ` · Every ${row.distanceInterval.amount.toLocaleString()} ${row.distanceInterval.unit === "mile" ? "mi" : "km"}`}
          {row.intervalMonths !== null &&
            `${row.distanceInterval ? " or " : " · Every "}${row.intervalMonths} months`}
          {row.dateThreshold && ` · Date threshold: ${row.dateThreshold}`}
          {row.mileageThreshold !== null &&
            ` · Mileage threshold: ${row.mileageThreshold.toLocaleString()} km`}
          {row.whicheverFirst && " · whichever comes first"}
          {citations([row.baseline, ...row.mileageEvidence])}
        </p>
      ))}
      <h4>Evidence completeness</h4>
      <ul>
        {data.coverage.map((row) => (
          <li key={row.category}>
            <strong>{row.category}</strong> · {row.status}. {row.explanation}
          </li>
        ))}
      </ul>
      <p>
        These records cannot establish the vehicle’s condition or suitability
        for purchase. Arrange an independent inspection.
      </p>
    </section>
  );
}

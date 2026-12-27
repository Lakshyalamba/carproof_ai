import { useState } from "react";
import { Dialog } from "./ui";
import {
  RecordComparison,
  sampleRecords,
  type ComparisonRecord,
} from "./RecordComparison";

export function PublicEntry({
  records = sampleRecords,
}: {
  records?: ComparisonRecord[];
}) {
  const [signInInfo, setSignInInfo] = useState(false);
  const configuredWorkspace = import.meta.env.VITE_PRIVATE_WORKSPACE_URL;
  const workspaceUrl =
    configuredWorkspace ||
    (["localhost", "127.0.0.1"].includes(location.hostname)
      ? `${location.protocol}//${location.hostname}:3004/`
      : "");
  const safeWorkspaceUrl =
    workspaceUrl &&
    (() => {
      try {
        const u = new URL(workspaceUrl);
        return (
          u.protocol === "https:" ||
          (u.protocol === "http:" &&
            ["localhost", "127.0.0.1"].includes(u.hostname))
        );
      } catch {
        return false;
      }
    })();
  return (
    <div className="public-entry">
      <nav>
        <a className="brand" href="/">
          CarProof<span>AI</span>
        </a>
        {safeWorkspaceUrl ? (
          <a className="text-button" href={workspaceUrl}>
            Sign in
          </a>
        ) : (
          <button className="text-button" onClick={() => setSignInInfo(true)}>
            Sign in
          </button>
        )}
      </nav>
      <main>
        <div className="entry-copy">
          <p className="eyebrow">VEHICLE INVESTIGATION WORKSPACE</p>
          <h1>Know which questions to ask before you buy.</h1>
          <p className="lead">
            Compare a used car’s records, inspect the evidence, and take a
            specific checklist to the seller.
          </p>
          <a className="button" href="/demo?case=mileage">
            Open sample investigation
          </a>
          <p className="muted">
            Read-only sample · Synthetic documents · No sign-in required
          </p>
        </div>
        <div className="entry-example">
          <div className="sample-vehicle">
            <span>Sample investigation</span>
            <strong>2019 Maruti Suzuki Swift · Petrol</strong>
          </div>
          <RecordComparison records={records} preview />
        </div>
        <div className="entry-steps">
          <p>
            <b>Compare the records</b>
            <br />
            Dates, odometer readings and vehicle identity in one place.
          </p>
          <p>
            <b>Inspect the original page</b>
            <br />
            Open the source behind each finding.
          </p>
          <p>
            <b>Prepare for the seller</b>
            <br />
            Ask for the evidence that would resolve the uncertainty.
          </p>
        </div>
      </main>
      <footer>
        CarProof AI · Evidence before assurance. Private workspaces stay
        separate from the sample.
      </footer>
      {signInInfo && (
        <Dialog
          title="Private workspace sign-in"
          onClose={() => setSignInInfo(false)}
        >
          <p>
            The public sample is read-only and does not connect to private
            accounts. Sign in through your separate CarProof workspace to upload
            records and save private notes.
          </p>
          <p className="muted">
            For local development, start the live app using the README’s sign-in
            setup. This sample never asks for your password.
          </p>
          <button onClick={() => setSignInInfo(false)}>Back to sample</button>
        </Dialog>
      )}
    </div>
  );
}

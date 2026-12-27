import type { PurchasePlan } from "../../server/purchase-money";
import type { VehicleIntelligence } from "../../server/vehicle-intelligence";
import type { runAnswer } from "../../server/agent";
import type { ReferenceCitation } from "../../server/reference-citations";
import type { Case, Doc, Finding } from "../../server/domain";

export type CaseSummary = { cases: Case[]; documents: Doc[] };
export type CaseDetail = {
  case: Case;
  documents: Doc[];
  findings: Finding[];
  evidenceVersion?: string;
  intelligence?: VehicleIntelligence;
  purchasePlan?: PurchasePlan;
};
export type SavedAnswer = { id: string; question: string };
export type MaintenanceAnswer = Awaited<ReturnType<typeof runAnswer>>;
export type MaintenanceReference = ReferenceCitation;
export type ExtractionProgress = {
  documentId: string;
  status: string;
  state: NonNullable<Doc["job"]>["state"] | null;
  attempts?: number | null;
  maxAttempts?: number | null;
  retryAt?: string | null;
  error?: string | null;
};

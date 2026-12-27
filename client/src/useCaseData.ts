import { useEffect, useEffectEvent, useRef, useState } from "react";
import { createPoller } from "./polling";
import { api } from "./request";
import type { Doc } from "../../server/domain";
import type {
  CaseDetail,
  CaseSummary,
  ExtractionProgress,
  SavedAnswer,
} from "./workspace-api";

export function useCaseData(
  id: string,
  events: {
    reset: () => void;
    evidenceChanged: () => void;
    detailLoaded: (detail: CaseDetail) => void;
    caseMissing: (next: string) => void;
    error: (message: string) => void;
  },
) {
  const [summary, setSummary] = useState<CaseSummary>({
    cases: [],
    documents: [],
  });
  const [detail, setDetail] = useState<CaseDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [answers, setAnswers] = useState<SavedAnswer[]>([]);
  const selected = useRef(id);
  const epoch = useRef(0);
  const poller = useRef<ReturnType<typeof createPoller> | null>(null);
  const reset = useEffectEvent(events.reset);
  const evidenceChanged = useEffectEvent(events.evidenceChanged);
  const detailLoaded = useEffectEvent(events.detailLoaded);
  const caseMissing = useEffectEvent(events.caseMissing);
  const showError = useEffectEvent(events.error);

  useEffect(() => {
    epoch.current++;
    selected.current = id;
    setLoading(true);
    setDetail(null);
    setAnswers([]);
    reset();
    let documents: Doc[] = [];
    let version: string | undefined;
    function updateDetail(next: CaseDetail) {
      if (version && version !== next.evidenceVersion) evidenceChanged();
      version = next.evidenceVersion;
      setDetail(next);
      detailLoaded(next);
    }
    const controller = createPoller({
      visible: () => !document.hidden,
      interval: () => {
        const pending = documents.filter((d) => d.status === "processing");
        if (pending.some((d) => d.job?.state !== "pending")) return 5000;
        const wait = Math.min(
          ...pending.map((d) => Date.parse(d.job?.retryAt || "") - Date.now()),
        );
        return Number.isFinite(wait)
          ? Math.min(60000, Math.max(5000, wait))
          : 5000;
      },
      run: async (full, signal) => {
        const generation = epoch.current;
        const valid = () =>
          generation === epoch.current &&
          selected.current === id &&
          !signal.aborted;
        try {
          if (full) {
            const next = await api<CaseSummary>("/cases?summary=1", { signal });
            if (!valid()) return false;
            setSummary(next);
            documents = next.documents;
            if (!next.cases.some((c) => c.id === id)) {
              setDetail(null);
              setAnswers([]);
              caseMissing(next.cases[0]?.id || "");
              return false;
            }
            const [current, saved] = await Promise.all([
              api<CaseDetail>(`/cases/${id}`, { signal }),
              api<SavedAnswer[]>(`/cases/${id}/answers`, { signal }),
            ]);
            if (!valid()) return false;
            updateDetail(current);
            setAnswers(saved);
          } else {
            const pending = documents
              .filter((d) => d.status === "processing")
              .slice(0, 100);
            if (!pending.length) return false;
            const ids = new Set(pending.map((d) => d.id));
            const rows = await api<ExtractionProgress[]>(
              `/extraction-jobs?ids=${encodeURIComponent([...ids].join(","))}`,
              { signal },
            );
            if (!valid()) return false;
            const progress = new Map(rows.map((row) => [row.documentId, row]));
            const changed = pending.some(
              (d) => progress.get(d.id)?.status !== d.status,
            );
            documents = documents.flatMap((doc) => {
              if (!ids.has(doc.id)) return [doc];
              const row = progress.get(doc.id);
              if (!row) return [];
              const job =
                row.state && row.attempts != null && row.maxAttempts != null
                  ? {
                      state: row.state,
                      attempts: row.attempts,
                      maxAttempts: row.maxAttempts,
                      retryAt: row.retryAt ?? undefined,
                      error: row.error ?? undefined,
                    }
                  : doc.job;
              return [{ ...doc, status: row.status, job }];
            });
            const nextDocuments = documents;
            setSummary((current) => ({ ...current, documents: nextDocuments }));
            if (changed) {
              const current = await api<CaseDetail>(`/cases/${id}`, { signal });
              if (!valid()) return false;
              updateDetail(current);
            } else {
              const byId = new Map(documents.map((doc) => [doc.id, doc]));
              setDetail(
                (current) =>
                  current && {
                    ...current,
                    documents: current.documents.map(
                      (doc) => byId.get(doc.id) || doc,
                    ),
                  },
              );
            }
          }
          showError("");
          return documents.some((d) => d.status === "processing");
        } catch (error) {
          if (valid()) {
            showError(
              error instanceof Error
                ? error.message
                : "Unable to refresh this case.",
            );
            if (!full) void controller.refresh();
          }
          return documents.some((d) => d.status === "processing");
        } finally {
          if (valid()) setLoading(false);
        }
      },
    });
    poller.current = controller;
    void controller.refresh();
    const visible = () => controller.visibilityChanged();
    document.addEventListener("visibilitychange", visible);
    return () => {
      epoch.current++;
      controller.stop();
      if (poller.current === controller) poller.current = null;
      document.removeEventListener("visibilitychange", visible);
    };
  }, [id]);

  return {
    cases: summary.cases,
    caseDocuments: summary.documents,
    data: detail?.case.id === id ? detail : null,
    loading,
    answers,
    selected,
    epoch,
    refresh: () => poller.current?.refresh(),
    clearDetail() {
      epoch.current++;
      setDetail(null);
      setLoading(true);
    },
  };
}

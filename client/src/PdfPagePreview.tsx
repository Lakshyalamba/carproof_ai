import React, { useEffect, useRef, useState } from "react";
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentLoadingTask,
  type RenderTask,
} from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { request } from "./request";

GlobalWorkerOptions.workerSrc = workerUrl;

export function PdfPagePreview({
  documentId,
  page,
  name,
  sourceControl,
  supportingDetails,
}: {
  documentId: string;
  page: number;
  name: string;
  sourceControl?: React.ReactNode;
  supportingDetails?: React.ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const element = host.current!;
    const controller = new AbortController();
    let active = true;
    let loading: PDFDocumentLoadingTask | undefined;
    let rendering: RenderTask | undefined;
    // Each selection owns a separate offscreen canvas. Only its completed render
    // may be published; late work cannot paint over a newer selection.
    const canvas = document.createElement("canvas");
    element.replaceChildren();
    setState("loading");
    void (async () => {
      try {
        const response = await request(
          `/documents/${encodeURIComponent(documentId)}/file`,
          { signal: controller.signal, cache: "no-store" },
        );
        const bytes = await response.arrayBuffer();
        if (!active) return;
        loading = getDocument({
          data: bytes,
          maxImageSize: 24000000,
          stopAtErrors: true,
          verbosity: 0,
        });
        const pdf = await loading.promise;
        if (!active) return;
        if (!Number.isInteger(page) || page < 1 || page > pdf.numPages)
          throw Error("Invalid source page");
        const source = await pdf.getPage(page);
        if (!active) return;
        const original = source.getViewport({ scale: 1 });
        const viewport = source.getViewport({
          scale: Math.min(1200 / original.width, 2400 / original.height),
        });
        const density = Math.min(window.devicePixelRatio || 1, 2);
        if (
          ![viewport.width, viewport.height].every(
            (n) => Number.isFinite(n) && n > 0,
          ) ||
          Math.ceil(viewport.width * density) *
            Math.ceil(viewport.height * density) >
            12000000
        )
          throw Error("Invalid page dimensions");
        canvas.width = Math.ceil(viewport.width * density);
        canvas.height = Math.ceil(viewport.height * density);
        canvas.style.width = "100%";
        canvas.style.height = "auto";
        canvas.setAttribute("role", "img");
        canvas.setAttribute("aria-label", `${name} · page ${page}`);
        rendering = source.render({
          canvas,
          viewport,
          transform: [density, 0, 0, density, 0, 0],
        });
        await rendering.promise;
        if (!active) return;
        element.replaceChildren(canvas);
        setState("ready");
      } catch {
        // Neither document contents nor parser/provider errors enter logs or UI.
        if (active) setState("error");
      } finally {
        await loading?.destroy().catch(() => {});
      }
    })();
    return () => {
      active = false;
      controller.abort();
      rendering?.cancel();
      void loading?.destroy().catch(() => {});
      element.replaceChildren();
    };
  }, [documentId, page, attempt, name]);
  return (
    <>
      <div className="pdfcontrols">
        {sourceControl}
        <label>
          Zoom{" "}
          <select
            aria-label="Page zoom"
            value={zoom}
            onChange={(event) => setZoom(Number(event.target.value))}
          >
            <option value={1}>Fit width</option>
            <option value={1.5}>150%</option>
            <option value={2}>200%</option>
          </select>
        </label>
        <span className="pdf-render-status" role="status">
          {state === "loading"
            ? "Loading source page…"
            : state === "ready"
              ? `Rendered page ${page}`
              : ""}
        </span>
      </div>
      {supportingDetails}
      {state === "error" && (
        <div className="pdferror" role="alert">
          Unable to display this PDF page. The excerpt is still available; retry
          or open the original PDF.{" "}
          <button onClick={() => setAttempt((value) => value + 1)}>
            Retry preview
          </button>
        </div>
      )}
      <div className="pdfscroll">
        <div
          ref={host}
          className="pdfpage"
          style={{ width: `${zoom * 100}%` }}
          aria-busy={state === "loading"}
        />
      </div>
    </>
  );
}

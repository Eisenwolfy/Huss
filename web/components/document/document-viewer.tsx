"use client";

import { useEffect, useRef, useState } from "react";
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "lucide-react";
import { Button } from "@ui-sdk/react/button";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import type { Box } from "@/lib/ai/schemas";

export type DocumentHighlight = {
  id: string;
  page: number;
  box: Box;
  number: number;
  state: "active" | "done" | "todo";
};

const ZOOM_STEPS = [1, 1.25, 1.5, 2, 3];
const A4_ASPECT = 297 / 210;
const PAGE_GUTTER = 16;

export function DocumentViewer({
  url,
  title,
  page,
  onPageChange,
  highlights = [],
  onSelectHighlight,
  onMoveHighlight,
}: {
  url: string;
  title: string;
  page: number;
  onPageChange: (page: number) => void;
  highlights?: readonly DocumentHighlight[];
  onSelectHighlight?: (id: string) => void;
  onMoveHighlight?: (id: string, box: Box) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);
  const lastRender = useRef<Promise<unknown>>(Promise.resolve());

  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [failed, setFailed] = useState(false);
  const [fitWidth, setFitWidth] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [aspect, setAspect] = useState(A4_ASPECT);
  const [renderedPage, setRenderedPage] = useState(0);

  const pageWidth = Math.round(fitWidth * zoom);
  const pageCount = pdf?.numPages ?? 0;
  const active = highlights.find((highlight) => highlight.state === "active");

  useEffect(() => {
    let cancelled = false;
    let destroy: (() => void) | undefined;

    (async () => {
      const pdfjs = await import("pdfjs-dist");
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        "pdfjs-dist/build/pdf.worker.min.mjs",
        import.meta.url,
      ).toString();
      const task = pdfjs.getDocument({ url });
      destroy = () => void task.destroy();
      const loaded = await task.promise;
      if (!cancelled) setPdf(loaded);
    })().catch(() => {
      if (!cancelled) setFailed(true);
    });

    return () => {
      cancelled = true;
      destroy?.();
    };
  }, [url]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      setFitWidth(Math.max(0, Math.floor(entry.contentRect.width) - PAGE_GUTTER * 2));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!pdf || !canvas || pageWidth === 0) return;
    let cancelled = false;
    let task: RenderTask | undefined;

    const previous = lastRender.current;
    const run = (async () => {
      await previous.catch(() => {});
      if (cancelled) return;
      const pdfPage = await pdf.getPage(page);
      if (cancelled) return;

      const base = pdfPage.getViewport({ scale: 1 });
      const density = Math.min(window.devicePixelRatio || 1, 3);
      const viewport = pdfPage.getViewport({ scale: (pageWidth / base.width) * density });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      setAspect(base.height / base.width);

      task = pdfPage.render({ canvas, viewport });
      await task.promise;
      if (!cancelled) setRenderedPage(page);
    })();
    lastRender.current = run;
    run.catch((error: unknown) => {
      const wasCancelled =
        error instanceof Error && error.name === "RenderingCancelledException";
      if (!cancelled && !wasCancelled) setFailed(true);
    });

    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [pdf, page, pageWidth]);

  useEffect(() => {
    const container = scrollRef.current;
    const target = activeRef.current;
    if (!container || !target || renderedPage !== page) return;
    const containerBox = container.getBoundingClientRect();
    const targetBox = target.getBoundingClientRect();
    container.scrollBy({
      top: targetBox.top - containerBox.top - (containerBox.height - targetBox.height) / 2,
      left: targetBox.left - containerBox.left - (containerBox.width - targetBox.width) / 2,
      behavior: "smooth",
    });
  }, [active?.id, renderedPage, page, pageWidth]);

  const zoomIndex = ZOOM_STEPS.indexOf(zoom);

  return (
    <div className="flex h-full min-h-0 flex-col bg-(--ui-muted)">
      <div
        role="group"
        aria-label="Document controls"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-(--ui-border) bg-(--ui-background) px-3 py-2"
      >
        <div className="flex items-center gap-1">
          <Button
            aria-label="Previous page"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
          >
            <ChevronLeftIcon aria-hidden="true" className="size-4" />
          </Button>
          <p className="min-w-24 text-center text-sm tabular-nums" aria-live="polite">
            Page {page}
            {pageCount ? ` of ${pageCount}` : ""}
          </p>
          <Button
            aria-label="Next page"
            disabled={!pageCount || page >= pageCount}
            onClick={() => onPageChange(page + 1)}
          >
            <ChevronRightIcon aria-hidden="true" className="size-4" />
          </Button>
        </div>
        <div className="flex items-center gap-1">
          <Button
            aria-label="Zoom out"
            disabled={zoomIndex <= 0}
            onClick={() => setZoom(ZOOM_STEPS[zoomIndex - 1])}
          >
            <ZoomOutIcon aria-hidden="true" className="size-4" />
          </Button>
          <p className="w-12 text-center text-sm tabular-nums">{Math.round(zoom * 100)}%</p>
          <Button
            aria-label="Zoom in"
            disabled={zoomIndex >= ZOOM_STEPS.length - 1}
            onClick={() => setZoom(ZOOM_STEPS[zoomIndex + 1])}
          >
            <ZoomInIcon aria-hidden="true" className="size-4" />
          </Button>
          <Button render={<a href={url} target="_blank" rel="noreferrer" />}>
            <ExternalLinkIcon aria-hidden="true" className="size-4" />
            Open file
          </Button>
        </div>
      </div>

      <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-auto">
        {failed ? (
          <p role="alert" className="p-6 text-sm">
            This document could not be displayed.{" "}
            <a href={url} target="_blank" rel="noreferrer" className="font-medium underline">
              Open the file
            </a>{" "}
            instead.
          </p>
        ) : (
          <div
            data-page
            className="relative m-4 bg-white shadow-md"
            style={{ width: pageWidth || undefined, aspectRatio: `1 / ${aspect}` }}
          >
            <canvas
              ref={canvasRef}
              role="img"
              aria-label={`${title}, page ${page}`}
              className="block size-full"
            />
            {renderedPage !== page ? (
              <p className="absolute inset-0 flex items-center justify-center bg-white text-sm text-neutral-600">
                Loading page {page}…
              </p>
            ) : (
              highlights
                .filter((highlight) => highlight.page === page)
                .map((highlight) => (
                  <HighlightBox
                    key={highlight.id}
                    highlight={highlight}
                    ref={highlight.state === "active" ? activeRef : undefined}
                    onSelect={onSelectHighlight}
                    onMove={highlight.state === "active" ? onMoveHighlight : undefined}
                  />
                ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function HighlightBox({
  highlight,
  ref,
  onSelect,
  onMove,
}: {
  highlight: DocumentHighlight;
  ref?: React.Ref<HTMLButtonElement>;
  onSelect?: (id: string) => void;
  onMove?: (id: string, box: Box) => void;
}) {
  const { box, state } = highlight;
  const pad = onMove ? 0 : 0.006;

  function drag(event: React.PointerEvent<HTMLElement>, resize: boolean) {
    const page = event.currentTarget.closest("[data-page]")?.getBoundingClientRect();
    if (!onMove || !page) return;
    event.preventDefault();
    event.stopPropagation();
    const grip = event.currentTarget;
    const from = { x: event.clientX, y: event.clientY };
    const limit = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
    const round = (value: number) => Math.round(value * 10_000) / 10_000;
    grip.setPointerCapture(event.pointerId);
    const move = (next: PointerEvent) => {
      const dx = (next.clientX - from.x) / page.width;
      const dy = (next.clientY - from.y) / page.height;
      onMove(
        highlight.id,
        resize
          ? { ...box, width: round(limit(box.width + dx, 0.01, 1 - box.x)), height: round(limit(box.height + dy, 0.005, 1 - box.y)) }
          : { ...box, x: round(limit(box.x + dx, 0, 1 - box.width)), y: round(limit(box.y + dy, 0, 1 - box.height)) },
      );
    };
    const stop = () => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", stop);
      grip.removeEventListener("pointercancel", stop);
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", stop);
    grip.addEventListener("pointercancel", stop);
  }

  return (
    <button
      ref={ref}
      type="button"
      tabIndex={-1}
      aria-hidden="true"
      onClick={() => onSelect?.(highlight.id)}
      onPointerDown={onMove ? (event) => drag(event, false) : undefined}
      style={{
        left: `${(box.x - pad) * 100}%`,
        top: `${(box.y - pad) * 100}%`,
        width: `${(box.width + pad * 2) * 100}%`,
        height: `${(box.height + pad * 2) * 100}%`,
        animation: state === "active" ? "hus-pulse 1.6s ease-in-out 3" : undefined,
      }}
      className={`absolute rounded-md transition-colors ${onMove ? "cursor-move touch-none" : "cursor-pointer"} ${
        state === "active"
          ? "border-[3px] border-[#1570b8] bg-[#1570b824]"
          : state === "done"
            ? "border-2 border-[oklch(0.42_0.12_155)] bg-[oklch(0.42_0.12_155/0.08)]"
            : "border-2 border-dashed border-[#1570b899] hover:bg-[#1570b814]"
      }`}
    >
      <span
        className={`absolute top-1/2 -left-7 flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-xs font-semibold text-white shadow ${
          state === "done" ? "bg-[oklch(0.42_0.12_155)]" : "bg-[#1570b8]"
        }`}
      >
        {state === "done" ? <CheckIcon className="size-3.5" strokeWidth={3} /> : highlight.number}
      </span>
      {onMove ? (
        <span
          onPointerDown={(event) => drag(event, true)}
          className="absolute -right-1.5 -bottom-1.5 size-3.5 cursor-nwse-resize touch-none rounded-sm border-2 border-white bg-[#1570b8]"
        />
      ) : null}
    </button>
  );
}

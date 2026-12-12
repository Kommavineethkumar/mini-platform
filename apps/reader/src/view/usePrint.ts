import { useCallback, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Rotation } from "../core";
import type { PdfDocument } from "../pdf";
import { clearPrint, printPages } from "./print";

export type PrintState =
  | { phase: "idle" }
  | { phase: "preparing"; done: number; total: number }
  | { phase: "unavailable" }
  | { phase: "failed" };

export interface PrintInput {
  doc: PdfDocument | null;
  generation: number;
  rotation: Rotation;
  /** "printed" and "cancelled" end the job: the dialog can close. */
  onDone: () => void;
  /** The engine; tests swap it. */
  print?: typeof printPages;
}

export interface PrintJob {
  state: PrintState;
  start: (pages: number[]) => void;
  cancel: () => void;
  reset: () => void;
}

/** One print job's own handle: `stopped` is what the engine's `cancelled()` reads. */
interface Running { stopped: boolean }

/**
 * Drives the print engine for the open document. Cancel, another document, closing the PDF or unmounting stops the job
 * and clears what it left in the page; a result that arrives for a job that is no longer the current one is dropped.
 */
export function usePrint(input: PrintInput): PrintJob {
  const [state, setState] = useState<PrintState>({ phase: "idle" });
  const latest = useRef(input);
  latest.current = input;
  const running = useRef<Running | null>(null);
  const mounted = useRef(true);

  /** Stops the job in flight, if any. Does not touch the state. */
  const halt = useCallback(() => {
    const job = running.current;
    running.current = null;
    if (job) job.stopped = true;
  }, []);

  // start, cancel and reset keep one identity for the hook's life: they read only refs (the latest input) and setState.
  const cancel = useCallback(() => {
    const wasPreparing = running.current !== null;
    halt();
    if (wasPreparing) clearPrint();
    if (mounted.current) setState({ phase: "idle" });
  }, [halt]);

  const start = useCallback((pages: number[]) => {
    const { doc, rotation, print = printPages } = latest.current;
    if (!mounted.current || running.current || !doc) return;
    const job: Running = { stopped: false };
    running.current = job;
    const live = () => running.current === job && mounted.current;
    setState({ phase: "preparing", done: 0, total: pages.length });
    const o = {
      onProgress: (done: number, total: number) => { if (live()) setState({ phase: "preparing", done, total }); },
      cancelled: () => job.stopped,
    };
    // An engine that throws before returning a promise ends the same way as one that rejects.
    let printing: Promise<"printed" | "cancelled" | "unavailable">;
    try { printing = print(doc, pages, rotation, o); } catch (e) { printing = Promise.reject(e); }
    printing.then(
      (result) => {
        if (!live()) return;
        running.current = null;
        if (result === "unavailable") { setState({ phase: "unavailable" }); return; }
        setState({ phase: "idle" });
        latest.current.onDone();
      },
      () => {
        if (!live()) return;
        running.current = null;
        setState({ phase: "failed" });
      },
    );
  }, []);

  const reset = useCallback(() => { if (!running.current) setState({ phase: "idle" }); }, []);

  // Another document, or the PDF closed: the job is dropped and whatever it left in the page goes.
  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) { first.current = false; return; }
    if (!running.current) clearPrint();
    cancel();
  }, [input.generation, input.doc === null]);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; halt(); clearPrint(); };
  }, []);

  return { state, start, cancel, reset };
}

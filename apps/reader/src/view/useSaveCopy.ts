import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ReadAllOptions } from "../session";
import { copyName, saveCopy } from "./save";

/** Reads every byte of the open document (the session's `bytes`). */
export type ReadAll = (opts: ReadAllOptions) => Promise<Uint8Array>;

export interface SaveCopyInput {
  read: ReadAll;
  /** The open document's file name; the copy is offered under `copyName(name)`. */
  name: string;
  /** Read in slices: the read can take a while, so it shows progress and can be cancelled. A whole file saves at once. */
  ranged: boolean;
  /** The open document: when it changes (another document, or the PDF closed) a copy being prepared is cancelled. */
  generation: number;
  /** Still in the scope that prepared these bytes, just before browser handoff. */
  canDownload?: () => boolean;
  /** A download started under `name`. */
  onStarted: (name: string) => void;
  /** The read failed, or the browser refused the download. */
  onFailed: (error?: unknown) => void;
  /** Hands the bytes to the browser; false when it refused. Tests swap it. */
  save?: (bytes: Uint8Array, name: string) => boolean;
}

export interface SaveCopy {
  /** The percent read so far while a ranged copy is being prepared, else null. */
  preparing: number | null;
  /** Starts a copy. Ignored while one is being prepared. */
  start: () => void;
  /** Stops the copy being prepared: nothing is downloaded and nothing is reported. */
  cancel: () => void;
}

const isAbort = (e: unknown) => (e as Error | null)?.name === "AbortError";

/**
 * "Save a copy": reads the open document's bytes and hands them to the browser as a download. A ranged read reports
 * its percent as it goes; Cancel, another document, closing the PDF or unmounting stops the read without a word.
 */
export function useSaveCopy(input: SaveCopyInput): SaveCopy {
  const [preparing, setPreparing] = useState<number | null>(null);
  const latest = useRef(input);
  latest.current = input;
  /** The read in flight, if any: aborting it is how every way of stopping works. */
  const running = useRef<AbortController | null>(null);
  const mounted = useRef(true);

  const stop = () => {
    const ctrl = running.current;
    running.current = null;
    ctrl?.abort();
    if (mounted.current) setPreparing(null);
  };

  // A download control belongs to the PDF that rendered it, even if its callback is delivered late.
  const generation = input.generation;
  const sameDocument = () => latest.current.generation === generation;

  const start = () => {
    if (!mounted.current || running.current || !sameDocument()) return;
    const { read, name, ranged } = latest.current;
    const ctrl = new AbortController();
    running.current = ctrl;
    // This read's own state updates; none once it is no longer the read in flight (stopped, or the hook unmounted).
    const live = () => running.current === ctrl && mounted.current && sameDocument();
    if (ranged) setPreparing(0);
    const onProgress = ranged
      ? (done: number, total: number) => { if (live()) setPreparing(total > 0 ? Math.floor((done / total) * 100) : 0); }
      : undefined;
    // A read that throws before returning a promise ends the same way as one that rejects.
    let reading: Promise<Uint8Array>;
    try { reading = read({ signal: ctrl.signal, onProgress }); } catch (e) { reading = Promise.reject(e); }
    reading.then(
      (bytes) => {
        if (!live()) return;
        running.current = null;
        setPreparing(null);
        if (input.canDownload?.() === false) return;
        const { save = saveCopy, onStarted, onFailed } = latest.current;
        const file = copyName(name);
        if (save(bytes, file)) onStarted(file); else onFailed();
      },
      (e: unknown) => {
        if (!live()) return;
        running.current = null;
        setPreparing(null);
        if (!isAbort(e)) latest.current.onFailed(e);
      },
    );
  };

  // Another document, or the PDF closed: whatever was being prepared is dropped, as if cancelled.
  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) { first.current = false; return; }
    stop();
  }, [input.generation]);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; stop(); };
  }, []);

  // A Cancel belongs to the attempt shown in its strip, not a later read of the same document.
  const shown = running.current;
  return { preparing, start, cancel: () => { if (shown && running.current === shown && sameDocument()) stop(); } };
}

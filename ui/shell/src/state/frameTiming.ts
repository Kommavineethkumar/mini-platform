// Where an app frame spends its first seconds. Each frame that opens leaves one `mini:frame-open` measure on the
// performance timeline (the latest only), and a record in `frameOpens`, which `frameOpenReport()` hands over as JSON
// (and `window.__miniFrameOpens()` returns when the shell is opened with `?perf=1`). Marks are taken from the shell's own
// clock: when the frame was asked for, when it was first shown, when its document fired `load`, and when its handshake
// finished (the app is ready to be used). The first paint inside the app's own document is not visible from here; the
// native probe measures that (docs/PERFORMANCE-2026-11-17.md).
import { signal } from "@preact/signals";

export const FRAME_MEASURE = "mini:frame-open";
/** The report keeps this many of the latest opens. */
export const FRAME_OPENS_KEPT = 30;

export interface FrameOpen {
  app: string;
  instance: string;
  /** The frame was created hidden (kept warm), so "shown" came after it started loading. */
  prewarmed: boolean;
  /** The frame reached ready; false when its handshake failed. */
  ok: boolean;
  /** Milliseconds from asking for the frame to its document's `load`; null when it never fired before the end. */
  loadMs: number | null;
  /** Milliseconds from asking for the frame to the end (ready, or the failure). */
  readyMs: number;
  /** Milliseconds from the frame first being shown to the end; null if it was never shown. 0 when ready came first. */
  shownToReadyMs: number | null;
  /** Milliseconds from the click (or key) that asked for the app to the frame first being shown; null when no ask was noted. */
  askToShownMs: number | null;
  /** Milliseconds from that ask to the end (ready, or the failure); null when no ask was noted. */
  askToReadyMs: number | null;
}

/** An ask older than this belongs to something else: a focus on a frame that was already on screen never creates a show. */
export const ASK_STALE_MS = 3000;
/** Item id to the time of the ask. */
const asks = new Map<string, number>();

/** The person asked for the frame of item `instance` (open or focus). Only that frame answers it, so a prewarm or a second instance of the same app never takes it. */
export function noteFrameAsk(instance: string): void {
  asks.set(instance, now());
}

function takeAsk(instance: string): number | null {
  const at = asks.get(instance);
  if (at === undefined) return null;
  asks.delete(instance);
  return now() - at <= ASK_STALE_MS ? at : null;
}

const now = () => performance.now();

export const frameOpens = signal<readonly FrameOpen[]>([]);

export interface FrameTimer {
  /** The frame is on screen now. Only the first call counts; after the open ended it fills in a missing shown-to-ready time as 0. */
  shown(): void;
  /** The frame's document fired `load`. Only the first call counts. */
  loaded(): void;
  /** The open is over: the handshake finished (`ok`) or failed. Only the first call counts. */
  finish(ok: boolean): void;
}

const round = (ms: number) => Math.round(ms * 10) / 10;

export function startFrameTimer(app: string, instance: string, hidden: boolean): FrameTimer {
  const begin = now();
  let askedAt = takeAsk(instance);
  let shownAt: number | null = hidden ? null : begin;
  let loadAt: number | null = null;
  let done = false;
  let recorded: FrameOpen | null = null;
  return {
    shown() {
      if (shownAt !== null) return;
      shownAt = now();
      askedAt ??= takeAsk(instance);
      // A frame kept warm can be ready before anyone sees it. The first show after that is the open the person feels: the
      // frame was already ready, so it took no time. Fill that in on the record that is already kept.
      if (done && recorded && recorded.shownToReadyMs === null) {
        const filled = { ...recorded, shownToReadyMs: 0, askToShownMs: askedAt === null ? null : round(shownAt - askedAt), askToReadyMs: askedAt === null ? null : round(shownAt - askedAt) };
        frameOpens.value = frameOpens.value.map((o) => (o === recorded ? filled : o));
        recorded = filled;
      }
    },
    loaded() { if (loadAt === null) loadAt = now(); },
    finish(ok) {
      if (done) return;
      done = true;
      const end = now();
      const open: FrameOpen = {
        app, instance, prewarmed: hidden, ok,
        loadMs: loadAt === null ? null : round(loadAt - begin),
        readyMs: round(end - begin),
        shownToReadyMs: shownAt === null ? null : round(Math.max(0, end - shownAt)),
        askToShownMs: askedAt === null || shownAt === null ? null : round(Math.max(0, shownAt - askedAt)),
        askToReadyMs: askedAt === null ? null : round(Math.max(0, end - askedAt)),
      };
      performance.clearMeasures(FRAME_MEASURE);
      performance.measure(FRAME_MEASURE, { start: begin, end, detail: open });
      recorded = open;
      frameOpens.value = [...frameOpens.value, open].slice(-FRAME_OPENS_KEPT);
    },
  };
}

/** The recorded opens as JSON, with the clock origin so runs on different machines line up. */
export function frameOpenReport(): string {
  return JSON.stringify({ timeOrigin: performance.timeOrigin, opens: frameOpens.value }, null, 2);
}

/** `?perf=1` on the shell's address turns the console report on. */
export function perfOverlayOn(search: string = location.search): boolean {
  return new URLSearchParams(search).get("perf") === "1";
}

if (typeof window !== "undefined" && perfOverlayOn()) {
  (window as unknown as { __miniFrameOpens?: () => string }).__miniFrameOpens = frameOpenReport;
}

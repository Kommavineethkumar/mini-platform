// User Timing for closing the tab in front: from the press to the moment the next tab was handed the screen (baseline T2).
// Never throws, so timing can never break a close.

export const CLOSE_MEASURE = "mini:tab-close";
const CLOSE_START = "mini:tab-close-start";
const CLOSE_END = "mini:tab-close-end";

/** Start timing a close. Call the returned function once the next tab is in front (or known to be absent). Only the latest
 * `mini:tab-close` measure stays in the buffer, so it never grows. `detail.next` is "activated" or "none". */
export function startCloseTimer(): (next: "activated" | "none") => void {
  const start = `${CLOSE_START}:${Math.random().toString(36).slice(2, 8)}`;
  try { performance.mark(start); } catch { /* timing is optional */ }
  return (next) => {
    try {
      performance.mark(CLOSE_END);
      performance.clearMeasures(CLOSE_MEASURE);
      performance.measure(CLOSE_MEASURE, { start, end: CLOSE_END, detail: { next } });
    } catch { /* the start mark is missing: nothing to report */ }
    try { performance.clearMarks(start); performance.clearMarks(CLOSE_END); } catch { /* timing is optional */ }
  };
}

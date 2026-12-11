// The `?perf=1` overlay: the last app frame opens as a small table, newest first, so a slow open can be seen as it happens
// (state/frameTiming.ts holds the numbers; `window.__miniFrameOpens()` returns the same as JSON).
import { signal } from "@preact/signals";
import { frameOpens, perfOverlayOn, type FrameOpen } from "../state/frameTiming";
import "./frameOpensOverlay.css";

/** How many rows the overlay shows; the report keeps more. */
export const OVERLAY_ROWS = 8;
const dismissed = signal(false);

const ms = (v: number | null) => (v === null ? "–" : `${v}`);

function row(o: FrameOpen, n: number) {
  return (
    <tr key={`${o.instance}-${n}`} data-ok={o.ok ? "true" : "false"}>
      <th scope="row">{o.app}{o.prewarmed ? " (warm)" : ""}</th>
      <td>{ms(o.askToShownMs)}</td>
      <td>{ms(o.loadMs)}</td>
      <td>{ms(o.askToReadyMs ?? o.readyMs)}</td>
      <td>{o.ok ? "ready" : "failed"}</td>
    </tr>
  );
}

export function FrameOpensOverlay({ on = perfOverlayOn() }: { on?: boolean }) {
  if (!on || dismissed.value) return null;
  const rows = frameOpens.value.slice(-OVERLAY_ROWS).reverse();
  return (
    <section class="fo-overlay" role="region" aria-label="App open times">
      <header class="fo-head">
        <strong>App opens (ms)</strong>
        <button type="button" class="sl-btn" onClick={() => { dismissed.value = true; }}>Hide</button>
      </header>
      {rows.length === 0 ? (
        <p class="fo-empty">No app has opened yet.</p>
      ) : (
        <table class="fo-table">
          <thead>
            <tr><th scope="col">App</th><th scope="col">Ask to shown</th><th scope="col">Load (from create)</th><th scope="col">Ready (from ask)</th><th scope="col">Result</th></tr>
          </thead>
          <tbody>{rows.map(row)}</tbody>
        </table>
      )}
    </section>
  );
}

/** For tests: bring the overlay back after Hide. */
export function resetFrameOpensOverlay(): void { dismissed.value = false; }

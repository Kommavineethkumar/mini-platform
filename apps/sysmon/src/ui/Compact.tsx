// The small status for the sidebar panel (or any narrow pane): processor and memory with a trend line each, the disk total, and a
// way to the full page. The same feed as the Diagnostics page, drawn for 200 px of width.
import { Banner } from "@mini/kit";
import { bytes, cpu as pct, readAt } from "../core/format";
import { loadStatus } from "../core/status";
import type { Live } from "../live";
import { Spark } from "./Spark";
import { TakenNote } from "./Taken";
import { useLive } from "./useLive";

export function Compact({ live, openDiagnostics, openLibrary }: { live: Live; openDiagnostics: () => void; openLibrary?: () => void }) {
  useLive(live);
  const s = live.snap;
  if (!s && live.taken) return <main class="sm compact"><TakenNote live={live} compact openLibrary={openLibrary} /></main>;
  if (!s) return <main class="sm compact"><p class="muted t-meta" role={live.error ? "alert" : "status"}>{live.error ?? "Reading how much Mini uses…"}</p></main>;
  const status = loadStatus(s);
  const tail = live.hist.slice(-30);
  const peak = (f: (p: (typeof tail)[number]) => number) => tail.reduce((m, p) => Math.max(m, f(p)), 0);
  return (
    <main class="sm compact" aria-label="Mini's resource use" data-mini-region="status" data-mini-region-label="System status">
      {/* While Mini does not answer, the last reading is no answer to how it runs now. */}
      {!live.taken && !live.error && <p class="c-answer" data-busy={status.busy ? "" : undefined} title={status.why}><span class="sm-dot" aria-hidden="true" />{status.busy ? `Busy. ${status.why}` : status.label}</p>}
      <div class="c-row">
        <div><div class="c-l">Processor</div><div class="c-v num">{pct(s.totals.cpu)}</div></div>
        <Spark values={tail.map((p) => p.cpu)} max={Math.max(10, peak((p) => p.cpu) * 1.1)} width={96} height={28} />
      </div>
      <div class="c-row">
        <div><div class="c-l">Memory</div><div class="c-v num">{bytes(s.totals.rssBytes)}</div></div>
        <Spark values={tail.map((p) => p.rss)} max={Math.max(1, peak((p) => p.rss) * 1.15)} width={96} height={28} />
      </div>
      <div class="c-row">
        <div><div class="c-l">Disk</div><div class="c-v num">{s.disk.scannedAt ? bytes(s.disk.totalBytes) : "Measuring"}</div></div>
        <button type="button" class="btn sm ghost" onClick={openDiagnostics}>Details</button>
      </div>
      {live.error && <Banner tone="warn" role="alert">{live.error}</Banner>}
      <TakenNote live={live} compact openLibrary={openLibrary} />
      <p class="t-meta muted">Mini only · {readAt(s.t, Date.now())}</p>
    </main>
  );
}

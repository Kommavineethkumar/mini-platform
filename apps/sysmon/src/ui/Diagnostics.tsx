// The full Diagnostics page: tiles, live charts (processor and memory by part of Mini), disk by folder with the two actions for
// caches Mini can rebuild, a process table, health numbers, and "Copy diagnostics". Everything here is about Mini only.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { MetricsDiskCategory, MetricsGroup } from "../core/types";
import { appName, ago, bytes, clock, cpu as pct, duration, plural } from "../core/format";
import { groupName, seriesFor, type Series } from "../core/model";
import { buildReport } from "../core/report";
import { focusGroups, focusNote, type AddOnFocus } from "../core/addOns";
import { Banner, EmptyPanel, Segmented } from "@mini/kit";
import type { Live } from "../live";
import { Bars, type BarRow } from "./Bars";
import { Legend, LineChart } from "./LineChart";
import { PondSection, type PondView } from "./Pond";
import { Spark } from "./Spark";
import { TakenNote } from "./Taken";
import { useLive } from "./useLive";

export interface Actions {
  /** Puts text on the clipboard; false when the browser refused, so the page shows the text to copy by hand. */
  copy(text: string): Promise<boolean>;
  openCacheFolder(): Promise<void>;
  clearCaches(): Promise<{ freedBytes: number; folders: number; skippedRunning: string[] }>;
}

const nameOf = (g: MetricsGroup) => groupName(g, appName);
const inShell = () => {
  try { return typeof window !== "undefined" && window.parent !== window; } catch { return false; }
};

function Tile({ label, value, caption, spark }: { label: string; value: string; caption: string; spark?: { values: number[]; max: number } }) {
  return (
    <div class="tile">
      <div class="tile-l">{label}</div>
      <div class="tile-v num">{value}</div>
      <div class="t-meta">{caption}</div>
      {spark && <Spark values={spark.values} max={spark.max} width={150} height={30} />}
    </div>
  );
}

function SeriesTable({ times, series, format }: { times: number[]; series: Series[]; format: (v: number) => string }) {
  const rows = times.map((t, i) => ({ t, i })).slice(-20).reverse();
  return (
    <div class="tbl-wrap">
      <table class="tbl">
        <thead><tr><th scope="col">Time</th>{series.map((s) => <th scope="col" key={s.id} class="r">{s.name}</th>)}</tr></thead>
        <tbody>{rows.map(({ t, i }) => <tr key={t}><td class="num">{clock(t)}</td>{series.map((s) => <td key={s.id} class="r num">{s.values[i] === null || s.values[i] === undefined ? "–" : format(s.values[i]!)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

function ChartCard({ title, sub, times, series, format, floor, label }: { title: string; sub: string; times: number[]; series: Series[]; format: (v: number) => string; floor: number; label: string }) {
  const [table, setTable] = useState(false);
  return (
    <section class="card" aria-label={title}>
      <header class="card-h">
        <div><h2>{title}</h2><p class="muted">{sub}</p></div>
        <button type="button" class="btn sm ghost" aria-pressed={table} onClick={() => setTable(!table)}>{table ? "Show chart" : "Show as table"}</button>
      </header>
      {times.length < 2 ? <EmptyPanel size="compact" icon={null} title="Collecting samples." body="The chart fills in as Mini is measured." />
        : table ? <SeriesTable times={times} series={series} format={format} />
        : <><LineChart times={times} series={series} format={format} floor={floor} label={label} /><Legend series={series} format={format} /></>}
    </section>
  );
}

function diskRows(cats: MetricsDiskCategory[], busy: boolean, scanning: boolean, taken: boolean, a: { open: () => void; clear: () => void }): BarRow[] {
  return cats.filter((c) => c.bytes > 0 || c.clearable).sort((x, y) => y.bytes - x.bytes).map((c) => ({
    id: c.id, label: c.label, value: c.bytes, display: bytes(c.bytes), tone: c.id === "caches" ? undefined : "faint",
    note: c.clearable ? (c.clearableBytes > 0 ? `${bytes(c.clearableBytes)} Mini can clear` : "Nothing Mini can clear right now") : plural(c.files, "file"),
    actions: c.clearable && !taken ? (
      <>
        <button type="button" class="btn sm" disabled={busy} onClick={a.open}>Open folder</button>
        <button type="button" class="btn sm danger" disabled={busy || scanning || c.clearableBytes <= 0} onClick={a.clear}>Clear cache…</button>
      </>
    ) : undefined,
  }));
}

/** `pond`: System Monitor as a pond (Labs, `labsPond`) is on, so the page opens on the pond with List and Numbers beside it. */
/**
 * `addOns`: opened from the shell's Add-on performance warning (core/addOns.ts): the page shows Numbers with those add-ons'
 * parts of Mini marked, and a note that can be closed. A new hand-off (a new object) shows again.
 */
export function Diagnostics({ live, actions, appVersion, pond = false, addOns = null, openLibrary }: { live: Live; actions: Actions; appVersion: string; pond?: boolean; addOns?: AddOnFocus | null; openLibrary?: () => void }) {
  useLive(live);
  const [view, setView] = useState<PondView>("pond");
  const [focus, setFocus] = useState<AddOnFocus | null>(addOns);
  useEffect(() => { if (addOns) { setFocus(addOns); setView("numbers"); } }, [addOns]);
  const shown: PondView = pond ? view : "numbers";
  // "Show all numbers" from a creature: Numbers, with that part's row in the Processes table focused.
  const [focusGroup, setFocusGroup] = useState<string | null>(null);
  useEffect(() => {
    if (shown !== "numbers" || !focusGroup) return;
    const row = [...document.querySelectorAll<HTMLElement>("tr[data-group]")].find((r) => r.dataset.group === focusGroup);
    const head = row?.querySelector<HTMLElement>("th");
    head?.focus();
    head?.scrollIntoView?.({ block: "center" });
    setFocusGroup(null);
  }, [shown, focusGroup]);
  const snap = live.snap;
  // An add-on hand-off brings the first marked row into view once, when the numbers are there.
  const scrolledFor = useRef<AddOnFocus | null>(null);
  useEffect(() => {
    if (!focus || !snap || shown !== "numbers" || scrolledFor.current === focus) return;
    const first = focusGroups(snap.groups, focus)[0];
    scrolledFor.current = focus;
    if (first) setFocusGroup(first);
  }, [focus, snap, shown]);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [manual, setManual] = useState<string | null>(null);
  const hist = live.hist;
  const derived = useMemo(() => {
    if (!snap) return null;
    const times = hist.map((p) => p.t);
    const cpuSeries = seriesFor(hist, snap, live.colors, 0, nameOf);
    const memSeries = seriesFor(hist, snap, live.colors, 1, nameOf);
    const tail = hist.slice(-40);
    let cpuPeak = 0, rssPeak = 0;
    const cpuVals: number[] = [];
    const rssVals: number[] = [];
    for (const p of tail) {
      cpuVals.push(p.cpu);
      rssVals.push(p.rss);
      if (p.cpu > cpuPeak) cpuPeak = p.cpu;
      if (p.rss > rssPeak) rssPeak = p.rss;
    }
    const memRows: BarRow[] = [...snap.groups].sort((a, b) => b.rssBytes - a.rssBytes).map((g) => ({
      id: g.id, label: nameOf(g), value: g.rssBytes, display: bytes(g.rssBytes), note: `${plural(g.processes, "process", "processes")} · ${pct(g.cpu)} processor`,
    }));
    return {
      times,
      cpuSeries,
      memSeries,
      cpuSpark: { values: cpuVals, max: Math.max(10, cpuPeak * 1.1) },
      memSpark: { values: rssVals, max: Math.max(1, rssPeak * 1.15) },
      memRows,
    };
  }, [hist, snap, live.colors]);

  if (!snap || !derived) {
    if (live.taken) return <main class="sm page"><TakenNote live={live} openLibrary={openLibrary} /></main>;
    return <main class="sm page">{live.error ? <Banner tone="warn" role="alert">{live.error}</Banner> : <EmptyPanel size="compact" icon={null} announce title="Reading how much Mini uses…" />}</main>;
  }
  const { times, cpuSeries, memSeries, cpuSpark, memSpark, memRows } = derived;
  const marked = new Set(focus ? focusGroups(snap.groups, focus) : []);
  const note = focus ? focusNote(focus, marked.size) : null;
  const disk = snap.disk;
  const caches = disk.categories.find((c) => c.id === "caches");
  // While Mini's resource use is not allowed, what would ask for it (Measure again, Open folder, Clear cache) is not offered.
  const taken = live.taken !== null;

  const run = async (f: () => Promise<string>) => {
    setBusy(true); setMsg(null);
    try { setMsg(await f()); } catch (e) { if (!live.refused(e)) setMsg((e as Error).message || "That did not work. Try again."); }
    setBusy(false); setConfirm(false);
    if (!live.taken) void live.tick();
  };
  const copy = async () => {
    const text = buildReport({ snapshot: snap, appVersion, now: Date.now() });
    if (await actions.copy(text)) { setManual(null); setMsg("Diagnostics copied. They hold no addresses, file names or personal data."); }
    else setManual(text);
  };

  return (
    <main class="sm page">
      <header class="page-h" data-mini-region="page-head" data-mini-region-label="Diagnostics header">
        <div>
          {/* Inside Mini the shell already names this view; the heading is kept for standalone use only. */}
          {!inShell() && <h1>Diagnostics</h1>}
          <p class="muted">Mini only, never your other programs. Updated {clock(snap.t)}{live.hidden ? " (paused while hidden)" : taken ? " (stopped: not allowed)" : ""}. Up for {duration(snap.uptimeMs)}.</p>
        </div>
        <div class="row-gap">
          {pond && <Segmented label="View" value={view} onChange={setView} items={[{ value: "pond", label: "Pond" }, { value: "list", label: "List" }, { value: "numbers", label: "Numbers" }]} />}
          <button type="button" class="btn" onClick={() => void live.tick()} disabled={live.busy}>Refresh</button>
          <button type="button" class="btn primary" onClick={() => void copy()}>Copy diagnostics</button>
        </div>
      </header>

      {live.error && <Banner tone="warn" role="alert">{live.error}</Banner>}
      <TakenNote live={live} openLibrary={openLibrary} />
      {msg && <Banner tone="ok">{msg}</Banner>}
      {note && <Banner tone="info" role="note" title={note.title} onDismiss={() => setFocus(null)} dismissLabel="Close add-on note" attrs={{ "data-testid": "addon-focus" }}>{note.body}</Banner>}
      {manual !== null && (
        <section class="card" aria-label="Diagnostics text">
          <p class="muted">Your system did not allow copying from here. Select the text below and copy it.</p>
          <textarea class="report" readOnly rows={12} value={manual} aria-label="Diagnostics report" onFocus={(e) => (e.currentTarget as HTMLTextAreaElement).select()} />
        </section>
      )}

      {shown !== "numbers" ? (
        <PondSection snap={snap} hist={hist} view={shown} nameOf={nameOf} onNumbers={(id) => { setView("numbers"); setFocusGroup(id); }} />
      ) : <>
      <div class="tiles">
        <Tile label="Processor" value={pct(snap.totals.cpu)} caption={`of one core · ${plural(snap.host.cores, "core")} in this computer`} spark={cpuSpark} />
        <Tile label="Memory" value={bytes(snap.totals.rssBytes)} caption={`${plural(snap.totals.processes, "process", "processes")} · of ${bytes(snap.host.totalMemoryBytes)}`} spark={memSpark} />
        <Tile label="Disk" value={disk.scannedAt ? bytes(disk.totalBytes) : "Measuring"} caption="Mini's own folders" />
        <Tile label="Health" value={`${snap.health.eventLoopLagMs} ms`} caption={`event loop lag · ${plural(snap.health.websockets.events + snap.health.websockets.terminals + snap.health.websockets.helpers, "open connection")}`} />
      </div>

      <ChartCard title="Processor" sub="Percent of one core, by part of Mini" times={times} series={cpuSeries} format={(v) => pct(v)} floor={10} label="Processor use by part of Mini over the last minutes" />

      <ChartCard title="Memory" sub="Resident memory over time, by part of Mini" times={times} series={memSeries} format={bytes} floor={64 * 1024 * 1024} label="Memory use by part of Mini over the last minutes" />

      <section class="card" aria-label="Memory right now">
        <header class="card-h"><div><h2>Memory right now</h2><p class="muted">Shared pages are counted in each process, so parts can add up to more than the total.</p></div></header>
        <Bars rows={memRows} label="Memory by part of Mini" />
      </section>

      <section class="card" aria-label="Disk">
        <header class="card-h">
          <div><h2>Disk</h2><p class="muted">{disk.scannedAt ? `Counted ${ago(disk.scannedAt, snap.t)}${disk.partial ? ". Partly: there are very many files." : "."}` : "Adding up Mini's folders…"}{disk.scanning && disk.scannedAt ? " Counting again…" : ""}</p></div>
          {!taken && <button type="button" class="btn sm ghost" disabled={live.busy || disk.scanning} onClick={() => void live.refreshDisk()}>Measure again</button>}
        </header>
        {disk.scannedAt ? <Bars rows={diskRows(disk.categories, busy, disk.scanning, taken, { open: () => void run(async () => { await actions.openCacheFolder(); return "Opened the cache folder."; }), clear: () => setConfirm(true) })} label="Disk use by folder" /> : <EmptyPanel size="compact" icon={null} title="This takes a moment the first time." />}
        {confirm && caches && !taken && (
          <div class="confirm" role="alertdialog" aria-labelledby="clr-t" aria-describedby="clr-d">
            <b id="clr-t">Clear {bytes(caches.clearableBytes)} of caches?</b>
            <p id="clr-d" class="muted">These are copies Mini keeps to load pages faster. Mini builds them again as you browse. Your sign-ins, history, settings and files stay. A browser engine that is running keeps its cache.</p>
            <div class="row-gap">
              <button type="button" class="btn" onClick={() => setConfirm(false)} disabled={busy}>Keep caches</button>
              <button type="button" class="btn danger" disabled={busy} onClick={() => void run(async () => {
                const r = await actions.clearCaches();
                return r.folders > 0 ? `Cleared ${bytes(r.freedBytes)} of caches.` : r.skippedRunning.length ? "The engine is running, so its cache was kept. Quit the engine and try again." : "There were no caches to clear.";
              })}>Clear caches</button>
            </div>
          </div>
        )}
      </section>

      <section class="card" aria-label="Processes">
        <header class="card-h"><div><h2>Processes</h2><p class="muted">Programs that belong to Mini. What you run inside a terminal is summed, not named.</p></div></header>
        <div class="tbl-wrap">
          <table class="tbl">
            <thead><tr><th scope="col">Part of Mini</th><th scope="col">Process</th><th scope="col" class="r">Processor</th><th scope="col" class="r">Memory</th></tr></thead>
            <tbody>
              {snap.groups.flatMap((g) => [
                <tr class={marked.has(g.id) ? "grp addon-mark" : "grp"} key={g.id} data-group={g.id} data-addon-mark={marked.has(g.id) ? "" : undefined}><th scope="row" tabIndex={-1}>{nameOf(g)}{marked.has(g.id) && <span class="muted"> · add-on in {focus?.hostName}</span>}</th><td class="muted">{plural(g.processes, "process", "processes")}</td><td class="r num">{pct(g.cpu)}</td><td class="r num">{bytes(g.rssBytes)}</td></tr>,
                ...g.procs.map((p, i) => <tr key={`${g.id}/${p.pid}/${i}`}><td /><td>{p.name}<span class="muted"> · {p.role}</span></td><td class="r num">{pct(p.cpu)}</td><td class="r num">{bytes(p.rssBytes)}</td></tr>),
              ])}
            </tbody>
          </table>
        </div>
        {snap.notes.map((n) => <p class="muted note" key={n}>{n}</p>)}
      </section>

      <section class="card" aria-label="Health">
        <header class="card-h"><div><h2>Health</h2><p class="muted">Signs that Mini is keeping up.</p></div></header>
        <dl class="kv">
          <dt>Event loop lag</dt><dd class="num">{snap.health.eventLoopLagMs} ms now, {snap.health.eventLoopLagMaxMs} ms worst recently</dd>
          <dt>Open connections</dt><dd class="num">{snap.health.websockets.events} events · {snap.health.websockets.terminals} terminals · {snap.health.websockets.helpers} helpers</dd>
          <dt>Requests being served</dt><dd class="num">{snap.health.inflightRequests}</dd>
          <dt>Waiting for your decision</dt><dd class="num">{snap.health.pendingApprovals}</dd>
          <dt>Mini</dt><dd class="num">{snap.host.version} · {snap.host.os} {snap.host.arch}</dd>
        </dl>
      </section>
      </>}
    </main>
  );
}

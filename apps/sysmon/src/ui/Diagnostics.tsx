// The full Diagnostics page: tiles, live charts (processor and memory by part of Mini), disk by folder with the two actions for
// caches Mini can rebuild, a process table and health numbers folded under Technical details, and the page's own actions
// under More. It leads with the answer to "is Mini fine?", in words, then what takes memory and disk and what helps. At most one banner shows at a time. Everything here is about Mini only.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { tidyAppId } from "@mini/types/appNames";
import type { MetricsDisk, MetricsDiskCategory, MetricsGroup, MetricsSnapshot } from "../core/types";
import { appName, ago, bytes, clock, cpu as pct, duration, plural, readAt, share } from "../core/format";
import { groupName, recent, seriesFor, type Series } from "../core/model";
import { buildReport } from "../core/report";
import { focusGroups, focusNote, type AddOnFocus } from "../core/addOns";
import { Banner, Button, Chip, ChipGroup, EmptyPanel, Field, Kbd, LinkButton, RollingTally, SETTLE_SM, Segmented, Skeleton, arrive, markActed, personActed, settle, useDelayed, useHandover, useMakesRoom, useSettle } from "@mini/kit";
import { peakOf, type Peak } from "../core/peak";
import { BUSY_LAG_MS, loadStatus } from "../core/status";
import { filterGroups, isFilterSlash, sortGroups, type ProcSort } from "../core/processes";
import type { Live } from "../live";
import { type MiniPage, partAdvice } from "../core/advice";
import { folderAdvice } from "../core/folderAdvice";
import { niceBytes } from "../core/chart";
import { PartPage } from "../part/later";
import type { PartAsk } from "../part/model";
import { type OpenPart, PartLink } from "../part/PartLink";
import { partName } from "../timeline/parts";
import { SpacePage } from "../space/later";
import { Bars, type BarRow } from "./Bars";
import { BusyBanner, useBusyNote } from "./BusyBanner";
import { Legend, LineChart } from "./LineChart";
import { PageMore, type MoreRow } from "./PageMore";
import { PondSection, type PondView } from "./Pond";
import { Since } from "./Since";
import { Spark } from "./Spark";
import { Limits } from "../alerts/Limits";
import type { MomentAsk } from "../core/momentAsk";
import { Timeline } from "../timeline/Timeline";
import { TakenNote } from "./Taken";
import { useHeld, useSteady } from "./useHeld";
import { useLive } from "./useLive";

export interface Actions {
  /** Puts text on the clipboard; false when the browser refused, so the page shows the text to copy by hand. */
  copy(text: string): Promise<boolean>;
  openCacheFolder(): Promise<void>;
  /** `kinds`: only these kinds of cache, for a Mini that tells them apart (space/model.ts). */
  clearCaches(kinds?: string[]): Promise<{ freedBytes: number; folders: number; skippedRunning: string[] }>;
  /** Counts Mini's folders now and answers when that is done. */
  measureDisk?(): Promise<MetricsDisk>;
  /** Opens one of Mini's own pages (Settings, Library), where what the advice names is done. */
  openPage?(page: MiniPage): void;
  /** Hands Recipes the routine that tells the person when Mini takes too much (core/watch.ts). */
  watch?(snap: MetricsSnapshot): void;
}

type Said = { text: string; ok: boolean };

const nameOf = (g: MetricsGroup) => groupName(g, appName);
const inShell = () => {
  try { return typeof window !== "undefined" && window.parent !== window; } catch { return false; }
};
// Whether Technical details was left open. Storage can throw in a sandboxed frame; then it is remembered for this page only.
const TECH_KEY = "sysmon.technicalDetails";
const techWasOpen = () => {
  try { return localStorage.getItem(TECH_KEY) === "1"; } catch { return false; }
};
const keep = (key: string, value: string) => {
  try { localStorage.setItem(key, value); } catch { /* in-memory only */ }
};
const rememberTech = (open: boolean) => keep(TECH_KEY, open ? "1" : "0");
// How the person reads this page is remembered the same way: charts or tables, and the order of the processes.
const TABLES_KEY = "sysmon.chartsAsTables", SORT_KEY = "sysmon.processOrder";
const kept = (key: string) => {
  try { return localStorage.getItem(key); } catch { return null; }
};
const sortKept = (): ProcSort => { const by = kept(SORT_KEY); return by === "cpu" || by === "memory" || by === "name" ? by : null; };

/** What came of clearing the caches. A browser that runs keeps its own, and is named, or a person would look for one that is not theirs. */
export function clearedWords(r: { freedBytes: number; folders: number; skippedRunning: string[] }): string {
  const names = [...new Set(r.skippedRunning.map((id) => (id.includes(".") ? appName(id) : tidyAppId(id)).replace(/^(.*) engine$/, "$1")))];
  const last = names.pop();
  const still = last ? `${names.length ? `${names.join(", ")} and ${last} are` : `${last} is`} still running, so ${names.length ? "their caches were" : "its cache was"} kept.` : "";
  if (r.folders > 0) return `Cleared ${bytes(r.freedBytes)} of caches.${still ? ` ${still}` : ""}`;
  return still ? `${still} Close the pages open in ${names.length ? "them" : "it"} and try again.` : "There were no caches to clear.";
}

function Tile({ label, value, caption, spark, title }: { label: string; value: ComponentChildren; caption: ComponentChildren; spark?: { values: number[]; max: number }; title?: string }) {
  return (
    <div class="tile" title={title}>
      <dt class="tile-l">{label}</dt>
      <dd class="tile-v num">{value}</dd>
      <dd class="t-meta">{caption}</dd>
      {spark && <dd aria-hidden="true"><Spark values={spark.values} max={spark.max} width={150} height={30} /></dd>}
    </div>
  );
}

function SeriesTable({ times, series, format, label }: { label: string; times: number[]; series: Series[]; format: (v: number) => string }) {
  const rows = times.map((t, i) => ({ t, i })).slice(-20).reverse();
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a table wider than its pane scrolls sideways here, and must be reachable to scroll from the keyboard
    <section class="tbl-wrap" tabIndex={0} aria-label={label}>
      <table class="tbl" aria-label={label}>
        <thead><tr><th scope="col">Time</th>{series.map((s) => <th scope="col" key={s.id} class="r">{s.name}</th>)}</tr></thead>
        <tbody>{rows.map(({ t, i }) => <tr key={t}><td class="num">{clock(t)}</td>{series.map((s) => <td key={s.id} class="r num">{s.values[i] === null || s.values[i] === undefined ? "–" : format(s.values[i])}</td>)}</tr>)}</tbody>
      </table>
    </section>
  );
}

/**
 * The page before the first numbers arrive: the same cards in the same places, with grey bars where the numbers go, so nothing
 * moves when they come. A read that is over at once shows none of it.
 */
function Waiting() {
  const slow = useDelayed(true);
  // The numbers fade in where the grey bars stood, when those were on screen long enough to be seen.
  const page = useRef<HTMLElement>(null);
  useHandover(page);
  return (
    <main ref={page} class="sm page" aria-busy="true">
      <span class="sr-only" role="status">Reading how much Mini uses…</span>
      {slow && <div class="sm-wait" aria-hidden="true">
        <div class="page-h"><p class="muted">Mini only, never your other programs. Reading how much it uses…</p></div>
        <div class="tiles">
          {["Processor", "Memory", "Disk", "Health"].map((label) => <div key={label} class="tile"><div class="tile-l">{label}</div><div class="tile-v"><Skeleton width={72} height={18} /></div><div class="t-meta"><Skeleton width="80%" height={9} /></div></div>)}
        </div>
        {[["Memory right now", "By part of Mini"], ["Disk", "Mini's own folders"]].map(([title, sub]) => (
          <div key={title} class="card">
            <div class="card-h"><div><h2>{title}</h2><p class="muted">{sub}</p></div></div>
            <div class="chart-wait"><Skeleton height={210} radius={8} /></div>
          </div>
        ))}
      </div>}
    </main>
  );
}

/** What went wrong with a look, with a way to look again at once: the page itself waits up to half a minute, and not at all while paused. */
function ReadError({ live, onGone }: { live: Live; onGone: () => void }) {
  const [trying, setTrying] = useState(false);
  const again = async () => {
    setTrying(true);
    await live.tick();
    setTrying(false);
    // Once the page is drawn without the banner, and only when the keyboard was left on nothing.
    setTimeout(() => { if (!live.error && (!document.activeElement || document.activeElement === document.body)) onGone(); }, 0);
  };
  return <Banner tone="warn" role="alert" action={live.canRetry ? <Button size="sm" onClick={() => { if (!trying) void again(); }}>{trying ? "Trying…" : "Try again"}</Button> : undefined}>{live.error}</Banner>;
}

/** The answer to "is Mini fine?". It changes by itself, so nothing moves: the dot's colour eases over and the new words fade in where the old ones stood. */
function Answer({ busy, why }: { busy: boolean; why: string }) {
  const words = useRef<HTMLSpanElement>(null), last = useRef(busy);
  useLayoutEffect(() => {
    if (last.current === busy) return;
    last.current = busy;
    if (words.current) arrive(words.current);
  }, [busy]);
  return (
    <p class="sm-answer" data-busy={busy ? "" : undefined}><span class="sm-dot" aria-hidden="true" /><span ref={words} class="sm-answer-t"><b>{busy ? "Mini is busy right now." : "Mini is running smoothly."}</b> <span>{busy ? `${why} It often passes by itself.` : ""}</span></span></p>
  );
}

/** `table`: More › Show charts as tables, one switch for both charts. */
function ChartCard({ title, sub, peak, times, series, format, floor, axisEnd, label, table }: { title: string; peak: Peak | null; sub: string; times: number[]; series: Series[]; format: (v: number) => string; floor: number; axisEnd?: (highest: number, floor: number) => number; label: string; table: boolean }) {
  // The chart and the table take each other's place, and what is under the card follows its new height.
  const card = useRef<HTMLElement>(null);
  useMakesRoom(card, table ? "table" : "chart", ":scope > :not(header)");
  return (
    <section ref={card} class="card" aria-label={title}>
      <header class="card-h">
        <div><h2>{title}</h2><p class="muted">{sub}</p></div>
        {peak && <p class="muted num chart-peak" title="The highest in this chart"><span class="whole">Highest {format(peak.value)}</span> <span class="whole">at {clock(peak.t)}</span></p>}
      </header>
      {times.length < 2 ? <div class="chart-wait"><EmptyPanel size="compact" icon={null} title="Collecting samples." body="The chart fills in as Mini is measured." /></div>
        : table ? <SeriesTable times={times} series={series} format={format} label={label} />
        : <><LineChart times={times} series={series} format={format} floor={floor} axisEnd={axisEnd} label={label} /><Legend series={series} format={format} /></>}
    </section>
  );
}

/** Only Clear cache… sits on the caches row, and only when there is something to clear; Open cache folder is under More. */
function diskRows(cats: MetricsDiskCategory[], busy: boolean, scanning: boolean, taken: boolean, clear: () => void): BarRow[] {
  return cats.filter((c) => c.bytes > 0 || c.clearable).sort((x, y) => y.bytes - x.bytes).map((c) => ({
    id: c.id, label: c.label, value: c.bytes, about: folderAdvice(c.id), display: bytes(c.bytes), tone: c.id === "caches" ? undefined : "faint",
    note: c.clearable ? (c.clearableBytes > 0 ? `${bytes(c.clearableBytes)} Mini can clear` : "Nothing Mini can clear right now") : plural(c.files, "file"),
    actions: c.clearable && !taken && c.clearableBytes > 0
      ? <button type="button" class="btn sm" disabled={busy || scanning} onClick={clear}>Clear cache…</button>
      : undefined,
  }));
}

/** `pond`: System Monitor as a pond (Labs, `labsPond`) is on, so the page opens on the pond with List and Numbers beside it. */
/**
 * `addOns`: opened from the shell's Add-on performance warning (core/addOns.ts): the page shows Numbers with those add-ons'
 * parts of Mini marked, and a note that can be closed. A new hand-off (a new object) shows again.
 * `momentAsk`: opened from a notice about a limit (core/momentAsk.ts): Numbers, where "Over time" goes to that moment.
 * `partAsk`: a link to one part of Mini (part/model.ts): its page, with Diagnostics behind it.
 * `cachesAsk`: opened from the System use widget's "Free up" (core/showCaches.ts): the Disk card, with its question asked.
 */
export function Diagnostics({ live, actions, appVersion, pond = false, addOns = null, cachesAsk = null, momentAsk = null, partAsk = null, openLibrary }: { live: Live; actions: Actions; appVersion: string; pond?: boolean; addOns?: AddOnFocus | null; cachesAsk?: object | null; momentAsk?: MomentAsk | null; partAsk?: PartAsk | null; openLibrary?: () => void }) {
  useLive(live);
  const [view, setView] = useState<PondView>("pond");
  const [focus, setFocus] = useState<AddOnFocus | null>(addOns);
  useEffect(() => { if (addOns) { setFocus(addOns); setView("numbers"); } }, [addOns]);
  const shown: PondView = pond ? view : "numbers";
  // Technical details (Processes and Health) is closed at rest and remembers being opened.
  const [techOpen, setTechOpen] = useState(techWasOpen);
  // The latest state, for the toggle event: it can arrive while the page is still putting a self-opening on screen.
  const techNow = useRef(techOpen);
  techNow.current = techOpen;
  // "Show all numbers" from a creature: Numbers, with that part's row in the Processes table focused. The row is inside
  // Technical details, so that opens first and the row is focused once it is open.
  const [focusGroup, setFocusGroup] = useState<string | null>(null);
  useEffect(() => {
    if (shown !== "numbers" || !focusGroup) return;
    if (!techOpen) { setTechOpen(true); return; }
    const row = [...document.querySelectorAll<HTMLElement>("tr[data-group]")].find((r) => r.dataset.group === focusGroup);
    const head = row?.querySelector<HTMLElement>("th");
    head?.focus();
    head?.scrollIntoView?.({ block: "center" });
    setFocusGroup(null);
  }, [shown, focusGroup, techOpen]);
  const snap = live.snap;
  // The pond's own sentence says this there (Labs); on Numbers a note does.
  const busyNote = useBusyNote(snap, live.hist, shown === "numbers" && !live.taken);
  // An add-on hand-off brings the first marked row into view once, when the numbers are there.
  const scrolledFor = useRef<AddOnFocus | null>(null);
  useEffect(() => {
    if (!focus || !snap || shown !== "numbers" || scrolledFor.current === focus) return;
    const first = focusGroups(snap.groups, focus)[0];
    scrolledFor.current = focus;
    if (first) setFocusGroup(first);
  }, [focus, snap, shown]);
  const [confirm, setConfirm] = useState(false);
  // The question takes focus (on the answer that changes nothing) and Escape answers it so. Then focus goes back to Clear
  // cache…, or, once caches were cleared and there may be nothing left to clear, to the Disk card that says what happened.
  const diskCard = useRef<HTMLElement>(null);
  const headActs = useRef<HTMLDivElement>(null);
  const reportText = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => { if (confirm) diskCard.current?.querySelector<HTMLElement>(".confirm button")?.focus(); }, [confirm]);
  // The widget's "Free up", once for each press: the Disk card comes into view and, when there still is something to clear, asks.
  const askedFor = useRef<object | null>(null);
  useEffect(() => {
    if (!cachesAsk || askedFor.current === cachesAsk || !snap?.disk.scannedAt || live.taken) return;
    if (shown !== "numbers") { setView("numbers"); return; }
    askedFor.current = cachesAsk;
    if ((snap.disk.categories.find((c) => c.id === "caches" && c.clearable)?.clearableBytes ?? 0) > 0) setConfirm(true);
    diskCard.current?.scrollIntoView?.({ block: "center" });
  }, [cachesAsk, snap, shown]);
  const keepCaches = () => { setConfirm(false); diskCard.current?.querySelector<HTMLElement>(".bar-actions button:not(.bar-ask)")?.focus(); };
  // The disk space map (space/) takes the page's place while it is open; a hand-off for this page brings this page back.
  const [space, setSpace] = useState(false);
  useEffect(() => { if (cachesAsk || addOns || momentAsk) setSpace(false); if (momentAsk) setView("numbers"); }, [cachesAsk, addOns, momentAsk]);
  // The page of one part (part/) stands in front of this page, or of the space map, which stays as it is behind it: Back finds
  // the same scroll, the same moment and the same open details, and the keyboard goes back to the name that was pressed.
  const [part, setPart] = useState<PartAsk | null>(partAsk), partNow = useRef(part), cameFrom = useRef<{ el: HTMLElement | null; y: number }>({ el: null, y: 0 });
  partNow.current = part;
  const openPart: OpenPart = (name, from = null) => { cameFrom.current = { el: from, y: window.scrollY }; setPart({ name }); };
  const closePart = () => {
    const name = part?.name, { el, y } = cameFrom.current;
    setPart(null);
    setTimeout(() => {
      try { window.scrollTo(0, y); } catch { /* no window to scroll (tests) */ }
      const to = el?.isConnected ? el : [...document.querySelectorAll<HTMLElement>("[data-part]")].find((x) => x.dataset.part === name);
      if (to) to.focus({ preventScroll: el === to }); else toMore();
    }, 0);
  };
  useEffect(() => { if (partAsk) { cameFrom.current = { el: null, y: 0 }; setPart(partAsk); } }, [partAsk]);
  useEffect(() => { if (cachesAsk || addOns || momentAsk) setPart(null); }, [cachesAsk, addOns, momentAsk]);
  const [busy, setBusy] = useState(false);
  // Results are quiet lines, not banners: `said` under the header for Copy, `diskSaid` in the Disk card for the cache actions.
  const [said, setSaid] = useState<Said | null>(null);
  const [diskSaid, setDiskSaid] = useState<Said | null>(null);
  // The question opens under the bars; what came of it takes its place, and what is under them makes room and comes back.
  useMakesRoom(diskCard, confirm ? "ask" : diskSaid ? "said" : "", ":scope > :is(.confirm, .sm-said, [role=status]:not(.sr-only))");
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => setSaid(null), 8000);
    return () => clearTimeout(t);
  }, [said]);
  const [manual, setManual] = useState<string | null>(null);
  // Copying was refused: the text to copy by hand is focused, which selects it.
  useLayoutEffect(() => { if (manual !== null) reportText.current?.focus(); }, [manual]);
  // The Processes filter. "/" anywhere on Numbers opens Technical details and jumps to it.
  const [procQ, setProcQ] = useState("");
  // The Processes order: none (as Mini reports it) until a chip is pressed; pressing it again goes back.
  const [procSort, setProcSort] = useState<ProcSort>(sortKept);
  // Another order settles as a whole. New readings move rows by themselves, so rows are never followed one by one here.
  const procRows = useRef<HTMLTableSectionElement>(null);
  useSettle(procRows, procSort, SETTLE_SM);
  const filterBox = useRef<HTMLDivElement>(null);
  const [wantFilter, setWantFilter] = useState(false);
  useEffect(() => {
    if (shown !== "numbers") return;
    const k = (e: KeyboardEvent) => {
      if (!isFilterSlash(e) || partNow.current) return;
      e.preventDefault();
      if (!techNow.current) setTechOpen(true);
      setWantFilter(true);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [shown]);
  useEffect(() => {
    if (!wantFilter || !techOpen) return;
    const inp = filterBox.current?.querySelector("input");
    inp?.focus(); inp?.select();
    setWantFilter(false);
  });
  const [tables, setTables] = useState(() => kept(TABLES_KEY) === "1");
  // What stands between the head and the numbers: a note, what Copy said, the text to copy by hand. One that is closed, or that
  // a press brought, makes room; one that comes by itself does not move the page.
  const page = useRef<HTMLElement>(null);
  const over = [live.taken ? "taken" : live.error ? "error" : focus ? "add-on" : busyNote.note ? "busy" : "", manual !== null ? "text" : ""].filter(Boolean).join();
  useMakesRoom(page, over, ":scope > :is(.mini-banner, .sm-manual)");
  const was = useRef(shown);
  useLayoutEffect(() => {
    // Picture and List settle in each other's place by themselves (Pond.tsx).
    const from = was.current;
    was.current = shown;
    if (from !== shown && (from === "numbers" || shown === "numbers") && page.current && personActed()) for (const el of [...page.current.children].slice(2)) if (el instanceof HTMLElement) settle(el, SETTLE_SM);
  }, [shown]);
  const hist = live.hist;
  const derived = useMemo(() => {
    if (!snap) return null;
    const drawn = recent(hist);
    const times = drawn.map((p) => p.t);
    const cpuSeries = seriesFor(drawn, snap, live.colors, 0, nameOf);
    const memSeries = seriesFor(drawn, snap, live.colors, 1, nameOf);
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
      id: g.id, label: nameOf(g), part: partName(g.id), about: partAdvice(g.kind, g.appId ? { id: g.appId, name: appName(g.appId) } : null), value: g.rssBytes, display: bytes(g.rssBytes), note: `${pct(g.cpu)} processor`,
      way: { text: plural(g.processes, "process", "processes"), label: `Show ${plural(g.processes, "process", "processes")} of ${nameOf(g)}`, go: () => { setProcQ(""); setFocusGroup(g.id); } },
    }));
    return {
      times,
      cpuSeries,
      memSeries,
      cpuSpark: { values: cpuVals, max: Math.max(10, cpuPeak * 1.1) },
      memSpark: { values: rssVals, max: Math.max(1, rssPeak * 1.15) },
      memRows,
      cpuTop: peakOf(drawn.map((p) => ({ t: p.t, value: p.cpu }))),
      memTop: peakOf(drawn.map((p) => ({ t: p.t, value: p.rss }))),
    };
  }, [hist, snap, live.colors]);

  // By processor or memory the rows trade places with every reading, but not under a person's hand.
  const procHeld = useHeld();
  const sorted = sortGroups(filterGroups(snap?.groups ?? [], procQ, nameOf), procSort, nameOf), by = `${procSort ?? ""} ${procQ}`;
  const procs = useSteady(sorted.flatMap((g) => g.procs.map((p, i) => ({ g: g.id, id: `${g.id}/${p.pid ?? i}`, p }))), (x) => x.id, procHeld, by);
  const procGroups = useSteady(sorted, (g) => g.id, procHeld, by).map((g) => ({ ...g, procs: procs.filter((x) => x.g === g.id).map((x) => x.p) }));

  /** A control that goes with its own press hands the keyboard to More, which is always there. */
  const toMore = () => headActs.current?.querySelector<HTMLElement>("button[aria-haspopup]")?.focus();
  if (!snap || !derived) {
    if (live.taken) return <main class="sm page"><TakenNote live={live} openLibrary={openLibrary} /></main>;
    return live.error ? <main class="sm page"><ReadError live={live} onGone={toMore} /></main> : <Waiting />;
  }
  /** `behind`: the page the part was opened from. */
  const withPart = (behind: ComponentChildren) => <>
    {part && <PartPage ask={part} live={live} back={space ? "Space map" : "Diagnostics"} onBack={closePart} openPage={actions.openPage} openLibrary={openLibrary} />}
    <div class="sm-behind" style={{ display: part ? "none" : "contents" }}>{behind}</div>
  </>;
  if (space) return withPart(<SpacePage live={live} actions={actions} openLibrary={openLibrary} openPart={openPart} onBack={() => { setSpace(false); setTimeout(() => diskCard.current?.querySelector<HTMLElement>("[data-space-open]")?.focus(), 0); }} />);
  const { times, cpuSeries, memSeries, cpuSpark, memSpark, memRows, cpuTop, memTop } = derived;
  const marked = new Set(focus ? focusGroups(snap.groups, focus) : []);
  const note = focus ? focusNote(focus, marked.size) : null;
  const disk = snap.disk;
  const caches = disk.categories.find((c) => c.id === "caches");
  // While Mini's resource use is not allowed, what would ask for it (Measure disk again, Open cache folder, Clear cache) is not offered.
  const taken = live.taken !== null;
  const connections = snap.health.websockets.events + snap.health.websockets.terminals + snap.health.websockets.helpers;

  const run = async (f: () => Promise<string>) => {
    setBusy(true); setDiskSaid(null);
    try { setDiskSaid({ text: await f(), ok: true }); } catch (e) { if (!live.refused(e)) setDiskSaid({ text: (e as Error).message || "That did not work. Try again.", ok: false }); }
    const at = document.activeElement;
    if (confirm && document.hasFocus() && (!at || at === document.body || diskCard.current?.contains(at))) diskCard.current?.focus();
    setBusy(false); setConfirm(false);
    // However long it took, what the page shows now is the answer to that press: the question closes up and the sizes roll to what is left.
    markActed();
    if (!live.taken) void live.tick();
  };
  const copy = async () => {
    const text = buildReport({ snapshot: snap, appVersion, now: Date.now() });
    setSaid(null);
    if (await actions.copy(text)) { setManual(null); setSaid({ text: "Diagnostics copied. They hold no addresses, file names or personal data.", ok: true }); }
    else setManual(text);
  };
  const openFolder = () => void run(async () => { await actions.openCacheFolder(); return "Opened the cache folder."; });
  // More: Refresh everywhere; the charts switch on Numbers; what asks the host about the disk only while it is allowed.
  const moreRows: MoreRow[] = [{ label: "Refresh", icon: "refresh", disabled: live.busy, onSelect: () => void live.tick() }];
  if (!taken && shown === "numbers") moreRows.push({ label: "Pause updates", icon: "pause", check: live.paused, onSelect: () => live.setPaused(!live.paused) });
  if (shown === "numbers") {
    moreRows.push({ label: "Show charts as tables", icon: "chart", check: tables, onSelect: () => { setTables(!tables); keep(TABLES_KEY, tables ? "0" : "1"); } });
    if (!taken) {
      moreRows.push({ label: "Measure disk again", icon: "layers", disabled: live.busy || disk.scanning, onSelect: () => void live.refreshDisk() });
      if (caches) moreRows.push({ label: "Open cache folder", icon: "folder", disabled: busy, onSelect: openFolder });
    }
  }
  // For somebody who asks for help: nobody comes to this page for it, so it is not the button they see first.
  moreRows.push({ label: "Copy diagnostics", icon: "copy", onSelect: () => void copy() });
  const answer = loadStatus(snap);

  return withPart(
    <main ref={page} class="sm page">
      <header class="page-h" data-mini-region="page-head" data-mini-region-label="Diagnostics header">
        <div>
          {/* Inside Mini the shell already names this view, so there the heading is only for screen readers to jump to. */}
          <h1 class={inShell() ? "sr-only" : undefined}>Diagnostics</h1>
          {/* The answer first. Beside a note that says a part is busy it would be a second one: the note speaks then. While Mini does not answer, nobody knows. */}
          {!taken && !live.error && (!busyNote.note || busyNote.note.over) && <Answer busy={answer.busy} why={answer.why} />}
          <p class="muted" title={`Up for ${duration(snap.uptimeMs)}`}>Mini only, never your other programs. Updated {readAt(snap.t, Date.now())}{live.hidden ? " (paused while hidden)" : taken ? " (stopped: not allowed)" : live.paused ? " (paused)" : ""}.{live.paused && !taken && <>{" "}<LinkButton onClick={() => { live.setPaused(false); toMore(); }}>Resume</LinkButton></>}</p>
        </div>
        <div ref={headActs} class="row-gap" data-two={pond ? "" : undefined}>
          {pond && <Segmented label="View" value={view} onChange={setView} items={[{ value: "pond", label: "Picture" }, { value: "list", label: "List" }, { value: "numbers", label: "Numbers" }]} />}
          <PageMore rows={moreRows} />
        </div>
      </header>
      {/* Always there (out of the layout while empty), so a result that appears is heard. */}
      <div role="status" class={said ? undefined : "sr-only"}>{said && <p class="muted sm-said">{said.text}</p>}</div>

      {/* One banner at a time: access taken back (it holds the way to the Library), else an error, else the add-on note,
          else what one busy part of Mini is and what helps.
          A held-back add-on note loses nothing: its rows still say "add-on in …" in Processes. */}
      {live.taken ? <TakenNote live={live} openLibrary={openLibrary} />
        : live.error ? <ReadError live={live} onGone={toMore} />
        : note && <Banner tone="info" role="note" title={note.title} onDismiss={() => { setFocus(null); toMore(); }} dismissLabel="Close add-on note" attrs={{ "data-testid": "addon-focus" }}>{note.body}</Banner>}
      {!live.taken && !live.error && !note && busyNote.note && <BusyBanner note={busyNote.note} appId={snap.groups.find((g) => g.id === busyNote.note?.id)?.appId ?? null} openPage={actions.openPage} onClose={() => { busyNote.close(); toMore(); }} />}
      {manual !== null && (
        <section class="card sm-manual" aria-label="Diagnostics text">
          <div class="card-h">
            <p class="muted">Your system did not allow copying from here. Select the text below and copy it.</p>
            <button type="button" class="btn sm ghost" onClick={() => { setManual(null); toMore(); }}>Done</button>
          </div>
          <textarea ref={reportText} class="report" readOnly rows={12} value={manual} aria-label="Diagnostics report" onFocus={(e) => (e.currentTarget as HTMLTextAreaElement).select()} />
        </section>
      )}

      {shown !== "numbers" ? (
        <PondSection snap={snap} hist={hist} view={shown} nameOf={nameOf} onNumbers={(id) => { setView("numbers"); setFocusGroup(id); }} />
      ) : <>
      <dl class="tiles">
        <Tile label="Processor" value={pct(snap.totals.cpu)} caption={<><span class="whole">of one core,</span> <span class="whole">{share(snap.totals.cpu, snap.host.cores * 100)} of this computer</span></>} title={`This computer has ${plural(snap.host.cores, "core")}`} spark={cpuSpark} />
        <Tile label="Memory" value={bytes(snap.totals.rssBytes)} caption={<><span class="whole">{share(snap.totals.rssBytes, snap.host.totalMemoryBytes)} of {bytes(snap.host.totalMemoryBytes)},</span> <span class="whole">{plural(snap.totals.processes, "process", "processes")}</span></>} spark={memSpark} />
        <Tile label="Disk" value={disk.scannedAt ? <RollingTally value={bytes(disk.totalBytes)} /> : <span class="tile-wait">Measuring</span>} caption="Mini's own folders" />
        <Tile label="Health" value={snap.health.eventLoopLagMs >= BUSY_LAG_MS ? "Slow" : "Good"} caption={snap.health.eventLoopLagMs >= BUSY_LAG_MS ? `takes ${Math.round(snap.health.eventLoopLagMs)} ms to answer` : "answers right away"} title={`Event loop lag: ${snap.health.eventLoopLagMs} ms`} />
      </dl>

      <section class="card" aria-label="Memory right now">
        <header class="card-h"><div><h2>Memory right now</h2><p class="muted">Parts can add up to more than the total, because some memory is shared.</p></div></header>
        {!taken && <Since snap={snap} hist={hist} nameOf={nameOf} />}
        <Bars rows={memRows} label="Memory by part of Mini" openPage={actions.openPage} openPart={openPart} />
      </section>

      <section ref={diskCard} tabIndex={-1} class="card" aria-label="Disk">
        <header class="card-h">
          <div><h2>Disk</h2><p class="muted">{disk.scannedAt ? `Counted ${ago(disk.scannedAt, snap.t)}${disk.partial ? ". Partly: there are very many files." : "."}` : "Adding up Mini's folders…"}{disk.scanning && disk.scannedAt ? " Counting again…" : ""}</p></div>
          <button type="button" class="btn sm" data-space-open="" onClick={() => setSpace(true)}>Open space map</button>
        </header>
        {disk.scannedAt ? <Bars rows={diskRows(disk.categories, busy, disk.scanning, taken, () => setConfirm(true))} label="Disk use by folder" rolls openPage={actions.openPage} /> : <EmptyPanel size="compact" icon={null} title="This takes a moment the first time." />}
        {confirm && caches && !taken && (
          <div class="confirm" role="alertdialog" aria-labelledby="clr-t" aria-describedby="clr-d" onKeyDown={(e) => { if (e.key === "Escape" && !busy) { e.preventDefault(); e.stopPropagation(); keepCaches(); } }}>
            <b id="clr-t">Clear {bytes(caches.clearableBytes)} of caches?</b>
            <p id="clr-d" class="muted">These are copies Mini keeps to load pages faster. Mini builds them again as you browse. Your sign-ins, history, settings and files stay. A browser that is still running keeps its cache.</p>
            <div class="row-gap">
              <button type="button" class="btn" onClick={keepCaches} disabled={busy}>Keep caches</button>
              <button type="button" class="btn danger" disabled={busy} onClick={() => void run(async () => {
                return clearedWords(await actions.clearCaches());
              })}>{busy ? "Clearing…" : "Clear caches"}</button>
            </div>
          </div>
        )}
        <div role="status" class={diskSaid?.ok ? undefined : "sr-only"}>{diskSaid?.ok && <p class="sm-said">{diskSaid.text}</p>}</div>
        {diskSaid && !diskSaid.ok && <p class="sm-said" role="alert" data-fail="">{diskSaid.text}</p>}
      </section>

      <ChartCard title="Processor" sub="Percent of one processor core, by part of Mini" peak={cpuTop} times={times} series={cpuSeries} format={(v) => pct(v)} floor={10} label="Processor use by part of Mini over the last minutes" table={tables} />

      <ChartCard title="Memory" sub="Over the last minutes, by part of Mini" peak={memTop} times={times} series={memSeries} format={bytes} floor={64 * 1024 * 1024} axisEnd={niceBytes} label="Memory use by part of Mini over the last minutes" table={tables} />

      <Timeline live={live} table={tables} openLibrary={openLibrary} openPart={openPart} />

      {/* The one place that offers to tell the person. The weekly look by Recipes is under its More. */}
      <Limits live={live} openPart={openPart} openPage={actions.openPage} openLibrary={openLibrary} weekly={actions.watch && !taken && disk.scannedAt ? () => actions.watch?.(snap) : undefined} />

      {/* Closed at rest; opens itself for an add-on hand-off and for Show all numbers. */}
      <details class="sm-disc" open={techOpen} onToggle={(e) => {
        const open = (e.currentTarget as HTMLDetailsElement).open;
        // Only a person's toggle is remembered: opening it for a hand-off has already set the state, so nothing differs.
        if (open !== techNow.current) { setTechOpen(open); rememberTech(open); }
      }}>
      <summary>Technical details</summary>
      <section class="card" aria-label="Processes">
        <header class="card-h">
          <div><h2>Processes <span class="muted num" title={procQ.trim() ? "Matching processes of all Mini runs right now" : "Processes Mini runs right now"}>{procQ.trim() ? `${procGroups.reduce((n, g) => n + g.processes, 0)} of ${snap.totals.processes}` : snap.totals.processes}</span></h2><p class="muted">What you run inside a terminal is summed, not named.</p></div>
          <div ref={filterBox} role="search" class="sm-filter" title="Filter processes (/)" onKeyDown={(e) => { if (e.key === "Escape" && procQ) { e.preventDefault(); setProcQ(""); } }}>
            <Field value={procQ} onInput={setProcQ} placeholder="Filter processes" ariaLabel="Filter processes" icon="search"
              trailing={procQ ? undefined : <span aria-hidden="true"><Kbd>/</Kbd></span>} />
          </div>
        </header>
        <ChipGroup label="Sort by">
          {([["cpu", "Processor"], ["memory", "Memory"], ["name", "Name"]] as const).map(([by, label]) => (
            <Chip key={by} pressed={procSort === by} onClick={() => { const next = procSort === by ? null : by; setProcSort(next); keep(SORT_KEY, next ?? ""); }}>{label}</Chip>
          ))}
        </ChipGroup>
        {procGroups.length === 0 ? (
          <EmptyPanel size="compact" icon={null} announce title={`Nothing matches "${procQ.trim()}".`} body="Try part of a name, like a browser or terminal." secondary={{ label: "Show all processes", onClick: () => { setProcQ(""); filterBox.current?.querySelector("input")?.focus(); } }} />
        ) :
        // biome-ignore lint/a11y/noNoninteractiveTabindex: as for the charts' tables
        <section class="tbl-wrap" tabIndex={0} aria-label="All processes">
          <table class="tbl" aria-label="Processes">
            <thead><tr><th scope="col" aria-sort={procSort === "name" ? "ascending" : undefined}>Part of Mini</th><th scope="col">Process</th><th scope="col" class="r" aria-sort={procSort === "cpu" ? "descending" : undefined}>Processor</th><th scope="col" class="r" aria-sort={procSort === "memory" ? "descending" : undefined}>Memory</th></tr></thead>
            <tbody ref={procRows} {...procHeld.on}>
              {procGroups.flatMap((g) => [
                <tr class={marked.has(g.id) ? "grp addon-mark" : "grp"} key={g.id} data-group={g.id} data-addon-mark={marked.has(g.id) ? "" : undefined}><th scope="row" tabIndex={-1}><PartLink part={partName(g.id)} open={openPart}>{nameOf(g)}</PartLink>{marked.has(g.id) && <span class="muted"> · add-on in {focus?.hostName}</span>}</th><td class="muted">{plural(g.processes, "process", "processes")}</td><td class="r num">{pct(g.cpu)}</td><td class="r num">{bytes(g.rssBytes)}</td></tr>,
                ...g.procs.map((p, i) => <tr key={`${g.id}/${p.pid}/${i}`}><td /><td>{p.name}<span class="muted"> · {p.role}</span></td><td class="r num">{pct(p.cpu)}</td><td class="r num">{bytes(p.rssBytes)}</td></tr>),
              ])}
            </tbody>
          </table>
        </section>}
        {procQ.trim() && procGroups.length > 0 && <p class="muted note" role="status">Showing {plural(procGroups.length, "part")} of Mini that match. Press <Kbd>esc</Kbd> in the filter to clear it.</p>}
        {snap.notes.map((n) => <p class="muted note" key={n}>{n}</p>)}
      </section>

      <section class="card" aria-label="Health">
        <header class="card-h"><div><h2>Health</h2><p class="muted">Signs that Mini is keeping up.</p></div></header>
        <dl class="kv">
          <dt title="Event loop lag">Response delay</dt><dd class="num"><span class="whole">{snap.health.eventLoopLagMs} ms now,</span> <span class="whole">{snap.health.eventLoopLagMaxMs} ms worst recently</span></dd>
          <dt>Open connections</dt><dd class="num" title={`${snap.health.websockets.events} events · ${snap.health.websockets.terminals} terminals · ${snap.health.websockets.helpers} helpers`}>{connections}</dd>
          <dt>Requests in progress</dt><dd class="num">{snap.health.inflightRequests}</dd>
          <dt>Waiting for your decision</dt><dd class="num">{snap.health.pendingApprovals}</dd>
          <dt>Mini version</dt><dd class="num">{snap.host.version} · {snap.host.os} {snap.host.arch}</dd>
          <dt>Up for</dt><dd class="num">{duration(snap.uptimeMs)}</dd>
        </dl>
      </section>
      </details>
      </>}
    </main>
  );
}

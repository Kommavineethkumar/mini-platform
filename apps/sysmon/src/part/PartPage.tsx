// The page of one part of Mini: what it uses now and over time, what is usual for it, its processes in plain words, its past alerts
// and what a person can do. It takes Diagnostics' place while it is open, and Back returns to where it was opened. Everything here
// is about Mini only, and nothing here asks the host for more than Diagnostics does.
import { Banner, Button, Chip, EmptyPanel, IconButton, Segmented } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { alertsOf } from "../alerts/feed";
import { Past } from "../alerts/LimitsCard";
import type { Episode } from "../alerts/model";
import { type Advice, type MiniPage, partAdvice } from "../core/advice";
import { folderAdvice } from "../core/folderAdvice";
import { bytes, cpu as pct, plural, share } from "../core/format";
import type { Live } from "../live";
import { Chart } from "../timeline/Chart";
import { type Feed, feedOf } from "../timeline/feed";
import { besideUsual, gapWords, nearest, type Range, rangesFor, say, slotsIn, SPAN, span, unusualIn, upper, usualOf, when, windowOf } from "../timeline/read";
import { emptyRecord, HOUR, midOf, type Slot } from "../timeline/record";
import { TakenNote } from "../ui/Taken";
import { useLive } from "../ui/useLive";
import { appOf, folderOf, isKnown, kindFor, type Line, lastWords, lineOf, type PartAsk, pastOf, processWords, type Running, runningOf, usualPartWords } from "./model";
import "../timeline/timeline.css";
import "../alerts/alerts.css";
import "./part.css";

type M = "mem" | "cpu";
const METRICS: { value: M; label: string }[] = [{ value: "mem", label: "Memory" }, { value: "cpu", label: "Processor" }];
const RANGES: Record<Range, string> = { hour: "Hour", day: "Day", week: "Week" };
/** Rows in sight before "more". */
const PROCS = 6, ALERTS = 3;

export function PartPage({ ask, live, back, onBack, openPage, openLibrary }: { ask: PartAsk; live: Live; /** Where Back goes, by name. */ back: string; onBack: () => void; openPage?: (page: MiniPage) => void; openLibrary?: () => void }) {
  useLive(live);
  const feed = feedOf(live), alerts = alertsOf(feed), [, bump] = useState(0), name = ask.name;
  useEffect(() => { const again = () => bump((n) => n + 1), a = feed?.subscribe(again), b = alerts?.subscribe(again); return () => { a?.(); b?.(); }; }, [feed, alerts]);
  const title = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { title.current?.focus({ preventScroll: true }); try { window.scrollTo(0, 0); } catch { /* no window to scroll (tests) */ } }, [name]);
  const record = feed?.record ?? null, now = useMemo(() => feed?.now() ?? Date.now(), [record]);
  const line = useMemo(() => lineOf(record ?? emptyRecord(), name), [record, name]);
  const run = live.snap ? runningOf(live.snap, name) : null, past = pastOf(alerts?.state?.episodes ?? [], name);
  const [goTo, setGoTo] = useState<{ at: number; what: M } | null>(null);
  useEffect(() => { setGoTo(ask.at === undefined ? null : { at: ask.at, what: ask.what ?? "mem" }); }, [ask]);
  const reading = !!feed && !record && !feed.failed, known = isKnown(line, run, past);
  const shell = (head: preact.ComponentChildren, body?: preact.ComponentChildren) => (
    <main class="sm page pt" aria-busy={reading || undefined} data-mini-region="part">
      <header class="page-h pt-h"><div><Button size="sm" kind="ghost" icon="left" class="pt-back" onClick={onBack}>{back}</Button>{head}</div></header>
      {body}
    </main>
  );
  if (!known) return reading
    ? shell(<h1 ref={title} tabIndex={-1}>{name}</h1>)
    // Its name came from a link and nothing here knows it, so it is not repeated as if it were a part of Mini.
    : shell(<h1 ref={title} tabIndex={-1}>Not found</h1>, <section class="card"><EmptyPanel icon="search" title="Mini knows no part by that name." body="It may have run more than seven days ago, or the link is not right." action={{ label: `Back to ${back}`, onClick: onBack }} /></section>);

  const kind = kindFor(run, name), app = appOf(run), usual = { mem: usualOf(line.slots, "mem"), cpu: usualOf(line.slots, "cpu") };
  // A stopped helper's app is known by its name only, which does not say whether it can be turned off, so that is not offered.
  const stopped = kind === "service" && !app && name.endsWith(" helper") ? { id: "dev.mini.", name: name.slice(0, -7) } : null, advice = partAdvice(kind, app ?? stopped);
  const snap = live.snap, folder = snap ? folderOf(snap.disk, kind) : null, taken = live.taken !== null;
  return shell(<>
    <h1 ref={title} tabIndex={-1}>{name}</h1>
    <p class="pt-now"><span class="sm-dot" data-off={run && !taken ? undefined : ""} aria-hidden="true" /><b>{taken ? "Not looking right now" : run ? "Running now" : "Not running now"}</b></p>
    <p class="muted">{!run && !taken ? `${lastWords(line, now)} ` : ""}{advice.what}</p>
  </>, <>
    {taken ? <TakenNote live={live} openLibrary={openLibrary} />
      : live.error && <Banner tone="warn" role="alert" action={live.canRetry ? <Button size="sm" onClick={() => void live.tick()}>Try again</Button> : undefined}>{live.error}</Banner>}
    {snap && (run || folder) && <Now run={taken ? null : run} totals={snap.totals} folder={folder} usual={usual} />}
    <Over feed={feed} line={line} name={name} now={now} goTo={goTo} />
    <Help advice={advice} running={run !== null || taken} folder={folder} openPage={openPage} />
    {run && !taken && <Processes run={run} />}
    {(past.length > 0 || alerts?.state?.on) && <Alerts past={past} name={name} now={now} onOpen={(e) => setGoTo({ at: e.topAt, what: e.what === "cpu" ? "cpu" : "mem" })} />}
  </>);
}

function Now({ run, totals, folder, usual }: { run: Running | null; totals: { rssBytes: number; cpu: number }; folder: { bytes: number; whose: string } | null; usual: Record<M, ReturnType<typeof usualOf>> }) {
  const beside = (m: M) => { const w = run && besideUsual(run[m], usual[m], m); return w ? `, ${w}` : ""; };
  return (
    <dl class="tiles pt-tiles">
      {run && <div class="tile"><dt class="tile-l">Memory now</dt><dd class="tile-v num">{bytes(run.mem)}</dd><dd class="t-meta">{share(run.mem, totals.rssBytes)} of Mini{beside("mem")}</dd></div>}
      {run && <div class="tile"><dt class="tile-l">Processor now</dt><dd class="tile-v num">{pct(run.cpu)}</dd><dd class="t-meta">of one core{beside("cpu")}</dd></div>}
      {folder && <div class="tile"><dt class="tile-l">Disk</dt><dd class="tile-v num">{bytes(folder.bytes)}</dd><dd class="t-meta">{folder.whose}</dd></div>}
    </dl>
  );
}

/** Its line through the record, with one moment read under it. */
function Over({ feed, line, name, now, goTo }: { feed: Feed | null; line: Line; name: string; now: number; goTo: { at: number; what: M } | null }) {
  const [metric, setMetric] = useState<M>("mem"), [wanted, setWanted] = useState<Range>("day"), [end, setEnd] = useState<number | null>(null);
  const [pointed, setPointed] = useState<number | null>(null), [stay, setStay] = useState<number | null>(null), [heard, setHeard] = useState("");
  const card = useRef<HTMLElement>(null), record = feed?.record ?? null, { slots, holes } = line;
  // A moment that a link or a past alert asks for: the day around it.
  const went = useRef<unknown>(null);
  useEffect(() => {
    if (!goTo || !record || went.current === goTo) return;
    went.current = goTo;
    const there = nearest(slots, goTo.at), found = there !== null && Math.abs(midOf(there) - goTo.at) < HOUR;
    setMetric(goTo.what); setPointed(null);
    if (!found) { setStay(null); setHeard("That moment is no longer in the record."); return; }
    setWanted("day"); setStay(goTo.at); setEnd(goTo.at + SPAN.day / 4 >= now ? null : goTo.at + SPAN.day / 4); setHeard(`Showing ${when(goTo.at, now)}.`);
    requestAnimationFrame(() => { card.current?.scrollIntoView?.({ block: "nearest" }); card.current?.querySelector<HTMLElement>(".tl-chart")?.focus({ preventScroll: true }); });
  }, [goTo, record]);
  const usual = useMemo(() => usualOf(slots, metric), [line, metric]);
  const odd = useMemo(() => unusualIn(slots, holes, metric, usual), [line, metric]);
  const shell = (body: preact.ComponentChildren) => (
    <section ref={card} class="card tl pt-over" aria-label="Over time">
      <header class="card-h"><div><h2>Over time</h2><p class="muted">{record && slots.length ? usualPartWords(line, metric) : `What ${name} used over hours and days.`}</p></div></header>
      {body}
      <p role="status" class={heard.startsWith("That moment") ? "muted note" : "sr-only"}>{heard}</p>
    </section>
  );
  if (!feed || feed.failed) return shell(<div class="chart-wait"><EmptyPanel size="compact" kind="error" title="The record could not be read." body="Try again in a moment." action={feed ? { label: "Try again", onClick: () => void feed.read() } : undefined} /></div>);
  if (!record) return shell(<div class="chart-wait" aria-busy="true" />);
  if (slots.length < 3) return shell(<div class="chart-wait"><EmptyPanel size="compact" icon="clock" title={slots.length ? "There is very little about it yet." : "Not in the record yet."} body={feed.on ? "The record keeps the largest parts of each moment. When this is one of them, its line appears here." : "Recording is off. Turn it on under Over time in Diagnostics."} /></div>);

  const first = record.slots[0]?.from ?? now, ranges = rangesFor(record, now), range = ranges.includes(wanted) ? wanted : ranges[ranges.length - 1] ?? "hour";
  const shown = windowOf(record, range, end, now), here = slotsIn(slots, shown), size = SPAN[range], moves = now - first > size, following = !moves || shown.to >= now;
  const moveTo = (to: number) => setEnd(to >= now ? null : Math.max(first + size, to));
  const step = (to: number) => {
    const on = to >= now ? now : Math.max(first + size, to);
    setStay(null); setPointed(null); moveTo(to); setHeard(on >= now ? "Showing up to now." : `${upper(span(on - size, on, now))}.`);
    const ends = on >= now ? "Earlier" : on - size <= first ? "Later" : null;
    if (ends) requestAnimationFrame(() => { if (!document.activeElement?.closest("button:not(:disabled)")) card.current?.querySelector<HTMLElement>(`.tl-move [aria-label="${ends}"]`)?.focus(); });
  };
  const choose = (r: Range) => { const t = stay ?? (end === null ? null : (shown.from + shown.to) / 2); setWanted(r); setEnd(t === null || t + SPAN[r] / 2 >= now ? null : t + SPAN[r] / 2); };
  const chosen = pointed ?? stay ?? (here.length ? null : (shown.from + shown.to) / 2), hole = chosen === null ? null : holes.find((h) => chosen > h.from && chosen < h.to) ?? null;
  const at = hole ? null : chosen === null ? here[here.length - 1] ?? null : nearest(here, chosen);
  const words = at ? readWords(at, metric, now, usual, record.slots) : hole ? holeWords(hole, now) : "Nothing recorded";
  const go = (s: Slot | undefined) => { if (!s) return; const t = midOf(s); setStay(t); setPointed(null); if (t < shown.from) moveTo(t + size * 0.9); else if (t > shown.to) moveTo(t + size * 0.1); };
  const onKey = (key: string): boolean => {
    const i = at ? slots.indexOf(at) : slots.length - 1;
    if (key === "ArrowLeft" || key === "ArrowDown") go(slots[Math.max(0, i - 1)]);
    else if (key === "ArrowRight" || key === "ArrowUp") go(slots[Math.min(slots.length - 1, i + 1)]);
    else if (key === "Home") go(here[0]);
    else if (key === "End") go(here[here.length - 1]);
    else if (key === "Escape" && stay !== null) setStay(null);
    else return false;
    return true;
  };
  const inView = <T extends { from: number; to: number }>(list: readonly T[]) => list.filter((x) => x.to >= shown.from && x.from <= shown.to);
  return shell(<>
    <div class="tl-bar">
      <Segmented kind="choice" label="Show" value={metric} onChange={setMetric} items={METRICS} />
      {ranges.length > 1 && <Segmented kind="choice" label="How far back" value={range} onChange={choose} items={ranges.map((r) => ({ value: r, label: RANGES[r] }))} />}
    </div>
    <div class="tl-time">
      <p class="num">{following ? `${upper(when(shown.from, now))} to now` : upper(span(shown.from, shown.to, now))}</p>
      {moves && <span class="tl-move">
        {!following && <Button size="sm" kind="ghost" onClick={() => step(now)}>Back to now</Button>}
        <IconButton icon="left" label="Earlier" disabled={shown.from <= first} onClick={() => step(shown.to - size / 2)} />
        <IconButton icon="right" label="Later" disabled={following} onClick={() => step(shown.to + size / 2)} />
      </span>}
    </div>
    <Chart slots={slots} gaps={holes} shown={shown} metric={metric} usual={usual} unusual={inView(odd)} at={at} pin={null} label={`${name}, ${metric === "mem" ? "memory" : "processor"} over time`} hint="Use the arrow keys to go from moment to moment."
      words={words} latest={chosen === null} onPoint={setPointed} onStay={(t) => { setStay(t); setPointed(null); }} onKey={onKey} />
    <p class="pt-read num">{words}</p>
    <ul class="tl-legend muted" aria-label="What the marks mean">
      {usual && <li><span class="tl-k tl-k-usual" aria-hidden="true" />Usual</li>}
      {inView(odd).length > 0 && <li><span class="tl-k tl-k-odd" aria-hidden="true" />Much more than usual</li>}
      {inView(holes).some((h) => h.why) && <li><span class="tl-k pt-k-away" aria-hidden="true" />Not among the largest, so not recorded by itself</li>}
      {inView(holes).some((h) => !h.why) && <li><span class="tl-k tl-k-gap" aria-hidden="true" />Nothing recorded</li>}
    </ul>
  </>);
}
/** `3:40 PM: 412 MB, about usual. That was 60% of Mini's memory.` */
function readWords(s: Slot, m: M, now: number, usual: ReturnType<typeof usualOf>, all: readonly Slot[]): string {
  const beside = besideUsual(s[m], usual, m), whole = all.find((x) => x.from === s.from);
  return `${upper(when(midOf(s), now))}: ${say(s[m], m)}${m === "cpu" ? " of one core" : ""}${beside ? `, ${beside}` : ""}.${m === "mem" && whole ? ` That was ${share(s.mem, whole.mem)} of what Mini used.` : ""}`;
}
const holeWords = (h: Line["holes"][number], now: number) => h.why ? `${upper(span(h.from, h.to, now))}: not among Mini's largest parts, so it used less than those.` : `${upper(span(h.from, h.to, now))}: nothing recorded, because ${gapWords(h)}.`;

function Help({ advice: a, running, folder, openPage }: { advice: Advice; running: boolean; folder: { id: string; free: string } | null; openPage?: (page: MiniPage) => void }) {
  const disk = folder ? folderAdvice(folder.id) : null;
  const ways = [a.go, disk?.go].flatMap((g) => (g ? [g] : []));
  return (
    <section class="card" aria-label="What you can do">
      <header class="card-h"><div><h2>What you can do</h2></div></header>
      <p class="pt-words">{running ? a.help : `It does not run now, so there is nothing to close. When it does: ${a.help.charAt(0).toLowerCase()}${a.help.slice(1)}`}</p>
      {folder && <p class="pt-words">{folder.free}</p>}
      {openPage && ways.length > 0 && <div class="row-gap">{ways.map((g) => <Button key={g.label} size="sm" onClick={() => openPage(g.page)}>{g.label}</Button>)}</div>}
    </section>
  );
}

function Processes({ run }: { run: Running }) {
  const [all, setAll] = useState(false), rows = all ? run.procs : run.procs.slice(0, PROCS), more = run.procs.length - PROCS;
  return (
    <section class="card" aria-label="Processes">
      <header class="card-h"><div><h2>Processes</h2><p class="muted">{plural(run.count, "program")} your computer runs for this part.</p></div></header>
      <table class="tbl pt-procs" aria-label="Processes">
        <thead><tr><th scope="col">What it does</th><th scope="col" class="r">Processor</th><th scope="col" class="r">Memory</th></tr></thead>
        <tbody>{rows.map((p, i) => <tr key={p.pid ?? `n${i}`}><th scope="row">{processWords(p)}<span class="muted pt-proc-n">{p.name}</span></th><td class="r num">{pct(p.cpu)}</td><td class="r num">{bytes(p.rssBytes)}</td></tr>)}</tbody>
      </table>
      {more > 0 && <div><Chip pressed={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `${more} more`}</Chip></div>}
    </section>
  );
}

function Alerts({ past, name, now, onOpen }: { past: Episode[]; name: string; now: number; onOpen: (e: Episode) => void }) {
  const [all, setAll] = useState(false);
  return (
    <section class="card lim" aria-label="Past alerts">
      <header class="card-h"><div><h2>Past alerts</h2><p class="muted">{past.length ? `When Mini went over your limits and it was mostly ${name}.` : `${name} was not behind any alert in the last seven days.`}</p></div></header>
      {past.length > 0 && <Past list={all ? past : past.slice(0, ALERTS)} now={now} more={past.length - ALERTS} all={all} onAll={() => setAll(!all)} onOpen={onOpen} />}
    </section>
  );
}

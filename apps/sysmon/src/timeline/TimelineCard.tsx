// "Over time": how Mini ran in the last hour, day and week. The chart answers where to look; under it stands one moment, with what
// used what, and beside it, when asked, another moment in plain words. It leads with what is usual. Everything here is about Mini only.
import { Button, Chip, EmptyPanel, IconButton, LinkButton, Segmented } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { bytes, cpu as pct } from "../core/format";
import { type OpenPart, PartLink } from "../part/PartLink";
import { PageMore, type MoreRow } from "../ui/PageMore";
import { Chart, Strip } from "./Chart";
import { csvName, toCsv } from "./csv";
import { alertsOf } from "../alerts/feed";
import type { Feed } from "./feed";
import { REST } from "./parts";
import { besideUsual, compareWords, gapsIn, gapWords, highest, type Metric, momentWords, nearest, partsAt, type Range, rangesFor, say, slotsIn, SPAN, span, unusualIn, upper, usualOf, usualWords, amountOf, when, windowOf } from "./read";
import { emptyRecord, HOUR, midOf, type Slot } from "./record";
import "./timeline.css";

const RANGES: Record<Range, string> = { hour: "Hour", day: "Day", week: "Week" };
const METRICS: { value: Metric; label: string }[] = [{ value: "mem", label: "Memory" }, { value: "cpu", label: "Processor" }, { value: "disk", label: "Disk" }];
const RANGE_KEY = "sysmon.timeRange", METRIC_KEY = "sysmon.timeMetric";
const kept = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const keep = (key: string, v: string) => { try { localStorage.setItem(key, v); } catch { /* for this page only */ } };
/** The rows under the chart before "more". */
const NOTES = 3, NOTE_ORDER = ["over", "odd", "top", "gap"];

function saveFile(name: string, text: string): boolean {
  try {
    const a = document.createElement("a"), url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
    a.href = url; a.download = name; a.style.display = "none";
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch { return false; }
}

/** What changed in one part; the ordinary up and down of a program is no change. */
const change = (by: number, m: "mem" | "cpu") => (Math.abs(by) < (m === "mem" ? 5 * 1024 ** 2 : 0.5) ? "same" : `${by > 0 ? "+" : "−"}${say(Math.abs(by), m)}`);

/** The parts of one moment, largest first; `pin`: with what changed since that one. */
function Parts({ slot, pin, metric, open }: { slot: Slot; pin: Slot | null; metric: "mem" | "cpu"; open?: OpenPart }) {
  const rows = partsAt(slot, metric), top = Math.max(1e-9, ...rows.map((p) => p[metric])), was = new Map(pin?.parts.map((p) => [p.name, p[metric]]));
  if (!rows.length) return <p class="muted tl-none">Mini hardly used the processor then.</p>;
  return (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets.
    <ul class="tl-parts" role="list" aria-label={metric === "mem" ? "Memory by part of Mini" : "Processor by part of Mini"}>
      {rows.map((p) => (
        <li key={p.name}>
          <span class="tl-part-n">{open && p.name !== REST ? <PartLink part={p.name} open={open} /> : p.name}</span>
          <span class="tl-part-b" aria-hidden="true"><span class={p.name === REST ? "rest" : undefined} style={{ width: `${Math.max(1, (p[metric] / top) * 100)}%` }} /></span>
          <span class="num tl-part-v">{say(p[metric], metric)}</span>
          {pin && <span class="num muted tl-part-c">{p.name === REST ? "" : change(p[metric] - (was.get(p.name) ?? 0), metric)}</span>}
        </li>
      ))}
    </ul>
  );
}

export function TimelineCard({ feed, table, openLibrary, openPart }: { feed: Feed; table: boolean; openLibrary?: () => void; openPart?: OpenPart }) {
  const [, bump] = useState(0);
  useEffect(() => feed.subscribe(() => bump((n) => n + 1)), [feed]);
  const record = feed.record, now = useMemo(() => feed.now(), [record]);
  const [metric, setMetric] = useState<Metric>(() => METRICS.find((m) => m.value === kept(METRIC_KEY))?.value ?? "mem");
  const [wanted, setWanted] = useState<Range>(() => (kept(RANGE_KEY) as Range | null) ?? "day");
  /** Where the time on screen ends; null follows now. */
  const [end, setEnd] = useState<number | null>(null);
  const [pointed, setPointed] = useState<number | null>(null), [stay, setStay] = useState<number | null>(null), [pinned, setPinned] = useState<number | null>(null);
  const [all, setAll] = useState(false), [asking, setAsking] = useState(false), [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; ok: boolean } | null>(null), [heard, setHeard] = useState("");
  // The person's limits (alerts/): their line, and the times they were passed, are marked here.
  const alerts = alertsOf(feed);
  useEffect(() => alerts?.subscribe(() => bump((n) => n + 1)), [alerts]);
  const card = useRef<HTMLElement>(null);
  const toMore = () => card.current?.querySelector<HTMLElement>(".card-h button")?.focus();
  useLayoutEffect(() => { if (asking) card.current?.querySelector<HTMLElement>(".confirm button")?.focus(); }, [asking]);
  useEffect(() => { if (!said?.ok) return; const t = setTimeout(() => setSaid(null), 8000); return () => clearTimeout(t); }, [said]);

  const slots = record?.slots ?? [], gaps = record?.gaps ?? [];
  const known = useMemo(() => ({
    mem: usualOf(slots, "mem"), cpu: usualOf(slots, "cpu"),
  }), [record]);
  const usual = metric === "disk" ? null : known[metric];
  const odd = useMemo(() => (metric === "disk" ? [] : unusualIn(slots, gaps, metric, usual)), [record, metric]);

  // A moment asked for from a notice or from the list of past alerts: the day around it, with the moment itself being read.
  const asked = useRef<unknown>(null);
  useEffect(() => {
    const ask = feed.asked;
    if (!ask || !record || asked.current === ask) return;
    asked.current = ask;
    const there = nearest(slots, ask.at), known = there !== null && Math.abs(midOf(there) - ask.at) < HOUR, t = known ? ask.at : null;
    setMetric(ask.what); setPinned(null); setPointed(null); setStay(t);
    if (t !== null) { setWanted("day"); setEnd(t + SPAN.day / 4 >= now ? null : t + SPAN.day / 4); setHeard(`Showing ${when(t, now)}.`); } else setSaid({ text: "That moment is no longer in the record.", ok: true });
    requestAnimationFrame(() => { card.current?.scrollIntoView?.({ block: "start" }); (card.current?.querySelector<HTMLElement>(".tl-chart") ?? card.current?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true }); });
  }, [feed.asked, record]);

  const attempt = async (f: () => Promise<string>) => {
    setBusy(true); setSaid(null);
    try { setSaid({ text: await f(), ok: true }); } catch (e) { setSaid({ text: (e as Error).message || "That did not work. Try again.", ok: false }); }
    setBusy(false);
  };
  const rows: MoreRow[] = [];
  if (slots.length) rows.push({ label: "Save as a CSV file", icon: "download", onSelect: () => void attempt(async () => {
    const name = csvName(feed.now());
    if (!saveFile(name, toCsv({ ...(record ?? emptyRecord()), slots, gaps }))) throw new Error("The file could not be saved from this window.");
    return `Saved ${name}.`;
  }) });
  if (record) rows.push({ label: "Record how Mini runs", icon: "clock", check: feed.on, disabled: busy, onSelect: () => void attempt(async () => { const on = !feed.on; await feed.setOn(on); return on ? "Recording." : "Recording stopped. What was recorded stays."; }) });
  if (slots.length) rows.push({ label: "Clear the record…", icon: "trash", onSelect: () => { setSaid(null); setAsking(true); } });

  const begun = slots.length >= 3 && (slots[slots.length - 1]?.to ?? 0) - (slots[0]?.from ?? 0) >= 2 * 60_000;
  const head = (
    <header class="card-h">
      <div><h2>Over time</h2><p class="muted">{begun && record ? usualWords(record, metric, usual, now) : "How Mini runs over hours and days."}</p></div>
      {rows.length > 0 && <PageMore rows={rows} label="More for Over time" />}
    </header>
  );
  const foot = (
    <>
      {asking && (
        <div class="confirm" role="alertdialog" aria-labelledby="tl-clr-t" aria-describedby="tl-clr-d" onKeyDown={(e) => { if (e.key === "Escape" && !busy) { e.preventDefault(); e.stopPropagation(); setAsking(false); toMore(); } }}>
          <b id="tl-clr-t">Clear the record?</b>
          <p id="tl-clr-d" class="muted">What Mini used since {slots[0] ? when(slots[0].from, now) : "it began"} is deleted and cannot be brought back{alerts?.state?.episodes.length ? ", and the past alerts with it" : ""}. {feed.on ? "Recording goes on from now." : ""}</p>
          <div class="row-gap">
            <Button disabled={busy} onClick={() => { setAsking(false); toMore(); }}>Keep the record</Button>
            <Button kind="danger" disabled={busy} onClick={() => void attempt(async () => { await feed.clear(); await alerts?.forget().catch(() => undefined); setEnd(null); setStay(null); setPinned(null); setPointed(null); return "Cleared the record."; }).then(() => { setAsking(false); toMore(); })}>{busy ? "Clearing…" : "Clear the record"}</Button>
          </div>
        </div>
      )}
      <div role="status" class={said?.ok ? undefined : "sr-only"}>{said?.ok && <p class="sm-said">{said.text}</p>}</div>
      {said && !said.ok && <p class="sm-said" role="alert" data-fail="">{said.text}</p>}
    </>
  );
  const shell = (children: preact.ComponentChildren) => <section ref={card} class="card tl" aria-label="Over time">{head}{children}{foot}</section>;

  if (feed.failed && !record) return shell(<div class="chart-wait"><EmptyPanel size="compact" kind="error" title="The record could not be read." body="Try again in a moment." action={{ label: "Try again", onClick: () => void feed.read() }} /></div>);
  if (!record) return shell(<div class="chart-wait" aria-busy="true" />);
  if (!feed.on && !begun) return shell(<div class="chart-wait"><EmptyPanel size="compact" icon="clock" title="Recording is off." body="Turn it on to see when Mini was busy, and what it was." action={{ label: "Start recording", onClick: () => void attempt(async () => { await feed.setOn(true); return "Recording."; }) }} /></div>);
  if (!begun) return shell(<div class="chart-wait"><EmptyPanel size="compact" icon="clock" title="Recording has just begun." body={feed.background ? "The line appears here in a few minutes. Mini goes on by itself when you leave this page." : "The line appears here in a few minutes, while this page stays open."} /></div>);

  // ---------------------------------------------------------------- the time on screen
  const first = slots[0]?.from ?? now, ranges = rangesFor(record, now);
  const range: Range = ranges.includes(wanted) ? wanted : ranges[ranges.length - 1] ?? "hour";
  const shown = windowOf(record, range, end, now), here = slotsIn(slots, shown), size = SPAN[range], moves = now - first > size;
  const following = !moves || shown.to >= now;
  const label = following ? `${upper(when(shown.from, now))} to now` : upper(span(shown.from, shown.to, now));
  const moveTo = (to: number) => setEnd(to >= now ? null : Math.max(first + size, to));
  /** Another part of the record: what is read is there too, not a moment out of sight. */
  const pan = (to: number) => { setStay(null); setPointed(null); moveTo(to); };
  /** The same from a button: it says what is on screen then, and a button that cannot go further hands the keyboard to the other. */
  const step = (to: number) => {
    const on = to >= now ? now : Math.max(first + size, to), start = on - size;
    pan(to);
    setHeard(on >= now ? "Showing up to now." : `${upper(span(start, on, now))}.`);
    const ends = on >= now ? "Earlier" : start <= first ? "Later" : null;
    if (ends) requestAnimationFrame(() => { if (!document.activeElement?.closest("button:not(:disabled)")) card.current?.querySelector<HTMLElement>(`.tl-move [aria-label="${ends}"]`)?.focus(); });
  };
  const choose = (r: Range) => {
    // The moment being read stays in sight in the new range.
    const t = stay ?? (end === null ? null : (shown.from + shown.to) / 2);
    setWanted(r); keep(RANGE_KEY, r); setEnd(t === null || t + SPAN[r] / 2 >= now ? null : t + SPAN[r] / 2);
  };

  // ---------------------------------------------------------------- the moment being read
  const last = here[here.length - 1] ?? null, dark = pointed ?? (here.length || stay !== null ? null : (shown.from + shown.to) / 2);
  const hole = dark === null ? null : gaps.find((g) => dark > g.from && dark < g.to) ?? null;
  const chosen = pointed ?? stay;
  const at = hole ? null : chosen === null ? last : nearest(pointed === null ? slots : here, chosen);
  const pin = pinned === null ? null : nearest(slots, pinned), both = pin && at && pin !== at ? compareWords(pin, at, now) : null;
  const words = at ? momentWords(at, metric, now, usual) : "Nothing recorded";
  const go = (s: Slot | null | undefined) => {
    if (!s) return;
    const t = midOf(s);
    setStay(t); setPointed(null);
    if (t < shown.from) moveTo(t + size * 0.9); else if (t > shown.to) moveTo(t + size * 0.1);
    if (pin && pin !== s) setHeard(compareWords(pin, s, now));
  };
  const onKey = (key: string): boolean => {
    const i = at ? slots.indexOf(at) : slots.length - 1;
    if (key === "ArrowLeft" || key === "ArrowDown") go(slots[Math.max(0, i - 1)]);
    else if (key === "ArrowRight" || key === "ArrowUp") go(slots[Math.min(slots.length - 1, i + 1)]);
    else if (key === "Home") go(here[0]);
    else if (key === "End") go(last);
    else if (key === "PageUp" || key === "PageDown") { if (!moves) return false; const by = key === "PageUp" ? size / 2 : -size / 2; const s = nearest(slots, midOf(at ?? last ?? slots[0] as Slot) + by); moveTo(shown.to + by); if (s) setStay(midOf(s)); }
    else if (key === "Enter" && at) compareFrom(at);
    else if (key === "Escape" && (stay !== null || pinned !== null)) { setStay(null); setPinned(null); setHeard(""); }
    else return false;
    return true;
  };
  const compareFrom = (s: Slot) => { setPinned(midOf(s)); setStay(midOf(s)); setHeard(`Comparing with ${when(midOf(s), now)}. Go to another moment.`); };
  const stop = () => { setPinned(null); setHeard("Stopped comparing."); requestAnimationFrame(() => card.current?.querySelector<HTMLElement>(".tl-compare-b")?.focus()); };

  // ---------------------------------------------------------------- what stands out on screen
  const top = metric === "disk" ? null : highest(here, metric), inView = odd.filter((u) => u.to >= shown.from && u.from <= shown.to);
  const limits = alerts?.state, limit = limits?.on ? limits.limits[metric]?.at ?? null : null;
  const over = (limits?.episodes ?? []).filter((e) => e.what === metric && (e.to ?? now) >= shown.from && e.from <= shown.to);
  const notes: { t: number; key: string; kind: "over" | "odd" | "top" | "gap"; text: string; go?: () => void }[] = [
    ...over.map((e) => ({ t: e.from, key: `o${e.id}`, kind: "over" as const, text: `Over your limit of ${say(e.limit, metric)}, ${e.to === null ? `since ${when(e.from, now)}` : span(e.from, e.to, now)}${e.part ? `, mostly ${e.part}` : ""}`, go: () => go(nearest(slots, e.topAt)) })),
    // The same stretch is not listed twice.
    ...inView.filter((u) => !over.some((e) => u.from < (e.to ?? now) && u.to > e.from)).map((u) => ({ t: u.from, key: `u${u.from}`, kind: "odd" as const, text: `Much more than usual, ${span(u.from, u.to, now)}${u.mostly ? `, mostly ${u.mostly}` : ""}`, go: () => go(u.top) })),
    ...(top && !inView.some((u) => top.from >= u.from && top.to <= u.to) ? [{ t: midOf(top), key: "top", kind: "top" as const, text: `Highest ${say(amountOf(top, metric) ?? 0, metric)}, ${when(midOf(top), now)}`, go: () => go(top) }] : []),
    ...gapsIn(gaps, shown).map((g) => ({ t: g.from, key: `g${g.from}`, kind: "gap" as const, text: `Nothing recorded, ${span(g.from, g.to, now)}: ${gapWords(g)}` })),
  ].sort((a, b) => NOTE_ORDER.indexOf(a.kind) - NOTE_ORDER.indexOf(b.kind) || b.t - a.t);
  const listed = all ? notes : notes.slice(0, NOTES);
  const v = at ? amountOf(at, metric) : null, beside = v !== null && metric !== "disk" ? besideUsual(v, usual, metric) : null;

  return shell(<>
    {!feed.on && <p class="tl-note">Recording is off. <LinkButton onClick={() => void attempt(async () => { await feed.setOn(true); toMore(); return "Recording."; })}>Start recording</LinkButton></p>}
    <div class="tl-bar">
      <Segmented kind="choice" label="Show" value={metric} onChange={(m) => { setMetric(m); keep(METRIC_KEY, m); }} items={METRICS} />
      {ranges.length > 1 && <Segmented kind="choice" label="How far back" value={range} onChange={choose} items={ranges.map((r) => ({ value: r, label: RANGES[r] }))} />}
    </div>
    <div class="tl-time">
      <p class="num">{label}</p>
      {moves && <span class="tl-move">
        {!following && <Button size="sm" kind="ghost" onClick={() => step(now)}>Back to now</Button>}
        <IconButton icon="left" label="Earlier" disabled={shown.from <= first} onClick={() => step(shown.to - size / 2)} />
        <IconButton icon="right" label="Later" disabled={following} onClick={() => step(shown.to + size / 2)} />
      </span>}
    </div>
    {table ? <SlotTable slots={here} now={now} /> : <>
      <Chart slots={slots} gaps={gaps} shown={shown} metric={metric} usual={usual} unusual={odd} at={at} pin={pin} limit={limit} over={over} label={`${METRICS.find((m) => m.value === metric)?.label} over time`} words={words} latest={chosen === null} onPoint={setPointed} onStay={(t) => go(nearest(here, t))} onKey={onKey} />
      {moves && <Strip slots={slots} gaps={gaps} whole={{ from: first, to: now }} shown={shown} metric={metric} label={label} onMove={pan} />}
      {(metric !== "disk" && usual || limit !== null || over.length > 0) && <ul class="tl-legend muted" aria-hidden="true">
        {metric !== "disk" && usual && <li><span class="tl-k tl-k-usual" />Usual</li>}
        {limit !== null && <li><span class="tl-k tl-k-limit" />Your limit, {say(limit, metric)}</li>}
        {over.length > 0 && <li><span class="tl-k tl-k-over" />Over your limit</li>}
        {inView.length > 0 && <li><span class="tl-k tl-k-odd" />Much more than usual</li>}
        {gapsIn(gaps, shown).length > 0 && <li><span class="tl-k tl-k-gap" />Nothing recorded</li>}
      </ul>}
      <span class="sr-only" role="status">{heard}</span>
      <div class="tl-read" data-metric={metric}>
        {hole ? <div class="tl-fig"><p class="muted num">{upper(span(hole.from, hole.to, now))}</p><p class="tl-v">Nothing recorded</p><p class="muted">{upper(gapWords(hole))}.</p></div> : at && <>
          <div class="tl-fig">
            <p class="muted num">{chosen === null && following ? "Latest" : upper(when(midOf(at), now))}</p>
            <p class="tl-v num">{v === null ? "Not measured" : say(v, metric)}</p>
            {beside && <p class="tl-beside" data-much={beside === "much more than usual" ? "" : undefined}>{upper(beside)}</p>}
            <p class="muted num">{metric === "cpu" ? `${bytes(at.mem)} of memory` : `Processor ${pct(at.cpu)}`}</p>
          </div>
          {metric === "disk" ? <p class="muted tl-none">Mini measures its folders every few hours. What is in them is under Disk, above.</p> : <Parts slot={at} pin={pin === at ? null : pin} metric={metric} open={openPart} />}
        </>}
      </div>
      {pin ? (
        <div class="tl-compare">
          <p>{both ?? `Comparing with ${when(midOf(pin), now)}. Point at another moment, or go there with the arrow keys.`}</p>
          <Button size="sm" onClick={stop}>Stop comparing</Button>
        </div>
      ) : last && <div class="tl-act"><Button size="sm" class="tl-compare-b" onClick={() => { if (at) compareFrom(at); }}>Compare with another moment</Button></div>}
      {listed.length > 0 && (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets.
        <ul class="tl-notes" role="list" aria-label="Worth knowing about this time">
          {listed.map((n) => <li key={n.key} data-kind={n.kind}><span class="tl-dot" aria-hidden="true" />{n.go ? <LinkButton tone="muted" underline="hover" onClick={n.go}>{n.text}</LinkButton> : <span class="muted">{n.text}</span>}</li>)}
          {notes.length > NOTES && <li class="tl-more"><Chip pressed={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `${notes.length - NOTES} more`}</Chip></li>}
        </ul>
      )}
    </>}
    <p class="muted tl-foot">{!feed.on ? "Kept on this computer for seven days."
      : feed.background ? "Mini notes this every five minutes while it runs, and keeps it on this computer for seven days."
      : <>Recorded only while this page is open, because System Monitor may not look by itself.{openLibrary && <> <LinkButton onClick={openLibrary}>Open in Library</LinkButton></>}</>}</p>
  </>);
}

/** The same time as a table, newest first: More › Show charts as tables. */
function SlotTable({ slots, now }: { slots: readonly Slot[]; now: number }) {
  const [most, setMost] = useState(24), rows = [...slots].reverse();
  return (
    <>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a table wider than its pane scrolls sideways here, and must be reachable to scroll from the keyboard */}
      <section class="tbl-wrap" tabIndex={0} aria-label="What Mini used over time">
        <table class="tbl" aria-label="What Mini used over time">
          <thead><tr><th scope="col">Time</th><th scope="col" class="r">Memory</th><th scope="col" class="r">Processor</th><th scope="col" class="r">Disk</th><th scope="col">Most memory</th></tr></thead>
          <tbody>{rows.slice(0, most).map((s) => { const p = partsAt(s, "mem", 1)[0]; return <tr key={s.from}><td class="num">{upper(when(midOf(s), now))}</td><td class="r num">{bytes(s.mem)}</td><td class="r num">{pct(s.cpu)}</td><td class="r num">{s.disk === null ? "–" : bytes(s.disk)}</td><td>{p ? `${p.name}, ${bytes(p.mem)}` : "–"}</td></tr>; })}</tbody>
        </table>
      </section>
      {rows.length > most && <div><Button size="sm" onClick={() => setMost(most + 72)}>Show earlier</Button></div>}
    </>
  );
}

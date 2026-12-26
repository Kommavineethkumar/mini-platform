// Insights: how the work on this board goes (insights.ts has the numbers, and says where each comes from). One sentence on top says how
// things stand; under it are the charts, for the tasks the search and the filters show. Every bar, line and row opens the tasks
// behind it, and each of those opens its own sheet. The charts are plain elements in the board's own colours, so they follow the theme.
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Avatar, Button, Dialog, Icon, Segmented, Select } from "@mini/kit";
import { copyText } from "@mini/kit/src/copyText";
import { saveCsv } from "@mini/bring/save";
import { dayStamp, fileTitle } from "@mini/bring/text";
import { LaneSign } from "./LaneBoard";
import { PeriodCard } from "./PeriodParts";
import type { Left, Period } from "./periods";
import { assigneeKind, assigneeName, type Column, type Task } from "./core";
import type { BoardHistory } from "./boardHistory";
import type { KvStore } from "./personal";
import { shortDay } from "./plan";
import { BY_DUE, BY_LABEL, type RowBy, type RowFacts } from "./rows";
import { axisOf, basisOf, insightsCsv, insightsOf, insightsText, leftOutWords, lengthWords, pileTasks, RANGES, rangeWords, summaryOf, tasksWord, type Fact, type Insights, type PileDay, type RangeId, type TookFrom } from "./insights";
import { waitingColumns } from "./waiting";
import "./insights.css";

export interface InsightsProps {
  /** What the search and the filters show. */ tasks: readonly Task[]; total: number; filtered: boolean;
  columns: readonly Column[]; doneColumn: string | undefined; rows: RowFacts; choices: readonly RowBy[]; today: string;
  /** Undefined while it is read. */ history: BoardHistory | null | undefined;
  store: Pick<KvStore, "get" | "set">; storeKey: string; /** The project or the workspace. */ title: string;
  /** Something is open above this: the list of tasks waits behind it. */ covered: boolean;
  onOpen: (t: Task) => void; noMatches: ComponentChildren;
  /** The work period the board is in, whatever the filters show. */ period: { now: Period; left: Left } | null; onPeriod: () => void;
}

interface Chosen { range?: RangeId; by?: string; from?: TookFrom }
const readChosen = (raw: unknown): Chosen => {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return { ...(RANGES.some((r) => r.id === o.range) ? { range: o.range as RangeId } : {}), ...(typeof o.by === "string" && o.by.length <= 200 ? { by: o.by } : {}), ...(o.from === "start" || o.from === "added" ? { from: o.from } : {}) };
};

/** The tasks behind something that was pressed, under one or more names. `note` is what the chart said about each. */
interface Behind { title: string; sub?: string; groups: { name?: string; tasks: readonly Task[] }[]; note?: (t: Task) => string; /** The groups are where the tasks were on another day. */ then?: boolean }
type Show = (b: Behind) => void;

/** Fewer of the oldest beside a chart that has only today to show. */
const OLDEST = 7, OLDEST_AT_FIRST = 4, SHARES = 10, LIST_STEP = 60;

/** Arrow keys go from bar to bar, so a chart is one stop for Tab. The bars with nothing behind them are passed over. */
function useRove(ref: RefObject<HTMLElement>): (e: KeyboardEvent) => void {
  const bars = () => [...(ref.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
  useLayoutEffect(() => {
    const all = bars(), now = all.find((b) => b === document.activeElement) ?? all[all.length - 1];
    for (const b of all) b.tabIndex = b === now ? 0 : -1;
  });
  return (e) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if ((!step && e.key !== "Home" && e.key !== "End") || e.ctrlKey || e.metaKey || e.altKey) return;
    const all = bars(), i = all.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    const to = all[e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : Math.max(0, Math.min(all.length - 1, i + step))];
    for (const b of all) b.tabIndex = b === to ? 0 : -1;
    to?.focus();
  };
}

function Chart({ id, title, hint, side, children }: { id: string; title: string; hint?: ComponentChildren; side?: ComponentChildren; children: ComponentChildren }) {
  return (
    <section class="ins-card" data-chart={id} aria-labelledby={`ins-${id}`}>
      <header class="ins-card-head"><div class="ins-card-name"><h3 id={`ins-${id}`}>{title}</h3>{hint && <p>{hint}</p>}</div>{side}</header>
      {children}
    </section>
  );
}

const Key = ({ items }: { items: readonly { mark: string; name: string }[] }) => <ul class="ins-key">{items.map((i) => <li key={i.name}><i data-mark={i.mark} aria-hidden="true" />{i.name}</li>)}</ul>;

/** What is under the pointer or has the focus, in words, beside it. The buttons say the same to a screen reader. */
function Tip({ at, children }: { at: number; children: ComponentChildren }) {
  return <div class="ins-tip" aria-hidden="true" style={{ left: `${at * 100}%`, transform: `translateX(${at < 0.25 ? "0" : at > 0.75 ? "-100%" : "-50%"})` }}>{children}</div>;
}
const Lines = ({ lines, top }: { lines: readonly number[]; top: number }) => <div class="ins-lines" aria-hidden="true">{[0, ...lines].map((n) => <span key={n} style={{ bottom: `${(n / top) * 100}%` }} data-base={n === 0 || undefined}><b class="num">{n}</b></span>)}</div>;
/** Names under a chart: as many as there is room for, and always the last. */
const everyNth = (count: number, max = 7): ((i: number) => boolean) => { const step = Math.ceil(count / max); return (i) => (count - 1 - i) % step === 0; };

function FlowChart({ i, show }: { i: Insights; show: Show }) {
  const ref = useRef<HTMLUListElement>(null), rove = useRove(ref), [over, setOver] = useState<number | null>(null);
  const { buckets, about } = i.flow, { top, lines } = axisOf(Math.max(1, ...buckets.flatMap((b) => [b.added.length, b.finished.length + b.about.length]))), named = everyNth(buckets.length);
  const tasksOf = (f: readonly Fact[]) => f.map((x) => x.task), b = over === null ? undefined : buckets[over];
  return (
    <Chart id="flow" title="Added and finished" hint={i.range === "2w" ? "Tasks each day" : i.range === "1y" ? "Tasks each month" : "Tasks each week"}
      side={<Key items={[{ mark: "added", name: "Added" }, { mark: "done", name: "Finished" }, ...(about.length ? [{ mark: "about", name: "Finished, by last change" }] : [])]} />}>
      <div class="ins-plot" onPointerLeave={() => setOver(null)}>
        <Lines lines={lines} top={top} />
        <ul ref={ref} class="ins-bars" onKeyDown={rove} aria-label="Tasks added and finished">
          {buckets.map((x, n) => (
            <li key={x.from} data-over={over === n || undefined} onPointerEnter={() => setOver(n)} onFocusCapture={() => setOver(n)} onBlurCapture={() => setOver(null)}>
              <button type="button" disabled={!x.added.length} aria-label={`${x.words}: ${x.added.length} added`} onClick={() => show({ title: "Added", sub: x.words, groups: [{ tasks: tasksOf(x.added) }] })}>
                {x.added.length > 0 && <i data-mark="added" style={{ height: `${(x.added.length / top) * 100}%` }} />}
              </button>
              <button type="button" disabled={!x.finished.length && !x.about.length} aria-label={`${x.words}: ${x.finished.length + x.about.length} finished${x.about.length ? `, ${x.about.length} by last change` : ""}`}
                onClick={() => show({ title: "Finished", sub: x.words, groups: [{ name: x.about.length ? "Seen going to done" : undefined, tasks: tasksOf(x.finished) }, { name: "Finished by then, on the day of the last change", tasks: tasksOf(x.about) }] })}>
                {x.about.length > 0 && <i data-mark="about" style={{ height: `${(x.about.length / top) * 100}%` }} />}
                {x.finished.length > 0 && <i data-mark="done" style={{ height: `${(x.finished.length / top) * 100}%` }} />}
              </button>
            </li>
          ))}
        </ul>
        {b && over !== null && <Tip at={(over + 0.5) / buckets.length}><strong>{b.words}</strong><span><i data-mark="added" /><b class="num">{b.added.length}</b> added</span><span><i data-mark="done" /><b class="num">{b.finished.length + b.about.length}</b> finished</span></Tip>}
      </div>
      <div class="ins-x" aria-hidden="true">{buckets.map((x, n) => <span key={x.from}>{named(n) && <em>{x.label}</em>}</span>)}</div>
    </Chart>
  );
}

/** Columns stand in an order, so they are steps of one colour: the closer to done, the stronger. */
const toneOf = (k: number, n: number): string => `color-mix(in oklab, var(--progress) ${n < 2 ? 100 : Math.round(34 + (66 * k) / (n - 1))}%, var(--raised))`;

function PileChart({ i, show, behind }: { i: Insights; show: Show; behind: (d: PileDay) => { name: string; tasks: Task[] }[] }) {
  const ref = useRef<HTMLUListElement>(null), rove = useRove(ref), rows = useRef<HTMLUListElement>(null), roveRows = useRove(rows), [over, setOver] = useState<number | null>(null);
  const { days, columns, since } = i.pile, now = days[days.length - 1], first = days[0];
  if (!now || !first) return null;
  const n = days.length, drawn = n > 1, { top, lines } = axisOf(Math.max(1, ...days.map((d) => d.total))), x = (k: number): number => (n > 1 ? (k / (n - 1)) * 100 : 0), y = (v: number): number => 100 - (v / top) * 100;
  const seen = columns.filter((c) => c.id).length, tone = (k: number): string => (columns[k]?.id ? toneOf(k, seen) : "var(--faint)");
  // The column nearest to done lies at the bottom, as work settles towards it.
  const below = (d: PileDay, k: number): number => d.counts.slice(k + 1).reduce((a, v) => a + v, 0);
  const area = (k: number): string => `M${days.map((d, j) => `${x(j)} ${y(below(d, k) + (d.counts[k] ?? 0))}`).join("L")}L${[...days].reverse().map((d, j) => `${x(n - 1 - j)} ${y(below(d, k))}`).join("L")}Z`;
  const d = over === null ? undefined : days[over], named = everyNth(n, 6), most = Math.max(1, ...now.counts);
  const open = (day: PileDay) => show({ title: "Open work by column", sub: day === now ? "Now" : `At the end of ${shortDay(day.day)}`, groups: behind(day), then: day !== now });
  return (
    <Chart id="pile" title="How work builds up" hint={drawn ? `Open tasks in each column${since && first.day === since ? `, from ${shortDay(since)} when counting began` : ""}` : "Open tasks in each column now"}>
      {drawn && <>
        <div class="ins-plot" onPointerLeave={() => setOver(null)}>
          <Lines lines={lines} top={top} />
          <svg class="ins-area" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {columns.map((c, k) => <path key={c.id} d={area(k)} style={{ fill: tone(k) }} />)}
          </svg>
          <ul ref={ref} class="ins-days" onKeyDown={rove} aria-label="Open tasks at the end of each day">
            {days.map((day, k) => (
              <li key={day.day} style={{ left: `${Math.max(0, x(k) - 50 / (n - 1))}%`, width: `${(k === 0 || k === n - 1 ? 50 : 100) / (n - 1)}%` }} onPointerEnter={() => setOver(k)} onFocusCapture={() => setOver(k)} onBlurCapture={() => setOver(null)}>
                <button type="button" disabled={!day.total} aria-label={`${shortDay(day.day)}: ${tasksWord(day.total)} open. ${columns.map((c, m) => `${c.name} ${day.counts[m] ?? 0}`).join(", ")}`} onClick={() => open(day)} />
              </li>
            ))}
          </ul>
          {d && over !== null && <><span class="ins-cross" aria-hidden="true" style={{ left: `${x(over)}%` }} />
            <Tip at={x(over) / 100}><strong>{over === n - 1 ? "Now" : shortDay(d.day)}</strong>{columns.map((c, k) => <span key={c.id}><i style={{ background: tone(k) }} /><b class="num">{d.counts[k] ?? 0}</b> {c.name}</span>)}</Tip></>}
        </div>
        <div class="ins-x ins-x-days" aria-hidden="true">{days.map((day, k) => named(k) && <em key={day.day} style={{ left: `${x(k)}%` }} data-end={k === n - 1 || undefined} data-start={k === 0 || undefined}>{k === n - 1 ? "Now" : shortDay(day.day)}</em>)}</div>
      </>}
      <ul ref={rows} class="ins-rows" onKeyDown={roveRows} aria-label="Open tasks in each column now">
        {columns.map((c, k) => {
          const count = now.counts[k] ?? 0, change = count - (first.counts[k] ?? 0);
          return <li key={c.id}>
            <button type="button" class="ins-row" disabled={!count} onClick={() => show({ title: c.name, sub: "Open tasks now", groups: [{ tasks: behind(now)[k]?.tasks ?? [] }] })}>
              <span class="ins-row-name"><i class="ins-sw" style={{ background: tone(k) }} aria-hidden="true" /><span class="ell">{c.name}</span></span>
              <span class="ins-track" aria-hidden="true">{count > 0 && <i style={{ width: `${(count / most) * 100}%`, background: tone(k) }} />}</span>
              <span class="ins-num"><b class="num">{count}</b>{drawn && change !== 0 && <span class="muted num">{change > 0 ? `+${change}` : `−${-change}`}<span class="sr-only"> since {shortDay(first.day)}</span></span>}</span>
            </button>
          </li>;
        })}
      </ul>
      {!drawn && since && <p class="ins-note"><Icon name="clock" size={13} /> From tomorrow this also shows how each column fills and empties, day by day.</p>}
    </Chart>
  );
}

function TookChart({ i, from, onFrom, show }: { i: Insights; from: TookFrom; onFrom: (f: TookFrom) => void; show: Show }) {
  const rows = useRef<HTMLUListElement>(null), rove = useRove(rows), { took } = i, most = Math.max(1, ...took.steps.map((s) => s.took.length)), left = from === "start" ? leftOutWords(i) : "";
  const how = new Map(took.all.map((t) => [t.fact.task.id, `${t.atMost ? "At most " : ""}${lengthWords(t.ms)}`])), note = (t: Task): string => how.get(t.id) ?? "";
  const mostly = took.atMost > 0 && took.atMost * 2 >= took.all.length;
  return (
    <Chart id="took" title="How long tasks take" hint={`Finished in ${rangeWords(i.range)}`}
      side={<Segmented<TookFrom> kind="choice" label="Count from" value={from} onChange={onFrom} items={[{ value: "start", label: "From start" }, { value: "added", label: "From added" }]} />}>
      {took.half === null ? <p class="ins-none">{from === "start" ? "No finished task was seen from its start yet. Move one out of the first column and on to done, and it counts here." : "Nothing was finished in this time."}</p> : <>
        <div class="ins-figs">
          <p><b>{mostly ? "At most " : ""}{lengthWords(took.half)}</b><span class="muted">Half of {tasksWord(took.all.length)} took this long or less</span></p>
          {took.most !== null && <p><b>{mostly ? "At most " : ""}{lengthWords(took.most)}</b><span class="muted">Nine in ten took this long or less</span></p>}
        </div>
        <ul ref={rows} class="ins-rows" onKeyDown={rove} aria-label="Finished tasks by how long they took">
          {took.steps.map((s) => {
            const about = s.took.filter((t) => t.atMost).length, sure = s.took.length - about;
            return <li key={s.label}>
              <button type="button" class="ins-row" disabled={!s.took.length} onClick={() => show({ title: s.label, sub: from === "start" ? "From start to done" : "From added to done", groups: [{ tasks: s.took.map((t) => t.fact.task) }], note })}>
                <span class="ins-row-name">{s.label}</span>
                <span class="ins-track" aria-hidden="true">{sure > 0 && <i data-mark="done" style={{ width: `${(sure / most) * 100}%` }} />}{about > 0 && <i data-mark="about" style={{ width: `${(about / most) * 100}%` }} />}</span>
                <span class="ins-num"><b class="num">{s.took.length}</b></span>
              </button>
            </li>;
          })}
        </ul>
      </>}
      {took.half !== null && took.atMost > 0 && <p class="ins-note"><i data-mark="about" aria-hidden="true" /> {tasksWord(took.atMost)} finished before counting began took this long at most.</p>}
      {left && <p class="ins-note"><button type="button" class="ins-link" onClick={() => show({ title: "Left out", sub: "Finished, but the time from start to done is not known", groups: [{ name: "Started before counting began, or not seen", tasks: took.unknown.map((f) => f.task) }, { name: "Went straight to done", tasks: took.straight.map((f) => f.task) }] })}>{left}</button></p>}
    </Chart>
  );
}

function Oldest({ i, columnName, show, onOpen }: { i: Insights; columnName: (id: string) => string; show: Show; onOpen: (t: Task) => void }) {
  const rows = useRef<HTMLUListElement>(null), rove = useRove(rows), first = i.pile.days.length > 1 ? OLDEST : OLDEST_AT_FIRST, most = Math.max(1, i.aged[0]?.ms ?? 1), ages = new Map(i.aged.map((a) => [a.task.id, `Added ${lengthWords(a.ms)} ago`]));
  return (
    <Chart id="old" title="Oldest open tasks" hint="Since they were added"
      side={i.aged.length > first ? <Button size="sm" kind="ghost" onClick={() => show({ title: "Open tasks", sub: "Oldest first", groups: [{ tasks: i.aged.map((a) => a.task) }], note: (t) => ages.get(t.id) ?? "" })}>See all {i.aged.length}</Button> : undefined}>
      {i.aged.length === 0 ? <p class="ins-none">Nothing is open. Everything shown here is finished.</p>
        : <ul ref={rows} class="ins-old" onKeyDown={rove} aria-label="Oldest open tasks">
          {i.aged.slice(0, first).map((a) => <li key={a.task.id}>
            <button type="button" class="ins-old-row" onClick={() => onOpen(a.task)}>
              <span class="ins-old-title ell">{a.task.title}</span>
              <span class="ins-old-age num">{lengthWords(a.ms)}</span>
              <span class="ins-old-meta muted ell">{[columnName(a.task.column), assigneeKind(a.task) ? assigneeName(a.task) : "Unassigned"].join(" · ")}</span>
              <span class="ins-old-still muted">{a.still >= 7 * 86_400_000 ? `No change for ${lengthWords(a.still)}` : ""}</span>
              <span class="ins-track" aria-hidden="true"><i data-mark="added" style={{ width: `${Math.max(1, (a.ms / most) * 100)}%` }} /></span>
            </button>
          </li>)}
        </ul>}
    </Chart>
  );
}

function Shares({ i, choices, onBy, show }: { i: Insights; choices: readonly RowBy[]; onBy: (id: string) => void; show: Show }) {
  const rows = useRef<HTMLUListElement>(null), rove = useRove(rows), [all, setAll] = useState(false), most = Math.max(1, ...i.shares.map((s) => s.open.length + s.finished.length));
  if (!i.by) return null;
  const list = all ? i.shares : i.shares.slice(0, SHARES), by = i.by;
  return (
    <Chart id="shares" title={`Work by ${by.name.toLowerCase()}`} hint={by.id === BY_LABEL ? "A task with two labels counts for both" : `Open now, and finished in ${rangeWords(i.range)}`}
      side={<div class="ins-side"><Key items={[{ mark: "added", name: "Open" }, { mark: "done", name: "Finished" }]} />
        {choices.length > 1 && <Select<string> ariaLabel="Show work by" value={by.id} onChange={onBy} width={150} options={choices.map((c) => ({ value: c.id, label: c.name }))} />}</div>}>
      <ul ref={rows} class="ins-rows ins-shares" onKeyDown={rove} aria-label={`Work by ${by.name.toLowerCase()}`}>
        {list.map((s) => <li key={s.lane.key}>
          <button type="button" class="ins-row" aria-label={`${s.lane.label}: ${s.open.length} open, ${s.finished.length} finished`} onClick={() => show({ title: s.lane.label, groups: [{ name: "Open", tasks: s.open }, { name: `Finished in ${rangeWords(i.range)}`, tasks: s.finished.map((f) => f.task) }] })}>
            <span class="ins-row-name"><LaneSign mark={s.lane.mark} size={20} /><span class="ell">{s.lane.label}</span></span>
            <span class="ins-track" aria-hidden="true">{s.open.length > 0 && <i data-mark="added" style={{ width: `${(s.open.length / most) * 100}%` }} />}{s.finished.length > 0 && <i data-mark="done" style={{ width: `${(s.finished.length / most) * 100}%` }} />}</span>
            <span class="ins-num ins-num-two"><span><b class="num">{s.open.length}</b> open</span><span><b class="num">{s.finished.length}</b> finished</span></span>
          </button>
        </li>)}
      </ul>
      {i.shares.length > SHARES && <Button size="sm" kind="ghost" onClick={() => setAll((v) => !v)}>{all ? "Show fewer" : `Show all ${i.shares.length}`}</Button>}
    </Chart>
  );
}

/** One figure, what it is of, and what it was before. */
function Figure({ value, name, sub, tone, onClick }: { value: ComponentChildren; name: string; sub: string; tone?: "late"; onClick?: () => void }) {
  return <li><button type="button" class="ins-fig" data-tone={tone} disabled={!onClick} onClick={onClick}><span class="ins-fig-name">{name}</span><b class="num">{value}</b><span class="ins-fig-sub muted">{sub}</span></button></li>;
}

function BehindDialog({ b, columnName, onOpen, onClose }: { b: Behind; columnName: (id: string) => string; onOpen: (t: Task) => void; onClose: () => void }) {
  const [most, setMost] = useState(LIST_STEP), groups = b.groups.filter((g) => g.tasks.length > 0), total = groups.reduce((n, g) => n + g.tasks.length, 0);
  let left = most;
  return (
    <Dialog title={b.title} sub={[b.sub, tasksWord(total)].filter(Boolean).join(" · ")} width={520} onClose={onClose} first=".ins-task">
      <div class="ins-behind">
        {groups.map((g) => {
          const shown = g.tasks.slice(0, Math.max(0, left));
          left -= shown.length;
          return shown.length > 0 && <section key={g.name ?? ""}>
            {g.name && <h3>{g.name} <span class="num muted">{g.tasks.length}</span></h3>}
            <ul>{shown.map((t) => <li key={t.id}>
              <button type="button" class="ins-task" onClick={() => onOpen(t)}>
                {assigneeKind(t) === "user" ? <Avatar name={assigneeName(t)} size={22} /> : <span class="ins-task-ic" aria-hidden="true"><Icon name={assigneeKind(t) ? "agent" : "user"} size={13} /></span>}
                <span class="ins-task-words"><span class="ins-task-title">{t.title}</span><span class="muted">{[b.then ? `Now in ${columnName(t.column)}` : columnName(t.column), assigneeKind(t) ? assigneeName(t) : "Unassigned"].join(" · ")}</span></span>
                {b.note && <span class="ins-task-note num">{b.note(t)}</span>}
              </button>
            </li>)}</ul>
          </section>;
        })}
        {total > most && <Button size="sm" kind="ghost" onClick={() => setMost((n) => n + LIST_STEP)}>Show {Math.min(LIST_STEP, total - most)} more</Button>}
      </div>
    </Dialog>
  );
}

export function InsightsView(p: InsightsProps) {
  const [chosen, setChosen] = useState<Chosen | null>(null), [behind, setBehind] = useState<Behind | null>(null), touched = useRef(false);
  useEffect(() => {
    let off = false;
    p.store.get(p.storeKey).then((raw) => { if (!off && !touched.current) setChosen(readChosen(raw)); }, () => { if (!off) setChosen({}); });
    return () => { off = true; };
  }, [p.store, p.storeKey]);
  const choose = (next: Chosen) => { touched.current = true; const all = { ...chosen, ...next }; setChosen(all); void p.store.set(p.storeKey, all).catch(() => { /* it holds until the board is closed */ }); };
  const choices = useMemo(() => p.choices.filter((c) => c.id !== BY_DUE), [p.choices]);
  const range = chosen?.range ?? "6w", by = choices.find((c) => c.id === chosen?.by) ?? choices[0];
  const board = useMemo(() => ({ columns: p.columns, doneColumn: p.doneColumn, waiting: waitingColumns(p.columns, p.doneColumn), history: p.history ?? null, now: Date.now() }), [p.columns, p.doneColumn, p.history, p.tasks]);
  const read = useMemo(() => {
    const of = (tookFrom: TookFrom) => insightsOf({ tasks: p.tasks, range, tookFrom, by, facts: board, rows: p.rows, today: p.today });
    if (chosen?.from) return of(chosen.from);
    // Until a task was seen from its start to done, the time from when it was added is what there is to show.
    const start = of("start");
    return start.all.took.half === null ? of("added") : start;
  }, [p.tasks, range, chosen?.from, by, board, p.rows, p.today]);
  if (!chosen || p.history === undefined) return <div class="ins" aria-busy="true" aria-label="Loading insights" />;
  if (p.tasks.length === 0) return <div class="ins"><div class="ins-page">{p.noMatches}</div></div>;

  const i = read.all, words = summaryOf(i), columnName = (id: string): string => p.columns.find((c) => c.id === id)?.name ?? "", { flow } = i, done = flow.finished.length + flow.about.length;
  const span = range === "1y" ? "year" : RANGES.find((r) => r.id === range)?.label ?? "", part = p.filtered ? `${p.tasks.length} of ${tasksWord(p.total)}` : "";
  const copy = async () => { if (await copyText(insightsText(i, p.title, part))) mini.ui.toast("Insights copied"); else mini.ui.toastError("The text could not be copied. Try again."); };
  const save = () => { const name = `${fileTitle(`${p.title} insights`, "Board insights")} ${dayStamp()}.csv`; if (saveCsv(name, insightsCsv(i))) mini.ui.toast(`Saved the numbers to ${name}`); else mini.ui.toastError("The file could not be saved. Try again."); };
  const tasksOf = (f: readonly Fact[]): Task[] => f.map((x) => x.task);
  return (
    <div class="ins" data-mini-region="insights" data-mini-region-label="Insights">
      <div class="ins-page">
        <header class="ins-top">
          <div class="ins-say">
            <h2 class="sr-only">Insights</h2>
            <p class="ins-first" role="status">{words.first}</p>
            {words.more && <p class="ins-more">{words.more}</p>}
            <p class="ins-basis muted">{part && `For the ${part} that the filters show. `}{basisOf(i)}</p>
          </div>
          <div class="ins-acts">
            <Segmented<RangeId> kind="choice" label="Show" value={range} onChange={(r) => choose({ range: r })} items={RANGES.map((r) => ({ value: r.id, label: r.label }))} />
            <span class="ins-out"><Button size="sm" icon="copy" onClick={() => void copy()}>Copy</Button>
            <Button size="sm" icon="download" title="Every number here as a CSV file" onClick={save}>Download</Button></span>
          </div>
        </header>
        <ul class="ins-figrow" aria-label="In short">
          <Figure name="Finished" value={done} sub={flow.finishedBefore === null ? (flow.about.length ? flow.finished.length ? `${flow.about.length} by last change` : "By the day of the last change" : `In ${rangeWords(range)}`) : `${flow.finishedBefore} in the ${span} before`}
            onClick={done ? () => setBehind({ title: "Finished", sub: `In ${rangeWords(range)}`, groups: [{ name: flow.about.length ? "Seen going to done" : undefined, tasks: tasksOf(flow.finished) }, { name: "Finished by then, on the day of the last change", tasks: tasksOf(flow.about) }] }) : undefined} />
          <Figure name="Added" value={flow.added.length} sub={`${flow.addedBefore} in the ${span} before`} onClick={flow.added.length ? () => setBehind({ title: "Added", sub: `In ${rangeWords(range)}`, groups: [{ tasks: tasksOf(flow.added) }] }) : undefined} />
          <Figure name="Open now" value={i.open} sub={`Of ${tasksWord(p.tasks.length)}`} onClick={i.open ? () => setBehind({ title: "Open now", groups: [{ tasks: i.aged.map((a) => a.task) }] }) : undefined} />
          <Figure name="Past the due date" value={i.late.length} tone={i.late.length ? "late" : undefined} sub={i.late.length ? "Still open" : "Nothing is late"} onClick={i.late.length ? () => setBehind({ title: "Past the due date", groups: [{ tasks: i.late }], note: (t) => (t.due ? `Due ${shortDay(t.due)}` : "") }) : undefined} />
        </ul>
        {p.period && <PeriodCard period={p.period.now} left={p.period.left} today={p.today} onOpen={p.onPeriod} />}
        <div class="ins-grid">
          <FlowChart i={i} show={setBehind} />
          <TookChart i={i} from={i.tookFrom} onFrom={(from) => choose({ from })} show={setBehind} />
          <PileChart i={i} show={setBehind} behind={(d) => pileTasks(read.facts, board, i.pile, d).map((g) => ({ name: g.column.name, tasks: g.tasks }))} />
          <Oldest i={i} columnName={columnName} show={setBehind} onOpen={p.onOpen} />
          <Shares i={i} choices={choices} onBy={(id) => choose({ by: id })} show={setBehind} />
        </div>
      </div>
      {behind && !p.covered && <BehindDialog b={behind} columnName={columnName} onOpen={p.onOpen} onClose={() => setBehind(null)} />}
    </div>
  );
}

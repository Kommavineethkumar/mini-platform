// Walk the board (Labs): the stand-up view over the board. It covers the board, not the task sheet, which opens above it.
// It reads the board's live tasks on every refresh and keeps its place by who is shown, never by position. It writes one
// thing, the guide chosen per person, on this device; no task is changed and nobody is told. (With Stand-up to check-in on
// too, the summary can be posted as a check-in from its own form: WalkCheckin.tsx.)
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, EmptyPanel, IconButton, Kbd, useFocusScope } from "@mini/kit";
import { dayString } from "./core";
import type { Column, Ctx, Person, Task } from "./core";
import { AssigneeMark } from "./parts";
import { LabCard } from "./LabCard";
import { WalkCheckin } from "./WalkCheckin";
import type { KvStore } from "./personal";
import { isTyping } from "./keys";
import { DEFAULT_GUIDE, GUIDES, WALK_KEY, clockWords, guideState, parseGuide, recentSince, stepStop, stopWords, summaryText, walkStops, walkSummary } from "./walk";
import type { Guide, Section, Stop, StopHead } from "./walk";

const END = "end";
/** Cards shown in a section before "Show n more". */
const SECTION_CAP = 6;
const TICK_MS = 5_000;

export interface WalkBoardProps {
  tasks: Task[]; columns: Column[]; doneColumn: string | undefined; people: Person[]; meId: string; personal: boolean;
  /** Where the board lives, in words. */
  where: string;
  /** The board's own filters are on: this view does not follow them, and says so. */
  filtering: boolean;
  /** The last refresh failed: what is shown is the last confirmed board. */
  stale: boolean;
  /** A task sheet or a dialog is above this view, and has the keyboard. */
  covered: boolean;
  store: KvStore;
  /** Stand-up to check-in is on, and this person may write here: the board that is walked, for the summary's own way to post. */
  checkin?: { ctx: Ctx; project?: string };
  onOpen: (t: Task) => void;
  onClose: () => void;
}

export function WalkBoard(p: WalkBoardProps) {
  const root = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useFocusScope(root, { onEscape: () => latest.current.close(), trap: true, first: ".wb-next" });

  // ---- the clock: time is read from the wall, so a parked pane needs no timer
  const [started] = useState(() => Date.now());
  const [now, setNow] = useState(started);
  useEffect(() => mini.activeInterval(() => setNow(Date.now()), TICK_MS), []);

  // ---- who is walked
  const known = useRef(new Map<string, StopHead>());
  const today = dayString(new Date(now));
  const since = useMemo(() => recentSince(now), [today]);
  const stops = useMemo(() => {
    const list = walkStops({ tasks: p.tasks, columns: p.columns, doneColumn: p.doneColumn, people: p.people, meId: p.meId, personal: p.personal, today, since: since.from, known: [...known.current.values()] });
    for (const s of list) known.current.set(s.key, { key: s.key, kind: s.kind, name: s.name, mark: s.mark });
    return list;
  }, [p.tasks, p.columns, p.doneColumn, p.people, p.meId, p.personal, today, since]);
  const [chosen, setChosen] = useState<string | null>(() => stops[0]?.key ?? null);
  const [away, setAway] = useState<ReadonlySet<string>>(() => new Set());
  const [marking, setMarking] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const at = chosen === END ? END : stops.find((s) => s.key === chosen)?.key ?? stops[0]?.key ?? END;
  const stop = stops.find((s) => s.key === at);
  const ended = at === END;
  // A walk opened on an empty board starts with the first person to turn up, and then stays with them.
  useEffect(() => { if (chosen === null && !ended) setChosen(at); }, [chosen, at, ended]);

  // ---- how long each person has had
  const spent = useRef({ at, since: started, by: new Map<string, number>() });
  const seen = useRef(new Set<string>());
  if (stop) seen.current.add(at);
  const [endedAt, setEndedAt] = useState<number | null>(null);
  const go = (key: string) => {
    if (key === at) return;
    const t = Date.now(), s = spent.current;
    s.by.set(s.at, (s.by.get(s.at) ?? 0) + Math.max(0, t - s.since));
    s.at = key; s.since = t;
    setNow(t);
    setEndedAt(key === END ? t : null);
    setMarking(false);
    setChosen(key);
  };
  const here = (spent.current.by.get(at) ?? 0) + Math.max(0, now - spent.current.since);
  const elapsed = Math.max(0, (endedAt ?? now) - started);

  const [guide, setGuide] = useState<Guide>(DEFAULT_GUIDE);
  const guideChosen = useRef(false);
  useEffect(() => {
    let live = true;
    p.store.get(WALK_KEY).then((raw) => { if (live && !guideChosen.current) setGuide(parseGuide(raw)); }).catch(() => { /* nothing remembered here: two minutes */ });
    return () => { live = false; };
  }, [p.store]);
  const chooseGuide = (g: Guide) => {
    guideChosen.current = true;
    setGuide(g);
    void p.store.set(WALK_KEY, { guide: g }).catch(() => { /* it still holds for this walk */ });
  };

  const nextKey = ended ? null : stepStop(stops, at, away, 1);
  const prevKey = stepStop(stops, ended ? null : at, away, -1);
  const next = () => { if (!ended) go(nextKey ?? END); };
  const previous = () => { if (prevKey) go(prevKey); };
  const toggleAway = (key: string) => setAway((cur) => { const s = new Set(cur); if (!s.delete(key)) s.add(key); return s; });
  const markAway = (key: string) => {
    const s = new Set(away).add(key);
    setAway(s);
    go(stepStop(stops, key, s, 1) ?? END);
  };

  const latest = useRef({ next, previous, close: p.onClose, covered: p.covered });
  latest.current = { next, previous, close: p.onClose, covered: p.covered };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = latest.current;
      if (k.covered || e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.isComposing) return;
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      const target = e.target as HTMLElement | null;
      if (isTyping(target) || target?.closest?.(".wb-ci")) return; // a form is not left by an arrow meant for it
      e.preventDefault();
      if (e.key === "ArrowRight") k.next(); else k.previous();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // What was pressed can go with the person it was about (Mark away, or Next at the end): focus moves on instead of
  // falling to the page. A press on something that stays keeps its focus.
  const shownStop = useRef(at);
  useEffect(() => {
    if (shownStop.current === at) return;
    shownStop.current = at;
    if (ended) heading.current?.focus({ preventScroll: true });
    else if (!p.covered && !root.current?.contains(document.activeElement)) root.current?.querySelector<HTMLElement>(".wb-next")?.focus({ preventScroll: true });
    const body = root.current?.querySelector(".wb-body");
    if (body) body.scrollTop = 0;
    root.current?.querySelector<HTMLElement>('.wb-name[aria-current="step"]')?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [at, ended]);

  const names = new Map(p.columns.map((c) => [c.id, c.name]));
  const place = stop ? stops.indexOf(stop) + 1 : 0;
  const nextName = nextKey ? stops.find((s) => s.key === nextKey)?.name : undefined;
  const timing = stop ? guideState(here, guide) : null;
  // One stop (your own board): there is nobody to go back to, count or share the time with.
  const solo = stops.length === 1;

  return (
    <section ref={root} class="tb-lab wb" role="dialog" aria-modal="true" aria-label="Walk the board" tabIndex={-1}>
      <header class="tb-lab-head">
        <h2 class="tb-lab-h">Walk the board</h2>
        <span class="tb-lab-where muted ell">{p.where}</span>
        <span class="wb-clock num" role="timer" title={`Time since this walk began: ${clockWords(elapsed)}`}>{clockWords(elapsed)}</span>
        <IconButton icon="x" label="Leave the walk" shortcut="Esc" onClick={p.onClose} />
      </header>

      {stops.length > 1 && (
        <nav class="wb-names" aria-label="People in this walk">
          {stops.map((s) => {
            const out = away.has(s.key);
            return (
              <button key={s.key} type="button" class="wb-name" aria-current={!marking && s.key === at ? "step" : undefined} aria-pressed={marking && s.kind === "person" ? out : undefined} disabled={marking && s.kind !== "person"} data-away={out ? "" : undefined}
                onClick={() => (marking ? toggleAway(s.key) : go(s.key))}>
                <span class="ell">{s.name}</span>{out && <span class="wb-away"> · away</span>}
              </button>
            );
          })}
          {!p.personal && <Button size="sm" kind="ghost" pressed={marking} onClick={() => setMarking((m) => !m)}>Mark who is away</Button>}
          {marking && <span class="wb-hint muted" role="status">Press a name to mark them away for this walk, or to bring them back.</span>}
        </nav>
      )}

      <div class="wb-body">
        {(p.filtering || p.stale) && <p class="wb-note muted">
          {p.stale && "The board could not refresh, so this is the last confirmed board. "}
          {p.filtering && "This shows every task on the board. The board's filters do not apply here."}
        </p>}
        {stop && <PersonStop key={stop.key} stop={stop} away={away.has(stop.key)} personal={p.personal} names={names} today={today} since={since.words} open={open}
          onMore={(k) => setOpen((cur) => new Set(cur).add(k))} onOpen={p.onOpen} onAway={() => markAway(stop.key)} onBack={() => toggleAway(stop.key)} />}
        {ended && <Summary stops={stops} seen={seen.current} away={away} today={today} since={since.words} elapsed={elapsed} where={p.where} heading={heading} names={names} onOpen={p.onOpen}
          checkin={p.checkin && stops.length > 0 ? <WalkCheckin {...p.checkin} walk={started} stops={stops} people={p.people} meId={p.meId} personal={p.personal} today={today} since={since.words} /> : null} />}
      </div>

      <footer class="wb-foot">
        {(!solo || ended) && <Button icon="left" disabled={!prevKey} onClick={previous}>Previous</Button>}
        {stop && <span class="wb-guide">
          {solo ? <span class="muted">Time guide</span> : <span class="muted num">{place} of {stops.length}</span>}
          {timing && <><span class="wb-bar" aria-hidden="true"><i style={{ transform: `scaleX(${timing.share})` }} /></span>{timing.share >= 1 && <span class="muted">{timing.words}</span>}</>}
          <select class="inp sm" aria-label={solo ? "Time guide" : "Guide per person"} value={String(guide)} onChange={(e) => chooseGuide(parseGuide({ guide: Number(e.currentTarget.value) }))}>
            {GUIDES.map((g) => <option key={g} value={String(g)}>{g ? `${g} min${solo ? "" : " each"}` : "No guide"}</option>)}
          </select>
        </span>}
        {ended
          ? <Button key="done" onClick={p.onClose}>Leave the walk</Button>
          : <Button key="next" kind="primary" class="wb-next" onClick={next}>{nextKey ? <span class="ell">Next: {nextName}</span> : "See the summary"} <span aria-hidden="true"><Kbd>→</Kbd></span></Button>}
      </footer>
      <div class="sr-only" aria-live="polite" aria-atomic="true">{stop ? `${stop.name}, ${place} of ${stops.length}. ${stopWords(stop)}.` : "Summary of this walk."}</div>
    </section>
  );
}

function PersonStop({ stop, away, personal, names, today, since, open, onMore, onOpen, onAway, onBack }: {
  stop: Stop; away: boolean; personal: boolean; names: Map<string, string>; today: string; since: string; open: ReadonlySet<string>;
  onMore: (key: string) => void; onOpen: (t: Task) => void; onAway: () => void; onBack: () => void;
}) {
  const sections: { id: Section; title: string; hint?: string }[] = [
    { id: "progress", title: "In progress" },
    { id: "held", title: "Blocked or overdue" },
    { id: "done", title: `Done, changed since ${since}`, hint: "Goes by the last change to a finished task, so an edit counts too." },
    { id: "next", title: "Next" },
  ];
  const shown = sections.filter((s) => stop[s.id].length > 0);
  return (
    <div class="wb-person line-in">
      <div class="wb-who">
        {stop.kind !== "unassigned" && !(personal && stop.kind === "person") && <AssigneeMark task={stop.mark} size={36} />}
        <div class="wb-who-t">
          <h3>{stop.kind === "bot" ? `Bot: ${stop.name}` : stop.name}</h3>
          <p class="muted">{away ? "Marked away for this walk. " : ""}{stopWords(stop)}</p>
        </div>
        {stop.kind === "person" && !personal && (away ? <Button size="sm" onClick={onBack}>Bring back</Button> : <Button size="sm" kind="ghost" onClick={onAway}>Mark away</Button>)}
      </div>
      {shown.length === 0
        ? <EmptyPanel size="compact" icon={null} title="Nothing to go over on this board right now." />
        : <div class="wb-secs">{shown.map((s) => {
            const key = `${stop.key} ${s.id}`;
            const list = stop[s.id];
            const cut = open.has(key) || list.length <= SECTION_CAP + 1 ? list : list.slice(0, SECTION_CAP);
            return (
              <section key={s.id} class="wb-sec" aria-label={s.title}>
                <h4>{s.title} <span class="num muted">{list.length}</span></h4>
                {s.hint && <p class="wb-sec-hint muted">{s.hint}</p>}
                <ul>{cut.map((t) => <li key={t.id}><LabCard task={t} columnName={names.get(t.column) ?? ""} today={today} finished={s.id === "done"} onOpen={onOpen} /></li>)}</ul>
                {cut.length < list.length && <Button size="sm" kind="ghost" onClick={(e) => {
                  // the button goes once everything shows: focus moves to the first card it brought
                  const cards = (e.currentTarget as HTMLElement).previousElementSibling, from = cut.length;
                  onMore(key);
                  setTimeout(() => cards?.children[from]?.querySelector("button")?.focus(), 0);
                }}>Show {list.length - cut.length} more</Button>}
              </section>
            );
          })}</div>}
    </div>
  );
}

function Summary({ stops, seen, away, today, since, elapsed, where, heading, names, onOpen, checkin }: {
  stops: Stop[]; seen: ReadonlySet<string>; away: ReadonlySet<string>; today: string; since: string; elapsed: number; where: string;
  heading: { current: HTMLHeadingElement | null }; names: Map<string, string>; onOpen: (t: Task) => void; checkin: ComponentChildren;
}) {
  const s = walkSummary(stops, seen, away, today);
  const [failed, setFailed] = useState(false);
  const text = summaryText(s, { where, elapsed, since, date: new Date().toLocaleDateString(undefined, { weekday: "short", year: "numeric", month: "short", day: "numeric" }) });
  const copy = () => {
    const no = () => setFailed(true);
    if (!navigator.clipboard?.writeText) { no(); return; }
    navigator.clipboard.writeText(text).then(() => { setFailed(false); mini.ui.toast("Summary copied"); }, no);
  };
  const facts: [string, number][] = [["In progress", s.counts.progress], ["Blocked or overdue", s.counts.held], [`Done, changed since ${since}`, s.counts.done], ["Next", s.counts.next]];
  return (
    <div class="wb-person line-in">
      <div class="wb-who">
        <div class="wb-who-t">
          <h3 ref={heading} tabIndex={-1}>Summary</h3>
          <p class="muted">{stops.length === 0 ? "There is nothing to go over on this board right now."
            : stops.length === 1 ? `This walk took ${clockWords(elapsed) === "Just started" ? "under a minute" : clockWords(elapsed)}.`
            : `${clockWords(elapsed) === "Just started" ? "Under a minute" : clockWords(elapsed)}. Went through ${s.seen.length} of ${stops.length}${s.away.length ? `. Away: ${s.away.join(", ")}` : ""}.`}</p>
        </div>
        {stops.length > 0 && <Button kind="primary" icon="copy" onClick={copy}>Copy summary</Button>}
      </div>
      {failed && <div class="wb-copy">
        <p class="wb-sec-hint" role="status">Copying is not available here. Select the text below and copy it.</p>
        <textarea class="inp notes" aria-label="Summary to copy" rows={8} readOnly value={text} onFocus={(e) => e.currentTarget.select()} />
      </div>}
      {checkin}
      {stops.length > 0 && <>
        <dl class="wb-facts">{facts.map(([k, n]) => <div key={k}><dt>{k}</dt><dd class="num">{n}</dd></div>)}</dl>
        <section class="wb-sec" aria-label="Blocked or overdue">
          <h4>Blocked or overdue</h4>
          {s.held.length === 0 ? <p class="muted wb-sec-hint">Nothing on this board is blocked or overdue.</p>
            : <ul>{s.held.map((h) => <li key={h.task.id}><p class="wb-held-who muted">{h.who}</p><LabCard task={h.task} columnName={names.get(h.task.column) ?? ""} today={today} onOpen={onOpen} /></li>)}</ul>}
        </section>
      </>}
    </div>
  );
}

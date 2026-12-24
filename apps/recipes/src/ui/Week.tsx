// "Your week of routines" in the Routines tab (Labs, `labsRoutineWeek`): a List / Week switch, and the week drawn from what
// the tab already holds (../week.ts). It only reads: a press opens the routine in the list, where everything is changed.
import { Button, Empty, Icon, LinkButton, Segmented } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { RefObject } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { type RunRecord, deviceTzOffset, deviceZone } from "../core";
import { type WeekDay, type WeekEntry, bandWords, clashWords, planWeek } from "../week";
import type { RoutineRow } from "./api";
import { useLab } from "./useLab";

export type RoutineView = "list" | "week";
/** Where the choice is kept: Recipes' own storage on this device. */
export const VIEW_KEY = "routines-view";

export interface RoutineWeekApi {
  on: boolean;
  view: RoutineView;
  setView: (v: RoutineView) => void;
  /** Open a routine's row, with its history, in the list. */
  openInList: (id: string) => void;
}

/** The switch's state. `open` is the row that is open in the list: when something else opens one, the list shows it. */
export function useRoutineWeek(open: string | null, setOpen: (id: string | null) => void, panel: RefObject<HTMLElement>): RoutineWeekApi {
  const on = useLab("labsRoutineWeek");
  const [view, paint] = useState<RoutineView>("list");
  const chosen = useRef(false);
  const goTo = useRef<string | null>(null);
  useEffect(() => {
    if (!on) { paint("list"); return; }
    let live = true;
    chosen.current = false;
    let kept: Promise<unknown>;
    try { kept = Promise.resolve(mini.kv.get<unknown>(VIEW_KEY)); } catch { return; }
    // A row asked for, or a choice made while this was read, wins over the remembered view.
    kept.then((v) => { if (live && v === "week" && !chosen.current) paint("week"); }).catch(() => undefined);
    return () => { live = false; };
  }, [on]);
  const setView = (v: RoutineView) => {
    chosen.current = true;
    paint(v);
    if (v === "week") setOpen(null); // so a row opened from outside later is a change, and brings the list back
    try { void Promise.resolve(mini.kv.set(VIEW_KEY, v)).catch(() => undefined); } catch { /* not kept; it still shows */ }
  };
  useEffect(() => { if (open !== null) { chosen.current = true; paint("list"); } }, [open]);
  const openInList = (id: string) => { chosen.current = true; goTo.current = id; paint("list"); setOpen(id); };
  // The row opened from the week takes the focus, so the keyboard goes on from there.
  useEffect(() => {
    if (view !== "list" || goTo.current === null || goTo.current !== open) return;
    goTo.current = null;
    const row = panel.current?.querySelector<HTMLElement>('.rc-row-open[aria-expanded="true"]');
    row?.focus();
    row?.scrollIntoView?.({ block: "nearest" });
  });
  return { on, view: on ? view : "list", setView, openInList };
}

export function RoutineViewSwitch({ week }: { week: RoutineWeekApi }) {
  return <div class="wk-switch"><Segmented<RoutineView> label="Show routines as" value={week.view} onChange={week.setView} items={[{ value: "list", label: "List" }, { value: "week", label: "Week" }]} /></div>;
}

/** The time, a minute at a time, and only while the pane is on screen. */
function useMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => { setNow(Date.now()); timer = setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50); };
    const rest = () => { if (timer !== undefined) clearTimeout(timer); timer = undefined; };
    let off: unknown;
    // Says at once whether the pane is on screen, and then each time that changes.
    try { off = mini.onActive((shown) => { rest(); if (shown) tick(); }); } catch { tick(); }
    return () => { rest(); if (typeof off === "function") (off as () => void)(); };
  }, []);
  return now;
}

const RAN: Record<RunRecord["status"], { word: string; icon: string }> = {
  waiting: { word: "Waiting for your answer", icon: "hand" },
  ok: { word: "Done", icon: "check" },
  handoff: { word: "With the agent", icon: "agent" },
  partial: { word: "Partly done", icon: "warn" },
  error: { word: "Failed", icon: "warn" },
  skipped: { word: "Skipped", icon: "minus" },
};
/** How many entries a day shows before "Show all". */
const DAY_FIRST = 8;

function Entry({ e, onOpen }: { e: WeekEntry; onOpen: (id: string) => void }) {
  const ran = e.ran ? RAN[e.ran] : undefined;
  const said = [`${e.time} ${e.label}`, e.own, ran && `${ran.word}${e.byHand ? ", run by hand" : ""}`].filter(Boolean).join(", ");
  return (
    <button type="button" class={`wk-entry${ran ? " ran" : ""}`} data-ran={e.ran} title={`${e.label}: open it in the list`} aria-label={said} onClick={() => onOpen(e.id)}>
      <span class="wk-time">{e.time}</span>
      <span class="wk-what">
        <span class="wk-name">{e.label}</span>
        {e.own && <span class="wk-sub">{e.own}</span>}
        {ran && <span class="wk-sub wk-ran"><Icon name={ran.icon} size={12} color={e.ran === "ok" ? "var(--ok-ink)" : undefined} />{ran.word}{e.byHand ? ", run by hand" : ""}</span>}
      </span>
    </button>
  );
}

function Day({ d, now, clock, onOpen }: { d: WeekDay; now: number; clock: string; onOpen: (id: string) => void }) {
  const [all, setAll] = useState(false);
  // What still comes matters more than what ran, so a long day folds its end, never the mark for now.
  const past = d.today ? d.entries.filter((e) => e.at <= now).length : 0;
  const first = Math.max(DAY_FIRST, past + 3);
  const shown = all ? d.entries : d.entries.slice(0, first);
  const quiet = !d.entries.length && !d.bands.length;
  return (
    <li class={`wk-day${d.today ? " today" : ""}`}>
      <h3 class="wk-date">{d.name}</h3>
      <div class="wk-list">
        {shown.slice(0, past).map((e) => <Entry key={`${e.id}:${e.at}:${e.ran}`} e={e} onOpen={onOpen} />)}
        {d.today && <div class="wk-now"><span>Now {clock}</span></div>}
        {shown.slice(past).map((e) => <Entry key={`${e.id}:${e.at}`} e={e} onOpen={onOpen} />)}
        {d.entries.length > first && <LinkButton tone="muted" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${d.entries.length}`}</LinkButton>}
        {quiet && <div class="wk-sub">Nothing planned</div>}
        {d.today && !quiet && past === d.entries.length && past > 0 && !d.bands.length && <div class="wk-sub">Nothing more today</div>}
        {d.bands.map((b) => (
          <button key={b.id} type="button" class={`wk-band${b.failed ? " bad" : ""}`} title={`${b.label}: open it in the list`} aria-label={`${b.label}, ${bandWords(b, d.today)}`} onClick={() => onOpen(b.id)}>
            <Icon name="refresh" size={12} /><span class="wk-what"><span class="wk-name">{b.label}</span><span class="wk-sub">{bandWords(b, d.today)}</span></span>
          </button>
        ))}
      </div>
    </li>
  );
}

export function Week({ rows, onOpen, onList, onRecipes }: { rows: RoutineRow[]; onOpen: (id: string) => void; onList: () => void; onRecipes: () => void }) {
  const now = useMinute();
  const week = useMemo(() => {
    const zone = deviceZone();
    return planWeek(rows, { ...(zone ? { zone } : {}), tz: deviceTzOffset(now) }, now);
  }, [rows, now]);
  const [more, setMore] = useState(false);
  const paused = week.paused > 0 && (
    <div class="rc-sub">{week.paused === 1 ? "1 paused routine is" : `${week.paused} paused routines are`} left out. <LinkButton size="inline" onClick={onList}>Show the list</LinkButton></div>
  );
  if (!week.on) return <Empty icon="cal" title="Nothing planned this week" sub={`${rows.length === 1 ? "Your one routine is" : `All ${rows.length} of your routines are`} paused. Resume one in the list, or make a new one from a recipe.`}
    action={<><Button kind="primary" icon="wand" onClick={onRecipes}>Browse recipes</Button> <Button icon="list" onClick={onList}>Show the list</Button></>} />;
  const clashes = more ? week.clashes : week.clashes.slice(0, 1);
  return (
    <div class="wk" data-mini-region="routine-week" data-mini-region-label="Week of routines">
      {clashes.map((c) => (
        <section key={c.routines.map((r) => r.id).join()} class="wk-clash" aria-label="Routines close together">
          <div>{clashWords(c)}</div>
          <div class="wk-acts">{c.routines.slice(0, 6).map((r) => <Button key={r.id} size="sm" onClick={() => onOpen(r.id)}>Open {r.label}</Button>)}</div>
        </section>
      ))}
      {week.clashes.length > 1 && <LinkButton tone="muted" expanded={more} onClick={() => setMore(!more)}>{more ? "Show one" : `Show ${week.clashes.length - 1} more like this`}</LinkButton>}
      <ol class="wk-days" aria-label="The next seven days">
        {week.days.map((d) => <Day key={d.start} d={d} now={now} clock={week.now} onOpen={onOpen} />)}
      </ol>
      {week.events.length > 0 && (
        <section class="wk-more" aria-label="When something happens">
          <h3 class="wk-date">When something happens</h3>
          {week.events.map((e) => (
            <button key={e.id} type="button" class="wk-band" title={`${e.label}: open it in the list`} aria-label={`${e.label}, ${e.what}`} onClick={() => onOpen(e.id)}>
              <Icon name="zap" size={12} /><span class="wk-what"><span class="wk-name">{e.label}</span><span class="wk-sub">{e.what}</span></span>
            </button>
          ))}
        </section>
      )}
      {week.patterns.length > 0 && (
        <div class="rc-sub">Only the next run shows for {week.patterns.map((p, i) => <span key={p.id}>{i > 0 ? (i === week.patterns.length - 1 ? " and " : ", ") : ""}<LinkButton size="inline" onClick={() => onOpen(p.id)}>{p.label}</LinkButton></span>)}, because {week.patterns.length === 1 ? "it follows its" : "they follow their"} own pattern.</div>
      )}
      {paused}
    </div>
  );
}

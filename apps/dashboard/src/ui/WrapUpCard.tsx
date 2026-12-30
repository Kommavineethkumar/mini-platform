// Wrap up the day (Labs, `labsWrapup`): the card that closes the day, the small lines it leaves for the next morning, and the
// folded state between them. App.tsx mounts it only while the lab is on and the dashboard is the person's own to look at. The
// words and what they rest on are in core/ (wrapup.ts, finished.ts, settle.ts, closeDay.ts). While the card is open, or the morning says what
// was carried over, and once the day is done, the suggestion shelves wait (`wrapOpen`), and while the setup checklist shows this waits: one block at a time.
import { cut } from "../core/cut";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Field, Icon, IconButton, MenuItem, MenuSep, Popover, Spinner, useListMotion } from "@mini/kit";
import { planAgain, writeCheckin } from "../core/closeDay";
import { finishedText, type FinishedLine } from "../core/finished";
import { carryDays, choiceOf, dayIn, hintWords, morningOf, pressWords, settledWords, stepsOf, undoable, type CarryDay, type Choice, type SettleItem, type Step } from "../core/settle";
import { HOURS, NOTE_MAX, buildWrap, dayFor, dayOf, hourWord, notesDue, phaseOf, type Wrap, type WrapInput, type WrapLine, type WrapNote, type WrapSource } from "../core/wrapup";
import type { OpenTarget } from "../core/types";
import type { Store } from "../store";
import { WrapUp } from "../wrapUpState";
import { audience, redact } from "./Redacted";
import { wrapOpen } from "./ctx";

const MENU_WIDTH = 220, PICK_WIDTH = 230;
/** Rows shown before "Show more": what got done, the focus time beside it, and what is still open. */
const DONE_ROWS = 6, FOCUS_ROWS = 3, OPEN_ROWS = 8, AGAIN_ROWS = 3;
const AGAIN_TITLE = "Opens Schedule's form at the same time on that day. Nothing is saved until you save it there.";
const full = (privacy: string | undefined) => redact({ kind: "list", items: [] }, privacy).level === "full";

/** Each app's part passes the same check as that app's own widget, as in Today. */
function veiled(i: WrapInput): WrapInput {
  const veil = (s: WrapSource): WrapSource => (s.installed && !full(s.privacy) ? { ...s, hidden: true } : s);
  return { ...i, runs: veil(i.runs), focus: veil(i.focus), notes: veil(i.notes), board: veil(i.board), schedule: veil(i.schedule) };
}

export function WrapUpCard({ store, setupOn, behind = false, onAsk }: { store: Store; setupOn: boolean; /** Your week in review stands above it. */ behind?: boolean; onAsk?: () => void }) {
  const wrap = useMemo(() => new WrapUp(store), [store]);
  useEffect(() => () => wrap.dispose(), [wrap]);
  const [anyway, setAnyway] = useState(false); // opened by hand while the setup checklist shows
  useEffect(() => { setAnyway(false); }, [behind]);
  void audience.value; // subscribe: `redact` reads the current audience
  const now = store.minute.value, scope = store.boardScope();
  const record = wrap.record.value;
  const seen = full("private");
  const phase = record ? phaseOf(record, now) : "not-yet";
  const waits = (setupOn || behind) && !anyway;
  const open = seen && phase === "open" && !waits;
  // The morning's line gives way to the evening's card: what is still open by then stands there again.
  const morning = record && seen && phase === "not-yet" && !setupOn ? morningOf(wrap.carried.value, wrap.morningBoard.value, now) : null;
  const carried = morning?.ids.length ? morning : null;
  // "Done for today" is no moment for a new suggestion either: the shelves stay one press away until the next day.
  const holds = open || !!carried || (seen && phase === "folded");
  useEffect(() => { wrapOpen.value = holds; return () => { wrapOpen.value = false; }; }, [holds]);
  useEffect(() => { wrap.rescope(); }, [scope, wrap]);
  const away = store.hiddenSince.value !== null;
  useEffect(() => { if (away) wrap.stale(); }, [away, wrap]);
  useEffect(() => { if (open && !away) void wrap.read(); }, [open, now, scope, wrap, away]);
  useEffect(() => { if (carried) { void wrap.readMorning(); wrap.showedMorning(carried.days); } }, [!!carried, now, wrap]);
  // Done and Open again replace the button that was pressed: the keyboard stays at the one that took its place.
  const back = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  useEffect(() => { if (pressed.current) { pressed.current = false; back.current?.querySelector<HTMLElement>(".wu-again button")?.focus(); } }, [phase]);
  if (!record || !seen) return null;
  const fold = (on: boolean) => { pressed.current = true; wrap.done(on); if (on) store.say("Folded until tomorrow."); };
  return (
    <div ref={back} class="wu" data-mini-region="wrapup" data-mini-region-label="Wrap up the day">
      <Morning store={store} wrap={wrap} now={now} carried={carried} />
      {phase === "open" && waits && <Button size="sm" kind="ghost" onClick={() => { setAnyway(true); onAsk?.(); }}>Wrap up the day</Button>}
      {open && <Card store={store} wrap={wrap} now={now} from={record.from} onDone={() => fold(true)} />}
      {phase === "folded" && !waits && (
        <div class="wu-folded"><Icon name="check" size={13} /><span>Done for today</span>
          <span class="wu-again"><Button size="sm" kind="ghost" onClick={() => fold(false)}>Open again</Button></span></div>
      )}
    </div>
  );
}

/** What the person wrote for today on an earlier evening, until it is ticked off, and in one line what they carried over to today. */
function Morning({ store, wrap, now, carried }: { store: Store; wrap: WrapUp; now: number; carried: ReturnType<typeof morningOf> }) {
  const record = wrap.record.value, last = wrap.ticked.value;
  const due: (WrapNote & { off?: boolean })[] = record ? notesDue(record, now) : [];
  if (last && now <= last.at) due.push({ ...last, off: true });
  if (!due.length && !carried) return null;
  due.sort((a, b) => a.day.localeCompare(b.day));
  return (
    <div class="wu-morning">
      {due.length > 0 && (
        <ul class="wu-notes" aria-label="What you wrote for today">
          {due.map((n) => (
            <li key={n.day} data-off={n.off ? "" : undefined}>
              <Checkbox checked={!!n.off} onChange={(v) => (v ? wrap.tick(n) : wrap.untick())} label={<><span class="wu-when">{n.off ? "Ticked off" : dayFor(n) === dayOf(now) ? "For today" : `Written ${new Date(`${n.day}T12:00`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}`}</span>
                <span class="wu-note-t" dir="auto">{n.text}</span></>} />
            </li>
          ))}
        </ul>
      )}
      {carried && (
        <div class="wu-carried" data-testid="wrapup-carried">
          <Icon name="kanban" size={14} />
          <span class="wu-carried-t">{carried.text}</span>
          <Button size="sm" kind="ghost" label={`Open the ${carried.text} on your board`} onClick={() => { store.open(carried.open); wrap.closeMorning(carried.days); }}>Open</Button>
          <IconButton icon="x" size={13} label="Dismiss" onClick={() => wrap.closeMorning(carried.days)} />
        </div>
      )}
    </div>
  );
}

/** Where a menu opens beside what was pressed: its end lines up with the button's, inside the window. */
function under(e: MouseEvent, width: number): { x: number; y: number; at: HTMLElement } {
  const at = e.currentTarget as HTMLElement, r = at.getBoundingClientRect();
  return { x: Math.max(8, r.right - width), y: r.bottom + 4, at };
}

function Card({ store, wrap, now, from, onDone }: { store: Store; wrap: WrapUp; now: number; from: number; onDone: () => void }) {
  const input = wrap.input.value, today = dayOf(now), carried = wrap.carried.value;
  // What is typed stands as typed until another window writes the same line.
  const [typed, setTyped] = useState<string | null>(null);
  const outside = wrap.outside.value;
  useEffect(() => { setTyped(null); }, [outside, today]);
  const words = typed ?? wrap.record.value?.notes.find((n) => n.day === today)?.text ?? "";
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const w = useMemo(() => (input ? buildWrap(veiled(wrap.whole(input)), now) : null), [input, carried, now, audience.value]);
  const working = wrap.working.value;
  const days = useMemo(() => carryDays(now, undefined, working), [today, working]);
  // What is left open goes to the next day they work, and so does the line they write: one day for both. It is first in the list.
  const [next] = days;
  // Their own working days are known once they were read: until then nothing already kept is moved.
  useEffect(() => { if (input) wrap.noteFor(next.day); }, [next.day, !!input]);
  const [chosen, setChosen] = useState<ReadonlyMap<string, Choice>>(() => new Map());
  const steps = w && input ? stepsOf(w.settle, chosen, days, today, input.canPick === true) : [];
  // One main button at a time: while there is something to settle, that is it.
  const settles = !!pressWords(steps, days) || !!wrap.running.value;
  const pick = (fn: () => void) => () => { setMenu(null); fn(); };
  // What is opened from here may change what stands here, so it is read again on the way back.
  const go = (t: OpenTarget) => { wrap.stale(true); store.open(t); };
  return (
    <section class="wu-card" aria-labelledby="wu-title" data-testid="wrapup" data-rest={w && !w.settle.length ? "" : undefined}>
      <div class="wu-head">
        <div class="wu-names">
          <h2 class="wu-title" id="wu-title">Wrap up the day</h2>
          <span class="wu-date">{new Date(now).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</span>
        </div>
        {wrap.busy.value && input && <span class="wu-busy" role="status"><Spinner size={10} /><span class="sr">Checking again</span></span>}
        <IconButton icon="more" label="More for Wrap up the day" haspopup="menu" expanded={!!menu} onClick={(e) => setMenu(menu ? null : under(e, MENU_WIDTH))} />
        {menu && (
          <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="More for Wrap up the day" onClose={() => setMenu(null)}>
            <MenuItem icon="refresh" onClick={pick(() => void wrap.read(true))}>Check again</MenuItem>
            <MenuSep />
            {HOURS.map((h) => <MenuItem key={h} icon="clock" check={h === from} onClick={pick(() => { wrap.from(h); if (new Date().getHours() < h) store.say(`It shows from ${hourWord(h)}.`); })}>{`Show from ${hourWord(h)}`}</MenuItem>)}
          </Popover>
        )}
      </div>
      {w && input ? (
        <div class="wu-parts">
          <Finished store={store} w={w} now={now} go={go} />
          <StillOpen store={store} go={go} wrap={wrap} w={w} team={!!wrap.whole(input).team} today={today} days={days} steps={steps} chosen={chosen} setChosen={setChosen} />
        </div>
      ) : <p class="wu-none" role="status">Reading your day…</p>}
      {w?.notes.map((n) => <p key={n} class="wu-none">{n}</p>)}
      <div class="wu-tomorrow">
        {w?.tomorrow && (
          <div class="wu-next">
            <h3 class="wu-h" id="wu-h-tomorrow">Tomorrow</h3>
            {w.tomorrow.lines.length ? <Lines lines={w.tomorrow.lines} go={go} by="wu-h-tomorrow" /> : <p class="wu-none">{w.tomorrow.empty}</p>}
          </div>
        )}
        <div class="wu-line-for">
          <Field label={`One thing for ${next.to}`} value={words} placeholder="Write one thing to start with"
            hint={`Kept on this device. It shows here from ${next.to} until you tick it off.`} onInput={(v) => { const t = cut(v, NOTE_MAX); setTyped(t); wrap.note(t, next.day); }} />
        </div>
        <span class="wu-end">
          {wrap.canCheckin.value && <Button kind="ghost" title="Open Check-ins with what you finished today picked. Nothing is posted until you post it." onClick={() => go(writeCheckin(Date.now()))}>Write a check-in</Button>}
          <span class="wu-again"><Button kind={settles ? "" : "primary"} onClick={onDone}>Done for today</Button></span>
        </span>
      </div>
    </section>
  );
}

type Go = (t: OpenTarget) => void;

function Lines({ lines, go, by }: { lines: WrapLine[]; go: Go; by: string }) {
  return (
    <ul class="wu-lines" aria-labelledby={by}>
      {lines.map((l) => (
        <li key={l.id}>
          <button type="button" class="wu-line wu-fin" onClick={() => go(l.open)}>
            <span class="li-ic"><Icon name={l.icon} size={14} /></span>
            <span class="wu-two"><span class="wu-line-t" dir="auto">{l.text}</span>{l.note && <span class="wu-when">{l.note}</span>}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** What got done, each line opening its app, and the whole list as text. */
function Finished({ store, w, now, go }: { store: Store; w: Wrap; now: number; go: Go }) {
  const [all, setAll] = useState(false);
  const lines: FinishedLine[] = all || w.finished.length <= DONE_ROWS + 1 ? w.finished : w.finished.slice(0, DONE_ROWS);
  const list = useRef<HTMLUListElement>(null);
  useListMotion(list, lines.map((l) => l.id), { layout: String(all) });
  const some = w.finished.length > 0, time = w.focused.length > 0;
  const copy = async () => {
    try { await navigator.clipboard.writeText(finishedText(w, now)); store.say(some ? "Copied what you finished today." : "Copied your focus time."); }
    catch { store.say("Copy was blocked, so nothing was copied.", "warn"); }
  };
  const press = <Button size="sm" kind="ghost" icon="copy" label={some ? "Copy what you finished today" : "Copy your focus time"} onClick={() => void copy()}>Copy</Button>;
  return (
    <div class="wu-part">
      {/* With focus time alone nothing is said about what was finished: that time is what the day has to show. */}
      {(some || !time) && <>
        <div class="wu-part-head"><h3 class="wu-h" id="wu-h-done">Finished today</h3>{some && press}</div>
        {some ? (
          <ul ref={list} class="wu-lines" aria-labelledby="wu-h-done">
            {lines.map((l) => (
              <li key={l.id} data-flip-key={l.id}>
                <button type="button" class="wu-line wu-fin" onClick={() => go(l.open)}>
                  <span class="wu-check" aria-hidden="true"><Icon name="check" size={11} /></span>
                  <span class="wu-two"><span class="wu-line-t" dir="auto">{l.text}</span>{l.note && <span class="wu-when">{l.note}</span>}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : <p class="wu-none">{w.finishedEmpty}</p>}
        {lines.length < w.finished.length && <Button size="sm" kind="ghost" onClick={() => setAll(true)}>{`Show ${w.finished.length - lines.length} more`}</Button>}
      </>}
      {time && <Focused w={w} go={go} press={some ? null : press} />}
    </div>
  );
}

/** Time focused on what is not finished, or on several things at once: how long, and no tick. */
function Focused({ w, go, press }: { w: Wrap; go: Go; press: ComponentChildren }) {
  const [all, setAll] = useState(false);
  const rows = all || w.focused.length <= FOCUS_ROWS + 1 ? w.focused : w.focused.slice(0, FOCUS_ROWS);
  return <>
    <div class="wu-part-head"><h3 class="wu-h" id="wu-h-focus">Focus time</h3>{press}</div>
    <Lines lines={rows.map((l) => ({ ...l, icon: "clock" }))} go={go} by="wu-h-focus" />
    {rows.length < w.focused.length && <Button size="sm" kind="ghost" onClick={() => setAll(true)}>{`Show ${w.focused.length - rows.length} more`}</Button>}
  </>;
}

/** The person's tasks that were for today, each with what becomes of it, one press for all of them, and one way back. */
function StillOpen({ store, go, wrap, w, team, today, days, steps, chosen, setChosen }: {
  store: Store; go: Go; wrap: WrapUp; w: Wrap; team: boolean; today: string; days: readonly CarryDay[]; steps: readonly Step[]; chosen: ReadonlyMap<string, Choice>; setChosen: (edit: (cur: ReadonlyMap<string, Choice>) => ReadonlyMap<string, Choice>) => void;
}) {
  const [all, setAll] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; at: HTMLElement; item: SettleItem } | null>(null);
  const running = wrap.running.value, told = wrap.told.value, here = dayIn(wrap.carried.value, today);
  const said = settledWords(here, days), press = pressWords(steps, days), hint = hintWords(steps, days, team);
  const rows = all || w.settle.length <= OPEN_ROWS + 1 ? w.settle : w.settle.slice(0, OPEN_ROWS), more = w.settle.length - rows.length;
  const box = useRef<HTMLDivElement>(null);
  useListMotion(box, rows.map((i) => i.id), { layout: String(all) });
  // The button that was pressed goes with what it settled: the keyboard goes on to the way back, else to what is left to do.
  const held = useRef(false);
  useEffect(() => {
    if (running || !held.current) return;
    held.current = false;
    const root = box.current, on = document.activeElement;
    if (on && on !== document.body && !root?.contains(on)) return;
    (root?.querySelector<HTMLElement>(".wu-said button") ?? root?.querySelector<HTMLElement>(".wu-settle button") ?? root?.closest(".wu-card")?.querySelector<HTMLElement>(".wu-again button"))?.focus();
    const words = [told?.text || said, ...(told?.notes ?? [])].filter(Boolean).join(" ");
    if (words) store.announce.value = words;
  }, [running]);
  /** Null: what stands for it when nothing is chosen. */
  const choose = (i: SettleItem, c: Choice | null) => setChosen((cur) => { const next = new Map(cur); if (c) next.set(i.id, c); else next.delete(i.id); return next; });
  const settle = () => { if (running) return; held.current = true; void wrap.settle(steps, today); };
  const undo = () => { if (running) return; held.current = true; setChosen(() => new Map()); void wrap.undo(today); };
  const closeMenu = (back: boolean) => { const at = menu?.at; setMenu(null); if (back) at?.focus(); };
  // Carried over, and its time today is over: Schedule can keep the same hour for it on the day it went to.
  const again = undoable(here).flatMap((m) => { const p = m.kind === "done" ? undefined : w.passed.find((x) => x.task === m.id); return p ? [{ m, p }] : []; }).slice(0, AGAIN_ROWS);
  const undone = !!here && (undoable(here).length > 0 || here.left.length > 0);
  return (
    <div class="wu-part" ref={box}>
      <div class="wu-part-head"><h3 class="wu-h" id="wu-h-open">Still open</h3>{team && w.board?.place && w.settle.length > 0 && <span class="wu-when" dir="auto">on {w.board.place}</span>}</div>
      {rows.length > 0 && (
        <ul class="wu-rows" aria-labelledby="wu-h-open">
          {rows.map((i) => <Row key={i.id} i={i} choice={choiceOf(i, chosen, days)} days={days} off={!!running} onOpen={() => go(i.open)} onChoose={(c) => choose(i, c)}
            onMenu={(e) => setMenu(menu?.item.id === i.id ? null : { ...under(e, PICK_WIDTH), item: i })} expanded={menu?.item.id === i.id} />)}
        </ul>
      )}
      {more > 0 && <Button size="sm" kind="ghost" onClick={() => setAll(true)}>{`Show ${more} more`}</Button>}
      {!w.settle.length && !w.waits.length && !undone && <p class="wu-none">{w.openEmpty}</p>}
      {running ? (
        <div class="wu-settle">
          {running.asking
            ? <><span class="wu-hint">Mini asks you first. Your answer goes in Requests.</span><Button size="sm" onClick={() => store.open({ app: "core", view: "requests" })}>Open Requests</Button><Button size="sm" kind="ghost" onClick={() => wrap.stop()}>Stop</Button></>
            : <span class="wu-hint"><Spinner size={10} /> {running.what === "undo" ? "Putting back" : "Saving"}{running.of > 1 ? ` ${Math.max(1, running.at)} of ${running.of}` : ""}</span>}
        </div>
      ) : (
        <>
          {press && <div class="wu-settle"><Button kind="primary" onClick={settle}>{press}</Button>{hint && <span class="wu-hint">{hint}</span>}</div>}
          {(undone || told?.text) && (
            <div class="wu-said" data-plain={told?.text ? "" : undefined}>
              {!told?.text && <span class="wu-check" aria-hidden="true"><Icon name="check" size={11} /></span>}
              <span>{told?.text || said}{!told?.text && !w.settle.length && !w.waits.length ? ` ${w.openEmpty}` : ""}</span>
              {undone && <Button size="sm" kind="ghost" onClick={undo}>Undo</Button>}
            </div>
          )}
          {again.length > 0 && (
            <ul class="wu-times" aria-label="Had a time today">
              {again.map(({ m, p }) => <li key={m.id}><span class="wu-hint" dir="auto">{`${m.title} had a time today.`}</span>
                <Button size="sm" kind="ghost" label={`Plan again: ${m.title}`} title={AGAIN_TITLE} onClick={() => go(planAgain(m, p, m.to, Date.now(), w.board?.project))}>Plan again</Button></li>)}
            </ul>
          )}
          {told && told.notes.length > 0 && <ul class="wu-left">{told.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
        </>
      )}
      {/* Under the button, which settles only the rows above it. */}
      {w.waits.length > 0 && <Lines lines={w.waits} go={go} by="wu-h-open" />}
      {menu && (
        <Popover x={menu.x} y={menu.y} width={PICK_WIDTH} label={`What happens to ${menu.item.title}`} onClose={() => closeMenu(false)}>
          {(menu.item.canMove ? days : []).map((d) => <MenuItem key={d.id} check={choiceOf(menu.item, chosen, days) === d.id} sub={d.sub} onClick={() => { choose(menu.item, d.id); closeMenu(true); }}>{d.label}</MenuItem>)}
          <MenuItem check={choiceOf(menu.item, chosen, days) === "leave"} onClick={() => { choose(menu.item, "leave"); closeMenu(true); }}>Leave as it is</MenuItem>
          {menu.item.passed && <><MenuSep /><MenuItem sub="in Schedule" onClick={() => { const { item } = menu; const c = choiceOf(item, chosen, days), day = days.find((d) => d.id === c) ?? days[0]; closeMenu(false); if (item.passed && day) go(planAgain(item, item.passed, day.day, Date.now(), w.board?.project)); }}>Plan again</MenuItem></>}
          {menu.item.canDone && <><MenuSep /><MenuItem check={choiceOf(menu.item, chosen, days) === "done"} onClick={() => { choose(menu.item, "done"); closeMenu(true); }}>It is done</MenuItem></>}
        </Popover>
      )}
    </div>
  );
}

function Row({ i, choice, days, off, expanded, onOpen, onChoose, onMenu }: { i: SettleItem; choice: Choice; days: readonly CarryDay[]; off: boolean; expanded: boolean; onOpen: () => void; onChoose: (c: Choice | null) => void; onMenu: (e: MouseEvent) => void }) {
  const word = choice === "done" ? "Done" : choice === "leave" ? "Leave it" : days.find((d) => d.id === choice)?.label ?? "";
  // Where nothing can be chosen (a board the person may only look at) the row only opens its task.
  const some = i.canMove || i.canDone || !!i.passed;
  return (
    <li class="wu-row" data-flip-key={i.id} data-choice={choice}>
      {i.canDone ? <Checkbox checked={choice === "done"} disabled={off} onChange={(v) => onChoose(v ? "done" : null)} label={<span class="sr">{`${i.title} is done`}</span>} /> : <span class="wu-dot" aria-hidden="true" />}
      <button type="button" class="wu-row-t" onClick={onOpen}>
        <span class="wu-title-t" dir="auto">{i.title}</span><span class="wu-when">{i.note}</span>
      </button>
      {some && (
        <button type="button" class="wu-pick" aria-haspopup="menu" aria-expanded={expanded} aria-label={`${i.title}: ${word}. Change`} disabled={off} onClick={onMenu}>
          <span>{word}</span><Icon name="down" size={11} />
        </button>
      )}
    </li>
  );
}

// Wrap up the day (Labs, `labsWrapup`): the card that closes the day, the small lines it leaves for the next morning, and the
// folded state between them. App.tsx mounts it only while the lab is on and the dashboard is the person's own to look at. The
// words and what they rest on are in core/ (wrapup.ts, finished.ts, settle.ts, closeDay.ts). While the card is open, or the morning says what
// was carried over, the suggestion shelves wait (`wrapOpen`), and while the setup checklist shows this waits: one block at a time.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Field, Icon, IconButton, MenuItem, MenuSep, Popover, Spinner, useListMotion } from "@mini/kit";
import { planAgain, writeCheckin } from "../core/closeDay";
import { dayNote, finishedText, type FinishedLine } from "../core/finished";
import { carryDays, choiceOf, dayIn, hintWords, morningOf, pressWords, settledWords, stepsOf, undoable, type CarryDay, type Choice, type SettleItem, type Step } from "../core/settle";
import { HOURS, NOTE_MAX, buildWrap, dayAfter, dayOf, hourWord, notesDue, phaseOf, type Wrap, type WrapInput, type WrapLine, type WrapNote, type WrapSource } from "../core/wrapup";
import type { OpenTarget } from "../core/types";
import type { Store } from "../store";
import { WrapUp } from "../wrapUpState";
import { audience, redact } from "./Redacted";
import { readAnswer } from "./Capture";
import { wrapAskable, wrapAsked, wrapOpen } from "./ctx";

const MENU_WIDTH = 220, PICK_WIDTH = 230;
/** Rows shown before "Show more": what got done, and what is still open. */
const DONE_ROWS = 6, OPEN_ROWS = 8, AGAIN_ROWS = 3;
const AGAIN_TITLE = "Opens Schedule's form at the same time on that day. Nothing is saved until you save it there.";
const full = (privacy: string | undefined) => redact({ kind: "list", items: [] }, privacy).level === "full";

/** Each app's part passes the same check as that app's own widget, as in Today. */
function veiled(i: WrapInput): WrapInput {
  const veil = (s: WrapSource): WrapSource => (s.installed && !full(s.privacy) ? { ...s, hidden: true } : s);
  return { ...i, runs: veil(i.runs), focus: veil(i.focus), notes: veil(i.notes), board: veil(i.board), schedule: veil(i.schedule) };
}

export function WrapUpCard({ store, setupOn }: { store: Store; setupOn: boolean }) {
  const wrap = useMemo(() => new WrapUp(store), [store]);
  const back = useRef<HTMLDivElement>(null);
  useEffect(() => () => wrap.dispose(), [wrap]);
  const [anyway, setAnyway] = useState(false); // opened by hand while the setup checklist shows
  void audience.value; // subscribe: `redact` reads the current audience
  const now = store.minute.value, scope = store.boardScope();
  const record = wrap.record.value;
  const seen = full("private");
  // Asked for early ("Wrap up the day" in the greeting): it stands until it is folded, and its hour takes over from there.
  const asked = wrapAsked.value === dayOf(now), due = record ? phaseOf(record, now) : "not-yet", phase = due === "not-yet" && asked ? "open" : due;
  const waits = setupOn && !anyway;
  const open = seen && phase === "open" && !waits;
  // The morning's line gives way to the evening's card: what is still open by then stands there again.
  const morning = record && seen && phase === "not-yet" && !setupOn ? morningOf(wrap.carried.value, wrap.morningBoard.value, now) : null;
  const carried = morning?.ids.length ? morning : null;
  const can = !!record && seen && due === "not-yet" && record.doneOn !== dayOf(now) && !asked && !setupOn && new Date(now).getHours() >= 12;
  useEffect(() => { wrapAskable.value = can; return () => { wrapAskable.value = false; }; }, [can]);
  useEffect(() => { if (asked && open) { const h = back.current?.querySelector<HTMLElement>(".wu-title"); h?.focus({ preventScroll: true }); h?.scrollIntoView?.({ block: "nearest" }); } }, [asked, open]);
  const holds = open || !!carried;
  useEffect(() => { wrapOpen.value = holds; return () => { wrapOpen.value = false; }; }, [holds]);
  useEffect(() => { wrap.rescope(); }, [scope, wrap]);
  const away = store.hiddenSince.value !== null;
  useEffect(() => { if (away) wrap.stale(); }, [away, wrap]);
  useEffect(() => { if (open && !away) void wrap.read(); }, [open, now, scope, wrap, away]);
  useEffect(() => { if (carried) { void wrap.readMorning(); wrap.showedMorning(carried.days); } }, [!!carried, now, wrap]);
  // Done and Open again replace the button that was pressed: the keyboard stays at the one that took its place.
  const pressed = useRef(false);
  useEffect(() => { if (pressed.current) { pressed.current = false; back.current?.querySelector<HTMLElement>(".wu-again button")?.focus(); } }, [phase]);
  if (!record || !seen) return null;
  const fold = (on: boolean) => { pressed.current = true; if (on) wrapAsked.value = ""; wrap.done(on); if (on) store.say("Folded until tomorrow."); };
  return (
    <div ref={back} class="wu" data-mini-region="wrapup" data-mini-region-label="Wrap up the day">
      <Morning store={store} wrap={wrap} now={now} carried={carried} />
      {phase === "open" && waits && <Button size="sm" kind="ghost" onClick={() => setAnyway(true)}>Wrap up the day</Button>}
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
  const yesterday = (day: string) => dayAfter(new Date(`${day}T12:00`).getTime()) === dayOf(now);
  return (
    <div class="wu-morning">
      {due.length > 0 && (
        <ul class="wu-notes" aria-label="What you wrote for today">
          {due.map((n) => (
            <li key={n.day} data-off={n.off ? "" : undefined}>
              <Checkbox checked={!!n.off} onChange={(v) => (v ? wrap.tick(n) : wrap.untick())} label={<><span class="wu-when">{n.off ? "Ticked off" : yesterday(n.day) ? "For today" : `Written ${new Date(`${n.day}T12:00`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}`}</span>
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
  const days = useMemo(() => carryDays(now), [today]);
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
          <h2 class="wu-title" id="wu-title" tabIndex={-1}>Wrap up the day</h2>
          <span class="wu-date">{new Date(now).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</span>
          {w?.sum && <span class="wu-sum">{w.sum}</span>}
        </div>
        {wrap.busy.value && input && <span class="wu-busy" role="status"><Spinner size={10} /><span class="sr">Checking again</span></span>}
        <IconButton icon="more" label="More for Wrap up the day" haspopup="menu" expanded={!!menu} onClick={(e) => setMenu(menu ? null : under(e, MENU_WIDTH))} />
        {menu && (
          <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="More for Wrap up the day" onClose={() => setMenu(null)}>
            <MenuItem icon="refresh" onClick={pick(() => void wrap.read(true))}>Check again</MenuItem>
            <MenuSep />
            {HOURS.map((h) => <MenuItem key={h} check={h === from} onClick={pick(() => { wrap.from(h); if (new Date().getHours() < h) store.say(`It shows from ${hourWord(h)}.`); })}>{`Show from ${hourWord(h)}`}</MenuItem>)}
          </Popover>
        )}
      </div>
      {w && input ? (
        <div class="wu-parts">
          <Finished store={store} w={w} now={now} go={go} keep={() => {
            const moved = undoable(dayIn(carried, today)).flatMap((m) => (m.kind === "done" ? [] : [m.title]));
            return dayNote({ finished: w.finished, left: [...new Set([...w.settle.map((i) => i.title), ...moved])], next: (w.tomorrow?.lines ?? []).map((l) => l.text), one: words }, now);
          }} />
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
          <Field label="One thing for tomorrow" value={words} placeholder="Write one thing to start with"
            hint="Kept on this device. It shows here from tomorrow until you tick it off." onInput={(v) => { const t = v.slice(0, NOTE_MAX); setTyped(t); wrap.note(t); }} />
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
          <button type="button" class="wu-line" onClick={() => go(l.open)}>
            <span class="li-ic"><Icon name={l.icon} size={14} /></span>
            <span class="wu-line-t" dir="auto">{l.text}</span>
            {l.note && <span class="wu-when">{l.note}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** What got done, each line opening its app, and the whole list as text. */
function Finished({ store, w, now, go, keep }: { store: Store; w: Wrap; now: number; go: Go; keep: () => { title: string; text: string } }) {
  const [all, setAll] = useState(false);
  // What was kept last: the button says so until the day says something else, so a second press makes no second note of the same.
  const [kept, setKept] = useState(""), [busy, setBusy] = useState(false);
  const said = kept !== "" && kept === keep().text;
  const toNote = async () => {
    if (busy || said) return;
    const note = keep();
    setBusy(true);
    try {
      const r = (await store.host.sendIntent?.("create.note", note)) ?? { ok: false, status: "none" }, a = readAnswer("note", r);
      if (r.ok) setKept(note.text);
      else if (r.status === "none") store.say("No app here takes notes. Copy is still there.", "warn");
      else if (r.status === "pending") store.say("Waiting for your yes in Requests.");
      else if (a.said) store.say("Couldn't keep it as a note. Copy is still there.", "warn");
    } catch { store.say("Couldn't keep it as a note. Copy is still there.", "warn"); } finally { setBusy(false); }
  };
  const lines: FinishedLine[] = all || w.finished.length <= DONE_ROWS + 1 ? w.finished : w.finished.slice(0, DONE_ROWS);
  const list = useRef<HTMLUListElement>(null);
  useListMotion(list, lines.map((l) => l.id), { layout: String(all) });
  const copy = async () => {
    try { await navigator.clipboard.writeText(finishedText(w.finished, now)); store.say("Copied what you finished today."); }
    catch { store.say("Copy was blocked, so nothing was copied.", "warn"); }
  };
  return (
    <div class="wu-part">
      <div class="wu-part-head"><h3 class="wu-h" id="wu-h-done">Finished today</h3>
        {w.finished.length > 0 && <span class="wu-do">
          <Button size="sm" kind="ghost" icon="copy" label="Copy what you finished today" onClick={() => void copy()}>Copy</Button>
          {store.host.sendIntent && <Button size="sm" kind="ghost" icon={said ? "check" : "note"} title={said ? "It is in Notes as it stands here" : "Makes a note of the day: what got done, what goes on and what comes first tomorrow"} onClick={() => void toNote()}>{said ? "Kept as a note" : "Keep as a note"}</Button>}
        </span>}</div>
      {w.finished.length ? (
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
    </div>
  );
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
  const choose = (i: SettleItem, c: Choice) => setChosen((cur) => new Map(cur).set(i.id, c));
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
      {w.waits.length > 0 && <Lines lines={w.waits} go={go} by="wu-h-open" />}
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
                <Button size="sm" kind="ghost" label={`Plan again: ${m.title}`} title={AGAIN_TITLE} onClick={() => go(planAgain(m, p, m.to, Date.now()))}>Plan again</Button></li>)}
            </ul>
          )}
          {told && told.notes.length > 0 && <ul class="wu-left">{told.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
        </>
      )}
      {menu && (
        <Popover x={menu.x} y={menu.y} width={PICK_WIDTH} label={`What happens to ${menu.item.title}`} onClose={() => closeMenu(false)}>
          {(menu.item.canMove ? days : []).map((d) => <MenuItem key={d.id} check={choiceOf(menu.item, chosen, days) === d.id} sub={d.sub} onClick={() => { choose(menu.item, d.id); closeMenu(true); }}>{d.label}</MenuItem>)}
          <MenuItem check={choiceOf(menu.item, chosen, days) === "leave"} onClick={() => { choose(menu.item, "leave"); closeMenu(true); }}>Leave as it is</MenuItem>
          {menu.item.passed && <><MenuSep /><MenuItem icon="cal" sub="in Schedule" onClick={() => { const { item } = menu; const c = choiceOf(item, chosen, days), day = days.find((d) => d.id === c) ?? days[0]; closeMenu(false); if (item.passed && day) go(planAgain(item, item.passed, day.day, Date.now())); }}>Plan again</MenuItem></>}
          {menu.item.canDone && <><MenuSep /><MenuItem check={choiceOf(menu.item, chosen, days) === "done"} onClick={() => { choose(menu.item, "done"); closeMenu(true); }}>It is done</MenuItem></>}
        </Popover>
      )}
    </div>
  );
}

function Row({ i, choice, days, off, expanded, onOpen, onChoose, onMenu }: { i: SettleItem; choice: Choice; days: readonly CarryDay[]; off: boolean; expanded: boolean; onOpen: () => void; onChoose: (c: Choice) => void; onMenu: (e: MouseEvent) => void }) {
  const word = choice === "done" ? "Done" : choice === "leave" ? "Leave it" : days.find((d) => d.id === choice)?.label ?? "";
  // Where nothing can be chosen (a board the person may only look at) the row only opens its task.
  const some = i.canMove || i.canDone || !!i.passed;
  return (
    <li class="wu-row" data-flip-key={i.id} data-choice={choice}>
      {i.canDone ? <Checkbox checked={choice === "done"} disabled={off} onChange={(v) => onChoose(v ? "done" : i.canMove ? "next" : "leave")} label={<span class="sr">{`${i.title} is done`}</span>} /> : <span class="wu-dot" aria-hidden="true" />}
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

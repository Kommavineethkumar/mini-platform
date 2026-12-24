// Change several tasks (Labs): the selection, the box on a card or a row, and the bar that says how many are selected and
// changes them one after another through the board's own saves. The board is read again before a run and before an undo, so
// what a teammate did meanwhile is left alone and named.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { mini } from "@mini/sdk";
import { SEVERAL_MAX } from "@mini/sdk/run-on-several";
import { Button, Field, Icon, IconButton, MenuItem, Popover, useWhoAway } from "@mini/kit";
import { byName, namesById } from "./boardPeople";
import { assigneeValue, dayString } from "./core";
import type { Board, BoardData, Task } from "./core";
import { awayDays, awaySub } from "./awayWords";
import { isDay } from "./plan";
import { recipesForTasks, useRecipesHere } from "./recipeThis";
import { before, changeBack, failure, mayHaveSaved, progressWords, rangeOf, resultWords, selectedWords, undoneWords, partOf, whyNot, whyNotBack, withSaved } from "./severalTasks";
import type { Change, Changed } from "./severalTasks";
import { TALK_ICON, TALK_LABEL } from "./sessionTalk";

type Kind = Change["kind"];
interface Result { text: string; notes: string[]; undo: { made: Change; changed: Changed[] } | null }
interface Run { kind: Kind | "undo"; at: number; total: number }

export interface SeveralInput {
  on: boolean;
  /** The tasks in sight, in the board's order: only these are ever selected. */
  tasks: Task[];
  /** The board read again from its source, or null when it could not be. */
  read: () => Promise<BoardData | null>;
  /** A teammate's change came in while something was being saved. */
  behind: () => boolean;
  /** Saves one change and shows it on the board. Throws when it was not saved or not confirmed. `label` is a bot's name. */
  save: (t: Task, change: Change, index?: number, label?: string | null) => Promise<Task>;
  /** A save whose answer was lost turned out to be made: `t` before it, and as the board has it now. */
  onFound: (t: Task, now: Task) => void;
  onEnd: (changed: number, failed: boolean) => void;
  say: (words: string) => void;
}
export interface Several {
  on: boolean;
  /** Cards and rows are pressed to select them: "Select tasks" in the More menu, for touch. */
  picking: boolean;
  selected: Task[];
  has: (id: string) => boolean;
  /** Puts a task in or takes it out; with `range`, everything from the last one to it. */
  pick: (t: Task, range?: boolean) => void;
  /** A press on a card or a row. True when it selected instead of opening. */
  took: (t: Task, e: MouseEvent) => boolean;
  begin: () => void;
  clear: (focus?: boolean) => void;
  run: Run | null;
  result: Result | null;
  change: (change: Change, name: string) => Promise<void>;
  undo: () => Promise<void>;
  stop: () => void;
  dismiss: () => void;
  menu: Kind | null;
  openMenu: (kind: Kind | null) => void;
}

const NONE: ReadonlySet<string> = new Set();
/** While a long run goes on, what teammates did is read in at most this often. */
const REREAD_MS = 3_000;
const UNREAD = "The board could not be read just now, so";

export function useSeveral(p: SeveralInput): Several {
  const [picked, setPicked] = useState<ReadonlySet<string>>(NONE);
  const [picking, setPicking] = useState(false);
  const [run, setRun] = useState<Run | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [menu, openMenu] = useState<Kind | null>(null);
  const last = useRef<string | null>(null);
  const running = useRef(false);
  const stopped = useRef(false);
  const now = useRef(p);
  now.current = p;
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    if (p.on) return;
    stopped.current = true; last.current = null;
    setPicked(NONE); setPicking(false); setResult(null); openMenu(null);
  }, [p.on]);
  const selected = useMemo(() => (p.on && picked.size ? p.tasks.filter((t) => picked.has(t.id)) : []), [p.on, p.tasks, picked]);
  const open = menu && p.on && selected.length > 0 && !run ? menu : null;
  useEffect(() => { if (menu && !open) openMenu(null); }, [menu, open]);

  const pick = (t: Task, range = false) => {
    if (!now.current.on || running.current) return;
    const next = new Set(selected.map((x) => x.id));
    if (range) {
      const order = [...document.querySelectorAll<HTMLElement>("[data-task]")].map((el) => el.dataset.task ?? "");
      for (const id of rangeOf(order, last.current, t.id)) next.add(id);
    } else if (!next.delete(t.id)) next.add(t.id);
    last.current = t.id;
    setPicked(next);
    const n = p.tasks.reduce((sum, x) => sum + (next.has(x.id) ? 1 : 0), 0);
    p.say(`${t.title} ${next.has(t.id) ? "selected" : "taken out"}. ${selectedWords(n)}`);
  };

  /** Goes through the steps one by one until they are done, one fails for all, or the person stops. */
  const each = async <T,>(kind: Run["kind"], steps: readonly T[], one: (step: T, board: BoardData) => Promise<{ board: BoardData; note?: string; goOn?: boolean }>): Promise<{ read: boolean; left: T[]; failed: boolean }> => {
    running.current = true; stopped.current = false;
    setResult(null); openMenu(null);
    setRun({ kind, at: 1, total: steps.length });
    let failed = false;
    try {
      let board = await now.current.read();
      if (!board) return { read: false, left: [...steps], failed };
      let readAt = Date.now();
      for (const [i, step] of steps.entries()) {
        if (stopped.current || !live.current) return { read: true, left: steps.slice(i), failed };
        setRun({ kind, at: i + 1, total: steps.length });
        if (now.current.behind() && Date.now() - readAt > REREAD_MS) { board = (await now.current.read()) ?? board; readAt = Date.now(); }
        const r = await one(step, board);
        board = r.board;
        if (r.goOn !== undefined) failed = true;
        if (r.goOn === false) return { read: true, left: steps.slice(i + 1), failed };
      }
      return { read: true, left: [], failed };
    } finally { running.current = false; }
  };
  /** After a save whose answer was lost: the board says whether it was made. Null: the board could not be read. */
  const settle = async (t: Task, what: Change): Promise<{ board: BoardData; made?: Task } | null> => {
    const board = await now.current.read();
    if (!board) return null;
    const found = board.tasks.find((x) => x.id === t.id);
    if (!found || partOf(found, what.kind) !== what.to) return { board };
    now.current.onFound(t, found);
    return { board, made: found };
  };
  const finish = (r: Result, changed: number, failed: boolean) => {
    if (!live.current) return;
    setRun(null);
    if (now.current.on) { setResult(r); now.current.say([r.text, ...r.notes.slice(0, 3)].join(" ")); }
    now.current.onEnd(changed, failed);
  };

  const change = async (what: Change, name: string) => {
    if (running.current || !p.on || !selected.length) return;
    const changed: Changed[] = [], late: Changed[] = [], notes: string[] = [];
    let same = 0, maybe = 0;
    const out = await each(what.kind, selected, async (seen, board) => {
      const cur = board.tasks.find((t) => t.id === seen.id);
      const why = whyNot(seen, cur, what, board.board);
      if (why === "same") { same++; return { board }; }
      if (why || !cur) { notes.push(why ?? ""); return { board }; }
      try {
        const saved = await now.current.save(cur, what);
        changed.push({ ...before(board.tasks, cur, board.board), stamp: saved.updatedAt });
        return { board: { ...board, tasks: withSaved(board.tasks, saved, what) } };
      } catch (e) {
        const f = failure(cur.title, e), was = before(board.tasks, cur, board.board);
        if (mayHaveSaved(e)) {
          const s = await settle(cur, what);
          if (s?.made) { changed.push({ ...was, stamp: s.made.updatedAt }); return { board: s.board }; }
          late.push({ ...was, stamp: null });
          if (!s) { maybe++; notes.push(`${f.text} It may have been changed all the same.`); return { board, goOn: false }; }
        }
        notes.push(f.text);
        return { board, goOn: f.goOn };
      }
    });
    const text = out.read ? resultWords(what, name, { done: changed.length, same, not: notes.length - maybe, maybe, left: out.left.length, stopped: stopped.current }) : `${UNREAD} nothing was changed. Try again.`;
    // One that was not there yet may still arrive, so undoing the others looks at it too.
    finish({ text, notes, undo: changed.length || maybe ? { made: what, changed: [...changed, ...late] } : null }, changed.length, out.failed);
  };

  const undo = async () => {
    const back = result?.undo;
    if (running.current || !p.on || !back) return;
    const notes: string[] = [], again: Changed[] = [], { made } = back;
    let done = 0, same = 0, maybe = 0;
    // The last one first, so every card goes back to the place it had.
    const out = await each("undo", [...back.changed].reverse(), async (c, board) => {
      const cur = board.tasks.find((t) => t.id === c.id);
      const what = changeBack(c, made.kind);
      const why = whyNotBack(c, cur, made) ?? (cur ? whyNot(cur, cur, what, board.board, true) : null);
      if (why === "same") { if (c.stamp !== null) same++; return { board }; }
      if (why || !cur) { if (why) notes.push(why); return { board }; }
      const index = made.kind === "move" ? c.index : undefined;
      try {
        const saved = await now.current.save(cur, what, index, c.assigneeLabel);
        done++;
        return { board: { ...board, tasks: withSaved(board.tasks, saved, what, index) } };
      } catch (e) {
        const f = failure(cur.title, e), s = mayHaveSaved(e) ? await settle(cur, what) : undefined;
        if (s?.made) { done++; return { board: s.board }; }
        if (!f.goOn) again.push(c);
        if (s === null) maybe++;
        notes.push(s === null ? `${f.text} It may have been put back all the same.` : f.text);
        return { board, goOn: f.goOn };
      }
    });
    const text = out.read ? undoneWords({ done, same, not: notes.length - maybe, maybe, left: out.left.length, stopped: stopped.current }) : `${UNREAD} nothing was put back. Try again.`;
    finish({ text, notes, undo: again.length + out.left.length ? { made, changed: [...again, ...out.left].reverse() } : null }, done, out.failed);
  };

  const clear = (focus = false) => {
    if (running.current) { stopped.current = true; return; }
    const at = last.current;
    last.current = null;
    setPicked(NONE); setPicking(false);
    if (selected.length) p.say("Nothing selected");
    if (focus && at) [...document.querySelectorAll<HTMLElement>("[data-task]")].find((el) => el.dataset.task === at)?.focus({ preventScroll: true });
  };
  return {
    on: p.on, picking: p.on && picking, selected, has: (id) => p.on && picked.has(id), pick,
    took: (t, e) => { if (!p.on || !(picking || e.shiftKey)) return false; pick(t, e.shiftKey); return true; },
    begin: () => setPicking(true), clear, run: p.on ? run : null, result: p.on ? result : null, change, undo,
    stop: () => { stopped.current = true; }, dismiss: () => setResult(null), menu: open, openMenu,
  };
}

/** The small box on a card or a row: there on hover, on focus, and while something is selected. */
export function PickBox({ several, task }: { several: Several; task: Task }) {
  if (!several.on) return null;
  const on = several.has(task.id);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a button takes Shift+click in every browser and leaves the board's single keys alone, which a checkbox input does not
    <button type="button" role="checkbox" aria-checked={on} aria-label={`Select ${task.title}`} class="mini-check pick" onClick={(e) => several.pick(task, e.shiftKey)}>
      <span class="box" aria-hidden="true" data-checked={on ? "" : undefined}>{on && <Icon name="check" size={11} />}</span>
    </button>
  );
}

/** The bar under the board: how many are selected and what can be done with them, then what happened. */
export function SelectBar({ several: s, board, people, meId, personal, onTalk }: {
  several: Several; board: Board; people: BoardData["people"]; meId: string; personal: boolean;
  /** Puts the selected tasks into a live session; absent without Creative. */
  onTalk?: ((tasks: Task[]) => void) | undefined;
}) {
  const root = useRef<HTMLElement>(null);
  const [at, setAt] = useState({ x: 0, y: 0 });
  const n = s.selected.length, today = dayString(new Date());
  const away = useWhoAway(mini, n > 0 && !personal ? awayDays(today) : []);
  const shown = s.on && (n > 0 || s.picking || !!s.run || !!s.result);
  // The button that was pressed is gone while the tasks are changed, and again after: focus stays with the bar.
  useEffect(() => {
    if (!s.run && !s.result) return;
    const t = window.setTimeout(() => { if (!document.activeElement || document.activeElement === document.body) root.current?.focus({ preventScroll: true }); }, 0);
    return () => window.clearTimeout(t);
  }, [!!s.run, s.result]);
  if (!shown) return null;
  const opener = (kind: Kind, label: string, icon: string) => (
    <Button size="sm" icon={icon} haspopup={kind === "due" ? "dialog" : "menu"} expanded={s.menu === kind} onClick={(e) => {
      if (e.currentTarget instanceof HTMLElement) { const r = e.currentTarget.getBoundingClientRect(); setAt({ x: Math.max(8, r.left), y: r.top - 4 }); }
      s.openMenu(s.menu === kind ? null : kind);
    }}>{label}</Button>
  );
  const names = namesById(people, meId);
  const close = () => s.openMenu(null);
  const menu = (label: string, rows: ComponentChildren) => <Popover up x={at.x} y={at.y} width={240} label={label} onClose={close}>{rows}</Popover>;
  const choose = (change: Change, name: string) => { close(); void s.change(change, name); };
  const all = (value: string | null, kind: Kind) => s.selected.every((t) => partOf(t, kind) === value);
  return (
    <section ref={root} class="sel-bar" aria-label="Selected tasks" tabIndex={-1}>
      {s.result && <div class="sel-said">
        <div class="sel-line">
          <span class="sel-words">{s.result.text}</span>
          {s.result.undo && <Button size="sm" onClick={() => void s.undo()}>Undo</Button>}
          <IconButton icon="x" label="Dismiss" size={12} onClick={s.dismiss} />
        </div>
        {s.result.notes.length > 0 && <ul class="sel-notes" aria-label="Not changed">{s.result.notes.map((w, i) => <li key={`${i} ${w}`}>{w}</li>)}</ul>}
      </div>}
      {s.run ? <div class="sel-line">
        <span class="sel-words num">{progressWords(s.run.kind, s.run.at, s.run.total)}</span>
        <span class="ms-bar" aria-hidden="true"><i style={{ transform: `scaleX(${(s.run.at - 1) / s.run.total})` }} /></span>
        <Button size="sm" onClick={s.stop}>Stop</Button>
      </div> : (n > 0 || s.picking) && <div class="sel-line">
        <span class="sel-words num">{n > 0 ? selectedWords(n) : "Press a task to select it"}</span>
        {n > 0 && <>
          {opener("move", "Move to…", "kanban")}
          {!personal && opener("hand", "Hand to…", "user")}
          {opener("due", "Due date…", "cal")}
          <RunRecipe tasks={s.selected} personal={personal} />
          {onTalk && <Button size="sm" icon={TALK_ICON} onClick={() => onTalk(s.selected)}>{TALK_LABEL}</Button>}
        </>}
        <Button size="sm" kind="ghost" onClick={() => s.clear(true)}>{n > 0 ? "Clear" : "Cancel"}</Button>
      </div>}
      {s.menu === "move" && menu("Move to", board.columns.map((c) => (
        <MenuItem key={c.id} check={all(c.id, "move")} sub={c.id === board.reviewWorkflow?.doneColumn ? "Each task needs its own review" : undefined} onClick={() => choose({ kind: "move", to: c.id }, c.name)}>{c.name}</MenuItem>
      )))}
      {s.menu === "hand" && menu("Hand to", <>
        {people.map((x) => ({ value: assigneeValue({ assignee: `user:${x.id}` as Task["assignee"], assigneeLabel: x.name }), name: names.get(x.id) ?? x.name, sub: awaySub(away, x.id, today) })).sort(byName).map((x) => (
          <MenuItem key={x.value} icon="user" sub={x.sub} check={all(x.value, "hand")} onClick={() => choose({ kind: "hand", to: x.value }, x.name)}>{x.name}</MenuItem>
        ))}
        <MenuItem icon="x" check={all("", "hand")} onClick={() => choose({ kind: "hand", to: "" }, "nobody")}>Nobody</MenuItem>
      </>)}
      {s.menu === "due" && <Popover up role="dialog" modal x={at.x} y={at.y} width={240} label="Due date" onClose={close}>
        <DueForm n={n} start={all(s.selected[0]?.due ?? null, "due") ? s.selected[0]?.due ?? "" : ""} dated={s.selected.some((t) => t.due !== null)} onSet={(to) => choose({ kind: "due", to }, "")} />
      </Popover>}
    </section>
  );
}

/** Hands the selected tasks to Recipes, while it is here (recipeThis.ts). The bar says how many beside it; past 50, the button does. */
function RunRecipe({ tasks, personal }: { tasks: Task[]; personal: boolean }) {
  const here = useRecipesHere(), go = here ? recipesForTasks(tasks, personal, mini.context?.project) : null;
  return go && <Button size="sm" icon="wand" title={go.label} onClick={go.run}>{tasks.length > SEVERAL_MAX ? go.label : "Run a recipe…"}</Button>;
}

function DueForm({ n, start, dated, onSet }: { n: number; start: string; dated: boolean; onSet: (day: string | null) => void }) {
  const [day, setDay] = useState(start);
  return (
    <form class="col-room-form" noValidate onSubmit={(e) => { e.preventDefault(); if (isDay(day)) onSet(day); }}>
      <Field label={`Due date for ${n} ${n === 1 ? "task" : "tasks"}`} type="date" value={day} onInput={setDay} />
      <div class="col-room-acts">
        {dated && <Button size="sm" kind="ghost" onClick={() => onSet(null)}>Remove the date</Button>}
        <Button size="sm" kind="primary" type="submit" disabled={!isDay(day)}>Set the date</Button>
      </div>
    </form>
  );
}

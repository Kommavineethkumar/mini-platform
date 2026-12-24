// "Send to…" in an answer's ⋯ menu: every place the answer can go, in one small panel where the menu was. Notes, a board in Canvas,
// tasks on Board, an event in Schedule, slides, or another app picked in Mini's own chooser. With words selected when the menu opened, just that part goes.
// Nothing is sent before the person presses a row, and Board makes nothing before they have seen the task, or ticked which ones.
//
// An app that is not installed, or is switched off, has no row. A run that used a private tab, ran Incognito or is walled in a Room
// sends no sources and no way back to its chat, and does not go on a board, as before (`share`, core/sendTo.ts).
import { AppIcon, Button, Checkbox, Icon, IconButton, MenuSep } from "@mini/kit";
import { sendTo } from "@mini/sdk/sendTo";
import type { IntentBack } from "@mini/types";
import { isTeamWorkspace } from "@mini/types/workspace";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { deckWorthy } from "@mini/deck/markdown";
import { BOARD_APP, SCHEDULE_APP, SEND_LIMITS, TASK_CREATE, appHere, chatBack, chatMayBeNamed, eventShare, makeTasks, taskNotes, taskShare, taskTitle, todosIn, type Todo } from "../core/sendTo";
import type { Source } from "../core/types";
import { answerBoard, sendAnswerToBoard } from "./boardFromAnswer";
import { CANVAS_APP } from "./boardModel";
import { openView, toast, toastError } from "./common";
import type { Controller } from "./controller";
import { NOTES_APP, SAVE_TO_NOTES_LABEL, openSaveToNotes, withSources } from "./notesFromChat";
import { sendAnswer } from "./sendTo";
import { answerTitle, saveAsSlides } from "./slides";
import { appIconSrc } from "./stepIcons";
import { GoesTo } from "./WorksIn";
import "./send-to.css";

export interface SendAsk {
  c: Controller;
  chat: { id: string; title: string };
  /** The answer in the chat, for the way back to it. */
  itemId: string;
  text: string;
  /** The words selected in the answer when the menu opened. */
  picked?: string;
  /** The sources that may leave with it (`keptSources`). */
  sources: readonly Source[];
  /** Whether the run may share (`runMayShare`). */
  share: boolean;
  /** The team whose workspace or project this is, by name, when it is known. */
  team?: string;
  /** Back to where the person was, when nothing was handed over. */
  stay?: () => void;
}

export interface SendRow {
  id: "notes" | "canvas" | "board" | "schedule" | "slides" | "other";
  label: string;
  /** Its name in the line under "Send to…". */
  name: string;
  note?: string;
  app?: string;
  icon: string;
  /** Sends it at once. Without it the row opens the panel's own step first. */
  run?: () => void;
}

const nTasks = (n: number) => `${n} ${n === 1 ? "task" : "tasks"}`;
const partOf = (a: SendAsk) => a.picked || a.text;
const backOf = ({ c, chat, share }: SendAsk): IntentBack | undefined => (share && c.state.conv?.id === chat.id && chatMayBeNamed(c.state.conv, c.state.runs) ? chatBack(chat.id) : undefined);
const withRead = (a: SendAsk, max?: number) => withSources(partOf(a).trim(), a.share ? a.sources : [], max);
/** Who else sees a task made here, or undefined on the person's own board. */
function whoSees({ c, team }: SendAsk): string | undefined {
  const at = c.mini.context;
  return isTeamWorkspace(at) || at?.org ? `Everyone in ${team ?? (at.project ? "this project" : "this workspace")} can see` : undefined;
}

async function plan(a: SendAsk): Promise<void> {
  const title = taskTitle(partOf(a)) || "New event";
  await sendTo(a.c.mini, eventShare(title, taskNotes((max) => withRead(a, max)), backOf(a)), a.stay);
}

/** Where this answer can go now. Worked out when the menu opens. */
export function sendRows(a: SendAsk): SendRow[] {
  const { c, chat, text, picked, sources, share } = a, part = partOf(a), rows: SendRow[] = [], actions = c.state.actions;
  // The row stays while the list of apps is not known: opening the app says it when it is not here.
  if (appHere(actions, NOTES_APP) !== false) {
    rows.push({ id: "notes", name: "Notes", label: SAVE_TO_NOTES_LABEL, note: "You choose which note", app: NOTES_APP, icon: "note", run: () => {
      const problem = openSaveToNotes(c, chat, text, picked, sources);
      if (problem) toastError(c, problem);
    } });
  }
  // Selected words have no Markdown left: each line is a point of its own.
  const stickies = share && appHere(actions, CANVAS_APP) !== false ? answerBoard(chat, picked ? picked.replace(/\n+/g, "\n\n") : text, sources) : null;
  if (stickies) rows.push({ id: "canvas", name: "Canvas", label: "Put on a board", note: sources.length ? "Its points and sources as stickies" : "Its points as stickies", app: CANVAS_APP, icon: "grid", run: () => void sendAnswerToBoard(c, stickies) });
  if (appHere(actions, BOARD_APP)) {
    const n = todosIn(text, picked).filter((t) => !t.done).length, seen = whoSees(a);
    rows.push({ id: "board", name: "Board", label: n ? `Make ${nTasks(n)}` : "Make a task", note: seen ? `${seen} ${n ? "them" : "it"}` : n ? "You choose which" : "You can change its name first", app: BOARD_APP, icon: "kanban" });
  }
  if (appHere(actions, SCHEDULE_APP)) rows.push({ id: "schedule", name: "Schedule", label: "Plan it", note: "You pick the day and time there", app: SCHEDULE_APP, icon: "cal", run: () => void plan(a) });
  if (deckWorthy(part)) rows.push({ id: "slides", name: "Slides", label: "Save as slides", note: "A PowerPoint file you can edit", icon: "present", run: () => void saveAsSlides(c, answerTitle(part) ?? (chat.title || "Answer"), part) });
  rows.push({ id: "other", name: "another app", label: "Another app…", icon: "send", run: () => void sendAnswer(c, chat, a.itemId, text, { ...(picked ? { picked } : {}), sources: share ? sources : [], named: !!backOf(a) }, a.stay) });
  return rows;
}

/** "Notes, Canvas and more": what is behind "Send to…". */
export const sendNames = (rows: readonly SendRow[]): string => `${rows.slice(0, -1).slice(0, 3).map((r) => r.name).join(", ")} and more`;

/** Up, Down, Home and End in a menu. Whether the key was one of them. */
export function moveInMenu(e: KeyboardEvent, menu: Element | null | undefined): boolean {
  const items = [...(menu?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [])], i = items.indexOf(document.activeElement as HTMLElement);
  const to = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : e.key === "ArrowDown" ? (i + 1) % items.length : e.key === "ArrowUp" ? (i <= 0 ? items.length : i) - 1 : -1;
  if (to < 0 || !items.length) return false;
  items[to]?.focus();
  return true;
}

function Row({ c, row, onPress }: { c: Controller; row: SendRow; onPress: () => void }) {
  const host = c.init?.hostUrl;
  return (
    <button type="button" role="menuitem" class="mrow ag-send-row" data-send={row.id} {...(row.run ? {} : { "aria-haspopup": "dialog" as const })} onClick={onPress}>
      {row.app && host ? <AppIcon src={appIconSrc(host, row.app)} size={16} fallback={row.icon} /> : <Icon name={row.icon} size={16} />}
      <span class="t"><span>{row.label}</span>{row.note && <span class="s">{row.note}</span>}</span>
    </button>
  );
}

export interface SendPanelProps {
  ask: SendAsk;
  rows: readonly SendRow[];
  /** Back to the ⋯ menu. */
  onBack: () => void;
  onClose: () => void;
  /** The panel changed its height. */
  onResize: () => void;
}

/** The panel. */
export function SendPanel({ ask, rows, onBack, onClose, onResize }: SendPanelProps) {
  const [step, setStep] = useState<"list" | "board">("list");
  const box = useRef<HTMLDivElement>(null), wasIn = useRef(false);
  const back = () => { if (step === "list") onBack(); else { wasIn.current = true; setStep("list"); } };
  const now = useRef(back);
  now.current = back;
  useLayoutEffect(() => {
    onResize();
    const first = step === "board" ? "input" : wasIn.current ? '[data-send="board"]' : '[role="menuitem"]';
    const el = box.current?.querySelector<HTMLInputElement | HTMLButtonElement>(first);
    el?.focus({ preventScroll: true });
    if (el instanceof HTMLInputElement && el.type === "text") el.select();
  }, [step]);
  useLayoutEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape") { e.preventDefault(); now.current(); }
      else if (moveInMenu(e, box.current?.querySelector('[role="menu"]'))) e.preventDefault();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  const board = rows.find((r) => r.id === "board"), last = rows[rows.length - 1];
  const title = step === "board" && board ? board.label : ask.picked ? "The part you selected" : "Send to";
  const press = (r: SendRow) => { if (!r.run) return setStep("board"); onClose(); r.run(); };
  return (
    <div ref={box} class="ag-send">
      <div class="ag-send-head"><IconButton icon="left" size={13} label="Back" onClick={back} /><h3>{title}</h3></div>
      <GoesTo c={ask.c} chatId={ask.chat.id} onResize={onResize} />
      {step === "board" ? <BoardStep ask={ask} onClose={onClose} onResize={onResize} /> : (
        <div class="ag-send-rows" role="menu" aria-label={ask.picked ? "Send the part you selected to" : "Send to"}>
          {rows.flatMap((r) => [...(r === last && rows.length > 1 ? [<MenuSep key="sep" />] : []), <Row key={r.id} c={ask.c} row={r} onPress={() => press(r)} />])}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Board

function BoardStep(p: { ask: SendAsk; onClose: () => void; onResize: () => void }) {
  const [todos] = useState(() => todosIn(p.ask.text, p.ask.picked));
  return todos.length ? <SeveralTasks {...p} todos={todos} /> : <OneTask {...p} />;
}

/** One task: its title to read and change, then Mini's chooser, as for every task an app sends. */
function OneTask({ ask, onClose, onResize }: { ask: SendAsk; onClose: () => void; onResize: () => void }) {
  const [title, setTitle] = useState(() => taskTitle(partOf(ask)));
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(false);
  const sending = useRef(false), live = useRef(true);
  useLayoutEffect(() => () => { live.current = false; }, []);
  useLayoutEffect(onResize, [failed]);
  const seen = whoSees(ask);
  const make = async () => {
    if (sending.current || !title.trim()) return;
    sending.current = true;
    setBusy(true); setFailed(false);
    try {
      const r = await ask.c.mini.intents.send(taskShare(title, taskNotes((max) => withRead(ask, max)), backOf(ask)));
      // Made, or waiting in Requests; Mini has said which. Closed in the chooser or refused: the title is still here to send again.
      if (live.current && (r.ok || r.status === "pending")) onClose();
    } catch {
      if (live.current) setFailed(true); else toastError(ask.c, "The task could not be sent from here. Try again.");
    }
    sending.current = false;
    if (live.current) setBusy(false);
  };
  return (
    <form class="ag-send-form" onSubmit={(e) => { e.preventDefault(); void make(); }}>
      <input type="text" class="inp" aria-label="What the task is called" value={title} maxLength={SEND_LIMITS.taskTitle} readOnly={busy} onInput={(e) => setTitle(e.currentTarget.value)} />
      <p class="muted">{ask.picked ? "The part you selected goes in its notes." : "The answer goes in its notes."}{seen ? ` ${seen} it on Board.` : ""}</p>
      {failed && <p role="alert">The task could not be sent from here. Try again.</p>}
      <div class="ag-send-acts"><Button type="submit" size="sm" kind="primary" busy={busy} disabled={!title.trim()}>Make the task</Button></div>
    </form>
  );
}

const OPEN_BOARD = "Open Board";
let offToast: (() => void) | undefined;
/** Mini's notice with a button that opens Board, at the task when there is one. Only the newest notice's button does anything. */
function toastMade(c: Controller, ids: readonly string[], left: number): void {
  const text = `${ids.length === 1 ? "Task" : nTasks(ids.length)} made on Board${left ? `. ${left} not made` : ""}`;
  offToast?.();
  try {
    offToast = c.mini.on("command", (cmd) => {
      if (cmd?.name !== "toast.action" || (cmd.args as { action?: unknown } | undefined)?.action !== OPEN_BOARD) return;
      offToast?.();
      offToast = undefined;
      openView(c, { app: BOARD_APP, view: "main", slot: "pane", ...(ids.length === 1 ? { params: { task: ids[0] } } : {}) });
    });
    c.mini.ui.toast(text, OPEN_BOARD);
  } catch { toast(c, text); }
}

/**
 * Several tasks: which ones, then one press. Board takes one thing in a hand-off, and Mini's chooser would come up for each, so these
 * are made with Board's own action, on this press alone, in the workspace and project the panel was opened in.
 */
function SeveralTasks({ ask, todos, onClose, onResize }: { ask: SendAsk; todos: readonly Todo[]; onClose: () => void; onResize: () => void }) {
  const { c } = ask, at = useRef(c.mini.context).current;
  const [on, setOn] = useState<ReadonlySet<number>>(() => new Set(todos.flatMap((t, i) => (t.done ? [] : [i]))));
  const [made, setMade] = useState<ReadonlySet<number>>(new Set());
  const [busy, setBusy] = useState<{ n: number; of: number; waits: boolean } | null>(null), [failed, setFailed] = useState("");
  const running = useRef(false), end = useRef(new AbortController()).current, ids = useRef<string[]>([]);
  // Closed in the middle of it: the one under way is let finish, and no other is begun.
  useLayoutEffect(() => () => end.abort(), []);
  useLayoutEffect(onResize, [failed, made]);
  const seen = whoSees(ask), left = todos.map((t, i) => ({ ...t, i })).filter((t) => !made.has(t.i)), picked = left.filter((t) => on.has(t.i));
  const make = async () => {
    if (running.current || !picked.length) return;
    running.current = true;
    setFailed("");
    let n = 0, waits = false;
    const step = (now: boolean) => { waits = now; if (!end.signal.aborted) setBusy({ n: n + 1, of: picked.length, waits }); };
    const r = await makeTasks(picked.map((t) => t.text), (input) => c.mini.invokeOrWait(TASK_CREATE, input, { ...(at ? { context: at } : {}), signal: end.signal, onPending: () => step(true), onAllowed: () => step(false) }), { stop: () => end.signal.aborted, step: (i) => { n = i; step(false); } });
    running.current = false;
    ids.current.push(...r.ids);
    const done = r.ids.length, all = done === picked.length;
    if (all || end.signal.aborted) {
      if (ids.current.length) toastMade(c, ids.current, picked.length - done);
      else if (r.failed) toastError(c, waits ? "No task was made: the panel was closed before you allowed it." : r.failed.why);
      if (!end.signal.aborted) onClose();
      return;
    }
    setBusy(null);
    setMade(new Set([...made, ...picked.slice(0, done).map((t) => t.i)]));
    // One that may be there already is not made again without the person ticking it.
    const doubt = r.failed?.unsure ? picked[done]?.i : undefined;
    if (doubt !== undefined) setOn(new Set([...on].filter((i) => i !== doubt)));
    setFailed([done ? `${nTasks(done)} made.` : "", r.failed?.why ?? ""].filter(Boolean).join(" "));
  };
  return (
    <form class="ag-send-form" onSubmit={(e) => { e.preventDefault(); void make(); }}>
      <ul class="ag-send-todos" aria-label="Things to do">
        {left.map((t) => (
          <li key={t.i}><Checkbox checked={on.has(t.i)} disabled={!!busy} label={t.text} {...(t.done ? { sub: "Done in the answer" } : {})}
            onChange={(v) => { const next = new Set(on); if (v) next.add(t.i); else next.delete(t.i); setOn(next); }} /></li>
        ))}
      </ul>
      {seen && <p class="muted">{seen} them on Board.</p>}
      {failed && <p role="alert">{failed}</p>}
      <div class="ag-send-acts">
        <span class="muted" role="status">{busy ? (busy.waits ? "Waiting for your OK in Requests" : `Making ${busy.n} of ${busy.of}`) : ""}</span>
        <Button type="submit" size="sm" kind="primary" busy={!!busy} disabled={!picked.length}>{picked.length ? `Make ${nTasks(picked.length)}` : "Make tasks"}</Button>
      </div>
    </form>
  );
}

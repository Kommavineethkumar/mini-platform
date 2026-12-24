// "Send to…" in an answer's ⋯ menu: every place the answer can go, in one small panel where the menu was. Notes, a board in Canvas,
// tasks on Board, an event in Schedule, slides, or another app picked in Mini's own chooser. With words selected when the menu opened,
// just that part goes. Nothing is sent before the person presses a row, and Board and Schedule open filled in: they make nothing before
// the person presses the button there, as from the row under an answer (AnswerNext.tsx).
//
// An app that is not installed, or is switched off, has no row. A run that used a private tab, ran Incognito or is walled in a Room
// sends no sources and no way back to its chat, and does not go on a board (`share`, core/sendTo.ts).
import { AppIcon, Icon, IconButton, MenuSep } from "@mini/kit";
import { sendTextRequest, sendTitle } from "@mini/sdk/sendTo";
import { isTeamWorkspace } from "@mini/types/workspace";
import { useLayoutEffect, useRef } from "preact/hooks";
import { deckWorthy } from "@mini/deck/markdown";
import { answerNext } from "../core/answerNext";
import { BOARD_APP, SCHEDULE_APP, appHere, chatMayBeNamed, todosIn } from "../core/sendTo";
import type { Source } from "../core/types";
import { answerBoard, sendAnswerToBoard } from "./boardFromAnswer";
import { CANVAS_APP } from "./boardModel";
import { openView, toastError } from "./common";
import type { Controller } from "./controller";
import { NOTES_APP, SAVE_TO_NOTES_LABEL, openSaveToNotes } from "./notesFromChat";
import { answerRequest, chatBack, questionOf, sendAnswer } from "./sendTo";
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
  run: () => void;
}

const AGENT = "dev.mini.agent";
/** Schedule keeps this much of an event's notes. */
const NOTES_CHARS = 9_500;
const named = ({ c, chat, share }: SendAsk): boolean => share && c.state.conv?.id === chat.id && chatMayBeNamed(c.state.conv, c.state.runs);
/** Who else sees a task made here, or undefined on the person's own board. */
function whoSees({ c, team }: SendAsk): string | undefined {
  const at = c.mini.context;
  return isTeamWorkspace(at) || at?.org ? `Everyone in ${team ?? (at.project ? "this project" : "this workspace")} can see` : undefined;
}

/** The words as `share.text` has them: the answer or the part selected, with its sources and the way back when they may go along. */
const wordsOf = (a: SendAsk) => answerRequest(a.chat, a.itemId, a.text, a.picked, a.share ? questionOf(a.c.state.conv, a.itemId) : undefined, a.share ? a.sources : [], named(a))?.data;

/** Board's own "Add as tasks", filled in: the things to do as a checklist, or else the words as one task. */
function toBoard(a: SendAsk, open: readonly string[]): void {
  const words = wordsOf(a);
  const data = open.length && words ? sendTextRequest({ ...words, text: open.map((t) => `- [ ] ${t}`).join("\n") })?.data : words;
  if (data) openView(a.c, { app: BOARD_APP, view: "main", slot: "pane", params: { intent: "share.text", data, from: AGENT } });
}

/** Schedule's own form, filled in. A day and time only when the answer is plainly about one (core/answerNext.ts). */
function toSchedule(a: SendAsk): void {
  const next = a.picked ? null : answerNext(a.text, Date.now()), at = next?.kind === "event" ? next : null, words = wordsOf(a);
  const data = {
    title: sendTitle(at?.title, words?.title), ...(at ? { start: at.start, ...(at.end ? { end: at.end } : {}) } : {}),
    notes: (words?.text ?? "").slice(0, NOTES_CHARS), ...(named(a) ? { back: chatBack(a.chat.id, a.itemId) } : {}),
  };
  openView(a.c, { app: SCHEDULE_APP, view: "main", slot: "pane", params: { intent: "create.event", data, from: AGENT } });
}

/** Where this answer can go now. Worked out when the menu opens. */
export function sendRows(a: SendAsk): SendRow[] {
  const { c, chat, text, picked, sources, share } = a, part = picked || text, rows: SendRow[] = [], actions = c.state.actions;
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
    const open = todosIn(text, picked).filter((t) => !t.done).map((t) => t.text), seen = whoSees(a);
    rows.push({ id: "board", name: "Board", label: open.length ? `Make ${open.length} tasks` : "Make a task", note: seen ? `${seen} ${open.length ? "them" : "it"}` : "You check it on Board first", app: BOARD_APP, icon: "kanban", run: () => toBoard(a, open) });
  }
  if (appHere(actions, SCHEDULE_APP)) rows.push({ id: "schedule", name: "Schedule", label: "Plan it", note: "You check the day and time there", app: SCHEDULE_APP, icon: "cal", run: () => toSchedule(a) });
  if (deckWorthy(part)) rows.push({ id: "slides", name: "Slides", label: "Save as slides", note: "A PowerPoint file you can edit", icon: "present", run: () => void saveAsSlides(c, answerTitle(part) ?? (chat.title || "Answer"), part) });
  rows.push({ id: "other", name: "another app", label: "Another app…", icon: "send", run: () => void sendAnswer(c, chat, a.itemId, text, { ...(picked ? { picked } : {}), sources: share ? sources : [], named: named(a) }, a.stay) });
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
    <button type="button" role="menuitem" class="mrow ag-send-row" data-send={row.id} onClick={onPress}>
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
  /** The panel is drawn: put it where it fits. */
  onResize: () => void;
}

/** The panel. */
export function SendPanel({ ask, rows, onBack, onClose, onResize }: SendPanelProps) {
  const box = useRef<HTMLDivElement>(null), now = useRef(onBack);
  now.current = onBack;
  useLayoutEffect(() => {
    onResize();
    box.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape") { e.preventDefault(); now.current(); }
      else if (moveInMenu(e, box.current?.querySelector('[role="menu"]'))) e.preventDefault();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  const last = rows[rows.length - 1];
  return (
    <div ref={box} class="ag-send">
      <div class="ag-send-head"><IconButton icon="left" size={13} label="Back" onClick={onBack} /><h3>{ask.picked ? "The part you selected" : "Send to"}</h3></div>
      <GoesTo c={ask.c} chatId={ask.chat.id} onResize={onResize} />
        <div class="ag-send-rows" role="menu" aria-label={ask.picked ? "Send the part you selected to" : "Send to"}>
          {rows.flatMap((r) => [...(r === last && rows.length > 1 ? [<MenuSep key="sep" />] : []), <Row key={r.id} c={ask.c} row={r} onPress={() => { onClose(); r.run(); }} />])}
        </div>
    </div>
  );
}

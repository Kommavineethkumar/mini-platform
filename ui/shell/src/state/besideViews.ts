// What sits beside the Agent's view (docs/CONTRACT.md § 5, `beside.list`). The person opens a chat next to a page, a note or a task and
// expects the Agent to know what is next to it, without pasting. The Agent asks the shell, which alone knows the layout, and gets
// back only the views on screen it can offer as chips: ids, titles and the page's host, never any text, address or geometry.
//  - A Browser pane gives its active tab (`toolbarStates`): a web page, not a private one, not a built-in page.
//  - A Notes pane gives the note it has open, reported by Notes itself (`beside.note {id, title}`); the shell keeps it in memory.
//  - Any other pane gives the one thing it says it has open (`beside.item`: a task, an event, a PDF, a file, an app being made), when
//    that app is the one such a thing opens in. The shell keeps it in memory too.
// A view that says nothing (Terminal, another Agent) is not offered. Only the Agent may ask, only from a view on screen.
import { effect, signal } from "@preact/signals";
import { besideItemApp, besideItemKey, besideItemLabel, type BesideItem } from "@mini/sdk/besideItem";
import type { ToolbarState } from "@mini/types/toolbar";
import { frameById, handleCentrally, onFrameReady, post } from "../frame/bridge";
import { visibleFrames } from "./frames";
import { BROWSER_APP } from "./intentTile";
import { columns, dockOf, sidePanelOf, type ViewItem } from "./layout";
import { AGENT_APP } from "./labs";
import { layout } from "./store";
import { toolbarStates } from "./toolbar";

const NOTES_APP = "dev.mini.notes";

/** A view beside the asker, as the Agent is told about it. */
export type BesideView =
  | { kind: "page"; itemId: string; tabId: string; title: string; host: string }
  | { kind: "note"; itemId: string; noteId: string; title: string }
  | { kind: "item"; itemId: string; title: string; item: BesideItem };

/** The most views one answer carries: a chat carries few chips, and a wall of panes is not a context. */
export const BESIDE_MAX = 6;
/** The longest title kept, in characters. */
export const BESIDE_TITLE_MAX = 120;

export interface BesideNote { id: string; title: string }

/** What the shell knows when it answers. */
export interface BesideWorld {
  /** Layout items in on-screen order: the columns from left to right, then the dock, then the side panel. */
  items: readonly ViewItem[];
  visible: ReadonlySet<string>;
  toolbars: Readonly<Record<string, Pick<ToolbarState, "url" | "web" | "private"> & { tabId?: string | null; title?: string }>>;
  /** The open note each Notes view last reported, by view id. */
  notes: ReadonlyMap<string, BesideNote>;
  /** The thing each other view last said it has open, by view id. */
  opened: ReadonlyMap<string, BesideItem>;
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it removes
const CONTROLS = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g;
const oneLine = (s: string, max: number) => s.replace(CONTROLS, " ").replace(/\s+/g, " ").trim().slice(0, max).trim();

/** A note report as the shell keeps it: a clean title on one line, bounded; an untitled note is named plainly. Null for no note. */
export function besideNoteOf(note: { id: string; title: string } | null): BesideNote | null {
  if (!note) return null;
  return { id: note.id, title: oneLine(note.title, BESIDE_TITLE_MAX) || "Untitled note" };
}

function hostOf(url: string): string {
  try { return new URL(url).host; } catch { return ""; }
}

/** Pure: the views beside `askerId`, in on-screen order, each note and thing once, at most `BESIDE_MAX`. */
export function viewsBeside(askerId: string, w: BesideWorld): BesideView[] {
  const out: BesideView[] = [];
  const noted = new Set<string>();
  for (const it of w.items) {
    if (out.length >= BESIDE_MAX) break;
    if (it.id === askerId || !w.visible.has(it.id)) continue;
    if (it.appId === BROWSER_APP) {
      const t = w.toolbars[it.id];
      if (!t || t.private || !t.web || !t.tabId) continue;
      const host = hostOf(t.url);
      if (!host) continue;
      out.push({ kind: "page", itemId: it.id, tabId: t.tabId, title: oneLine(t.title ?? "", BESIDE_TITLE_MAX) || host, host });
    } else if (it.appId === NOTES_APP) {
      const n = w.notes.get(it.id);
      if (!n || noted.has(n.id)) continue;
      noted.add(n.id);
      out.push({ kind: "note", itemId: it.id, noteId: n.id, title: n.title });
    } else {
      const item = w.opened.get(it.id), key = item && besideItemKey(item);
      if (!item || !key || besideItemApp(item) !== it.appId || noted.has(key)) continue;
      noted.add(key);
      out.push({ kind: "item", itemId: it.id, title: besideItemLabel(item), item });
    }
  }
  return out;
}

/** Pure: what the asker is told. Only the Agent, only from a view in the layout and on screen; anyone else gets an empty list, as if nothing sat beside it. */
export function answerBeside(asker: { appId: string; itemId: string }, w: BesideWorld): BesideView[] {
  if (asker.appId !== AGENT_APP || !w.visible.has(asker.itemId) || !w.items.some((i) => i.id === asker.itemId)) return [];
  return viewsBeside(asker.itemId, w);
}

// ---------------------------------------------------------------- the open notes and things (memory only)

/** The open note of each Notes view, by view id. Not saved: a closed window forgets it, a reopened view reports again. */
export const besideNotes = signal<ReadonlyMap<string, BesideNote>>(new Map());

/** A Notes view's report: its open note, or none. Read from Notes only; ids and titles, never the note's words. */
export function noteBeside(ctx: { appId: string; itemId: string }, msg: { note: { id: string; title: string } | null }): void {
  if (ctx.appId !== NOTES_APP) return;
  const next = new Map(besideNotes.peek());
  const n = besideNoteOf(msg.note);
  if (n) next.set(ctx.itemId, n); else next.delete(ctx.itemId);
  besideNotes.value = next;
}

/** The one thing each other view has open, by view id. Not saved, as the notes are not. */
export const besideItems = signal<ReadonlyMap<string, BesideItem>>(new Map());

function setItem(itemId: string, item: BesideItem | null): void {
  if (!item && !besideItems.peek().has(itemId)) return;
  const next = new Map(besideItems.peek());
  if (item) next.set(itemId, item); else next.delete(itemId);
  besideItems.value = next;
}

/** A view's report: what it has open, or none. An app speaks of its own things alone: Board of a task, the Reader of a PDF. Anything else is none. */
export function itemBeside(ctx: { appId: string; itemId: string }, msg: { item: BesideItem | null }): void {
  setItem(ctx.itemId, msg.item && besideItemApp(msg.item) === ctx.appId ? msg.item : null);
}

/** Forget what views that are gone had open. One that is hidden but alive keeps it: it says nothing again when it comes back. */
export function forgetGone(here: ReadonlySet<string>): void {
  const gone = [...besideItems.peek().keys()].filter((id) => !here.has(id) && !frameById(id));
  if (!gone.length) return;
  const next = new Map(besideItems.peek());
  for (const id of gone) next.delete(id);
  besideItems.value = next;
}

/** The world as it is now. */
export function besideWorldNow(): BesideWorld {
  const l = layout.peek();
  const dock = dockOf(l), side = sidePanelOf(l);
  return { items: [...columns(l), ...(dock ? [dock] : []), ...(side ? [side] : [])], visible: visibleFrames.peek(), toolbars: toolbarStates.peek(), notes: besideNotes.peek(), opened: besideItems.peek() };
}

handleCentrally("beside.list", (ctx, msg) => post(ctx, { type: "beside.list.result", re: msg.id, views: answerBeside(ctx, besideWorldNow()) }));
handleCentrally("beside.note", (ctx, msg) => noteBeside(ctx, msg));
handleCentrally("beside.item", (ctx, msg) => itemBeside(ctx, msg));
// A view that was loaded again has nothing open until it says so.
onFrameReady((ctx) => setItem(ctx.itemId, null));
effect(() => forgetGone(new Set(layout.value.items.map((i) => i.id))));

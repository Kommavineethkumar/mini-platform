// Views whose page holds changes that Mini has not stored (`unsaved`, CONTRACT § 5; docs/design/builder-saves.md), and the question
// before something ends such a page: Close and stop the app, closing its window, quitting. The page is the only place those changes are
// in. A leaf: state/store.ts, state/frames.ts and the windows' own closes all read it. Imports only the window's own line to its owner.
import { signal } from "@preact/signals";
import { postWindowOp } from "./windowOps";

/** View id → the app it shows. */
export const unsavedViews = signal<ReadonlyMap<string, string>>(new Map());

/** Answers whether that is news. The desktop is told when the first one appears and when the last one is gone: its own close button asks then. */
export function setUnsaved(id: string, on: boolean, appId = ""): boolean {
  const was = unsavedViews.peek();
  if (was.has(id) === on) return false;
  const next = new Map(was);
  if (on) next.set(id, appId); else next.delete(id);
  unsavedViews.value = next;
  if (!was.size !== !next.size) postWindowOp("unsaved", next.size > 0);
  return true;
}

/** Views in which someone is in the middle of typing (`typing`, CONTRACT § 5). A new version of the app waits for them, and nothing else does. */
export const typingViews = signal<ReadonlySet<string>>(new Set());
export function setTyping(id: string, on: boolean): void {
  if (typingViews.peek().has(id) === on) return;
  const next = new Set(typingViews.peek());
  if (on) next.add(id); else next.delete(id);
  typingViews.value = next;
}

export type EndKind = "stop" | "window" | "quit";
export interface UnsavedQuestion { title: string; body: string; confirm: string; danger: true }

const WORDS: Record<EndKind, { title: (names: string) => string; end: string; confirm: string }> = {
  stop: { title: (names) => `Stop ${names}?`, end: "If you stop it now, you lose them.", confirm: "Stop anyway" },
  window: { title: () => "Close this window?", end: "If you close the window now, you lose them.", confirm: "Close anyway" },
  quit: { title: () => "Quit Mini?", end: "If you quit now, you lose them.", confirm: "Quit anyway" },
};

/** "Site visits", "Site visits and Stock", "Site visits, Stock and Rota". */
export function andList(names: readonly string[]): string {
  const all = [...new Set(names)];
  return all.length < 2 ? (all[0] ?? "") : `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`;
}

export function unsavedQuestion(kind: EndKind, names: readonly string[]): UnsavedQuestion {
  const list = andList(names), w = WORDS[kind];
  return { title: w.title(list), body: `Your latest changes in ${list} aren't saved. ${w.end}`, confirm: w.confirm, danger: true };
}

/** Why a view does not go to another window now: it would start again there without them. */
export const unsavedStays = (names: readonly string[]) => `${andList(names)} can't move to another window yet, because your latest changes in it aren't saved.`;

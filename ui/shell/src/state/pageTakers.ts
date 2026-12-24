// Which views take a Browser tab dropped on them, and handing the pages over (CONTRACT § 5, "Pages dropped on a view"). An app
// says it with `pages.into` ("board", "note", "chat" or "dashboard"; null: nothing). While the person drags a tab, the shell draws one drop
// area over such a pane (frame/Panes.tsx), because app frames see no drag themselves; the tab's menu has the same as a row.
//
// Only the drop or the press sends anything, and only to that one view: `command pages.take { pages: [{ url, title?, tabId? }], at? }`.
// Every address goes through `sourceUrl` first. A private tab gives no page, so no area and no row are drawn for it.
import type { IconName } from "@mini/kit";
import { signal } from "@preact/signals";
import type { BrowserTabDrag } from "@mini/types";
import { PAGES_MAX, PAGES_TAKE, type PagesInto, type TakenPage } from "@mini/types/pageDrop";
import { parsePagesAnswer, parsePagesTaken, parseTakenPage } from "@mini/sdk/pages";
import { callFrame, frameById, handleCentrally } from "../frame/bridge";
import { announce } from "./announce";
import { BROWSER_APP } from "./labs";
import { columnSlots, dockOf, type ViewItem } from "./layout";
import { recordSeam } from "./seamsSession";
import { entries } from "./sidebar";
import type { SbEntry } from "./sidebarModel";
import { appById, focused, layout, maxPanes, toast } from "./store";

/** How long the app has to answer: a note or a board may still be loading. */
export const PAGES_TIMEOUT_MS = 8000;

/** What each view said it takes, by view item id. Kept in memory, and gone with the view's document. */
export const pageTakers = signal<ReadonlyMap<string, PagesInto>>(new Map());

export function takesPages(itemId: string, into: PagesInto | null): void {
  if ((pageTakers.peek().get(itemId) ?? null) === into) return;
  const next = new Map(pageTakers.peek());
  if (into) next.set(itemId, into); else next.delete(itemId);
  pageTakers.value = next;
}

handleCentrally("pages.into", (ctx, msg) => { if (ctx.appId !== BROWSER_APP) takesPages(ctx.itemId, msg.into); });

/** The words of the drop area over a pane. */
export const TAKE_WORDS: Record<PagesInto, string> = { board: "Add to this board", note: "Add to this note", chat: "Attach to this chat", dashboard: "Pin to Dashboard" };
/** The words of the row in a tab's menu, read away from the pane it names. */
export const TAKE_MENU_WORDS: Record<PagesInto, string> = { board: "Add to the open board", note: "Add to the open note", chat: "Attach to the open chat", dashboard: "Pin to the open Dashboard" };
export const TAKE_ICON: Record<PagesInto, IconName> = { board: "present", note: "note", chat: "chat", dashboard: "pin" };

// ---------------------------------------------------------------- the pages

/** The page of a tab's row, or null for a private or hidden row and for a tab with no web address. */
export function pageOfRow(e: SbEntry): TakenPage | null {
  if (e.appId !== BROWSER_APP || e.kind !== "tab" || e.private || e.redacted) return null;
  return parseTakenPage({ url: e.url, title: e.title, tabId: e.id });
}

/** The pages of a drag: every picked row of the sidebar's, else the one tab dragged from the Browser's own strip. */
export function pagesOfDrag(tab: BrowserTabDrag | null, rows: readonly SbEntry[]): TakenPage[] {
  if (rows.length) return rows.slice(0, PAGES_MAX).map(pageOfRow).filter((p): p is TakenPage => !!p);
  if (!tab) return [];
  // The strip leaves a private tab's address out of its drag. The row Mini has for it is asked too, in case an older Browser did not.
  const row = entries.peek().find((e) => e.appId === tab.appId && e.kind === "tab" && e.id === tab.tabId);
  const page = row && (row.private || row.redacted) ? null : parseTakenPage(tab);
  return page ? [page] : [];
}

/** Put them in: sends pane `item` the pages, and says so in words when it could not take them. Call only from the person's drop or press. */
export async function handPages(item: ViewItem, pages: readonly TakenPage[], from: { source?: string; at?: { x: number; y: number } } = {}): Promise<boolean> {
  const into = pageTakers.peek().get(item.id), ctx = frameById(item.id), taken = parsePagesTaken({ pages, at: from.at });
  const name = appById.peek().get(item.appId)?.manifest.name ?? "That app";
  if (!taken) return false;
  if (!into || !ctx?.ready || ctx.appId !== item.appId) { toast(`${name} is not ready. Try again in a moment.`, { icon: "warn" }); return false; }
  const got = await callFrame(ctx, PAGES_TAKE, taken, PAGES_TIMEOUT_MS);
  const answer = got.error ? { ok: false as const, reason: "" } : parsePagesAnswer(got.output);
  if (!answer.ok) { toast(answer.reason || `${name} could not take ${taken.pages.length > 1 ? "those pages" : "that page"}. Try again.`, { icon: "warn" }); return false; }
  // The board and the note say it themselves, with Undo. A chat only shows a chip.
  if (into === "chat") announce("Attached to this chat.");
  if (from.source && from.source !== item.id) recordSeam({ from: { app: BROWSER_APP, item: from.source }, to: { app: item.appId, item: item.id }, kind: "drop", content: "link" });
  return true;
}

/** A point of the window as the app in pane `itemId` counts it, for a board to put the page where it was let go. */
export function pointInView(itemId: string, x: number, y: number): { x: number; y: number } | undefined {
  const frame = [...document.querySelectorAll<HTMLIFrameElement>("iframe[data-item]")].find((f) => f.dataset.item === itemId);
  const r = frame?.getBoundingClientRect();
  if (!frame || !r || r.width <= 0 || r.height <= 0) return undefined;
  // Mini may draw its frames scaled (the interface size).
  const scale = frame.clientWidth > 0 ? r.width / frame.clientWidth : 1;
  return { x: (x - r.left) / scale, y: (y - r.top) / scale };
}

// ---------------------------------------------------------------- the menu

export interface TakerRow { item: ViewItem; into: PagesInto; words: string; icon: IconName }

/** The panes on screen a tab's menu offers to put it in: at most one of each kind and two in all, the one in front first. */
export function takersFor(e: SbEntry): TakerRow[] {
  const takers = pageTakers.value;
  if (!takers.size || !pageOfRow(e)) return [];
  const l = layout.value, front = focused.value?.id;
  const shown = [...columnSlots(l, Math.min(l.mode, maxPanes.value) as typeof l.mode), dockOf(l)].filter((i): i is ViewItem => !!i);
  const out: TakerRow[] = [];
  for (const item of [...shown].sort((a, b) => Number(b.id === front) - Number(a.id === front))) {
    const into = takers.get(item.id);
    if (into && !out.some((r) => r.into === into)) out.push({ item, into, words: TAKE_MENU_WORDS[into], icon: TAKE_ICON[into] });
  }
  return out.slice(0, 2);
}

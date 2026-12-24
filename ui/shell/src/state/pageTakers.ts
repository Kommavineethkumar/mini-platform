// Which views take a Browser tab dropped on them, and handing the pages over (CONTRACT § 5, "Pages dropped on a view"). An app
// says it with `pages.into` ("board", "note" or "chat"; null: nothing). While the person drags a tab, the shell draws one drop
// area over such a pane (frame/Panes.tsx), because app frames see no drag themselves; the tab's menu has the same as a row.
//
// Only the drop or the press sends anything, and only to that one view: `command pages.take { pages: [{ url, title?, tabId? }], at? }`.
// Every address goes through `sourceUrl` first. A private tab gives no page, so no area and no row are drawn for it.
//
// The sidebar's other rows (a note, a task, a file, a chat, a board) go the same way, as `rows: [{ app, id, kind, title }]`, to a view
// that said which apps' it takes. A private or hidden row, a run and one that only repeats a link are never offered (`canHold`).
import type { IconName } from "@mini/kit";
import { signal } from "@preact/signals";
import type { BrowserTabDrag } from "@mini/types";
import { PAGES_MAX, PAGES_TAKE, takesRowsOf, type PagesInto, type RowsInto, type TakenPage, type TakenRow } from "@mini/types/pageDrop";
import { parsePagesAnswer, parsePagesTaken, parseTakenPage, parseTakenRow } from "@mini/sdk/pages";
import { callFrame, frameById, handleCentrally } from "../frame/bridge";
import { announce } from "./announce";
import { BROWSER_APP } from "./labs";
import { columnSlots, dockOf, type ViewItem } from "./layout";
import { canHold } from "./projects";
import { recordSeam } from "./seamsSession";
import { entries, isSynthetic } from "./sidebar";
import type { SbEntry } from "./sidebarModel";
import { appById, focused, layout, maxPanes, toast } from "./store";

/** How long the app has to answer: a note or a board may still be loading. */
export const PAGES_TIMEOUT_MS = 8000;

/** What each view said it takes, by view item id. Kept in memory, and gone with the view's document. */
export const pageTakers = signal<ReadonlyMap<string, PagesInto>>(new Map());

/** Which other rows it takes, for the views that said so. */
export const rowTakers = signal<ReadonlyMap<string, RowsInto>>(new Map());

export function takesPages(itemId: string, into: PagesInto | null, rows: RowsInto | null = null): void {
  const kept = into ? rows : null;
  if (JSON.stringify(rowTakers.peek().get(itemId) ?? null) !== JSON.stringify(kept)) {
    const next = new Map(rowTakers.peek());
    if (kept) next.set(itemId, kept); else next.delete(itemId);
    rowTakers.value = next;
  }
  if ((pageTakers.peek().get(itemId) ?? null) === into) return;
  const next = new Map(pageTakers.peek());
  if (into) next.set(itemId, into); else next.delete(itemId);
  pageTakers.value = next;
}

handleCentrally("pages.into", (ctx, msg) => { if (ctx.appId !== BROWSER_APP) takesPages(ctx.itemId, msg.into, msg.rows ?? null); });

/** The words of the drop area over a pane. */
export const TAKE_WORDS: Record<PagesInto, string> = { board: "Add to this board", note: "Add to this note", chat: "Attach to this chat" };
/** The words of the row in a tab's menu, read away from the pane it names. */
export const TAKE_MENU_WORDS: Record<PagesInto, string> = { board: "Add to the open board", note: "Add to the open note", chat: "Attach to the open chat" };
export const TAKE_ICON: Record<PagesInto, IconName> = { board: "present", note: "note", chat: "chat" };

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

/** What a view gets of a row that is no Browser tab, or null for one it is never handed: private, hidden, a run, one that repeats a link. */
export function rowOf(e: SbEntry): TakenRow | null {
  return e.kind === "tab" || !canHold(e) || isSynthetic(e) ? null : parseTakenRow({ app: e.appId, id: e.id, kind: e.kind, title: e.title });
}

/** What a drag or a press hands over: pages, or other rows. */
export interface Carried { pages: TakenPage[]; rows: TakenRow[]; /** The view that shows the first of the rows. */ shownIn?: string }
export function carriedBy(tab: BrowserTabDrag | null, rows: readonly SbEntry[]): Carried {
  const others = rows.slice(0, PAGES_MAX).map(rowOf).filter((r): r is TakenRow => !!r), shownIn = others.length ? rows[0]?.ownerInstance : undefined;
  return { pages: pagesOfDrag(tab, rows), rows: others, ...(shownIn ? { shownIn } : {}) };
}
/** Whether view `itemId` takes that now: pages where it takes pages, and other rows only when it said it takes every one. Never what it shows itself. */
export function takesCarried(itemId: string, c: Carried): boolean {
  if (!pageTakers.value.has(itemId) || c.shownIn === itemId) return false;
  const wants = rowTakers.value.get(itemId);
  return (c.pages.length > 0 || c.rows.length > 0) && c.rows.every((r) => takesRowsOf(wants, r.app));
}

/** Put them in: sends pane `item` the pages, and says so in words when it could not take them. Call only from the person's drop or press. */
export const handPages = (item: ViewItem, pages: readonly TakenPage[], from: { source?: string; at?: { x: number; y: number } } = {}): Promise<boolean> => handOver(item, { pages: [...pages], rows: [] }, from);

/** The same for whatever is carried. */
export async function handOver(item: ViewItem, c: Pick<Carried, "pages" | "rows">, from: { source?: string; at?: { x: number; y: number } } = {}): Promise<boolean> {
  const into = pageTakers.peek().get(item.id), ctx = frameById(item.id), taken = parsePagesTaken({ pages: c.pages, ...(c.rows.length ? { rows: c.rows } : {}), at: from.at }), [row] = c.rows;
  const name = appById.peek().get(item.appId)?.manifest.name ?? "That app";
  if (!taken) return false;
  if (!into || !ctx?.ready || ctx.appId !== item.appId) { toast(`${name} is not ready. Try again in a moment.`, { icon: "warn" }); return false; }
  const got = await callFrame(ctx, PAGES_TAKE, taken, PAGES_TIMEOUT_MS);
  const answer = got.error ? { ok: false as const, reason: "" } : parsePagesAnswer(got.output);
  if (!answer.ok) { toast(answer.reason || `${name} could not take ${taken.pages.length > 1 ? "those pages" : row ? "that" : "that page"}. Try again.`, { icon: "warn" }); return false; }
  // The board and the note say it themselves, with Undo. A chat only shows a chip.
  if (into === "chat") announce("Attached to this chat.");
  if (from.source && from.source !== item.id) recordSeam({ from: { app: row?.app ?? BROWSER_APP, item: from.source }, to: { app: item.appId, item: item.id }, kind: "drop", content: "link" });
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

/** The panes on screen a row's menu offers to put it in: at most one of each kind and two in all, the one in front first. */
export function takersFor(e: SbEntry): TakerRow[] {
  const takers = pageTakers.value;
  if (!takers.size) return [];
  const carried = carriedBy(null, [e]);
  const l = layout.value, front = focused.value?.id;
  const shown = [...columnSlots(l, Math.min(l.mode, maxPanes.value) as typeof l.mode), dockOf(l)].filter((i): i is ViewItem => !!i);
  const out: TakerRow[] = [];
  for (const item of [...shown].sort((a, b) => Number(b.id === front) - Number(a.id === front))) {
    const into = takers.get(item.id);
    if (into && takesCarried(item.id, carried) && !out.some((r) => r.into === into)) out.push({ item, into, words: TAKE_MENU_WORDS[into], icon: TAKE_ICON[into] });
  }
  return out.slice(0, 2);
}

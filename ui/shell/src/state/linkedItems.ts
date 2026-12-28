// Linked items (docs/design/item-links.md): what the item a view shows is linked to in other apps, so that a bill, its note and its
// event lead to each other. An app says which item its view shows (`shared.linkable`); Platform tools keeps which two belong together
// and asks each app what its item is called. These links are this person's own: nothing here goes to a teammate.
import { computed, effect, signal, untracked } from "@preact/signals";
import type { Context, MiniEvent } from "@mini/types";
import { ITEMS_FIND, ITEMS_LINK, ITEMS_LINKED, ITEMS_UNLINK, LINKS_APP, parseLinkedRows, type LinkedRow } from "@mini/types/linkedItem";
import type { SharedItem } from "@mini/types/sharedItem";
import { api, explain } from "../api/client";
import { recordOfKey } from "@mini/types/recordLinks";
import { NOTES_APP } from "@mini/types/recordMentions";
import { besidesLinked, hasNotes, loadRecordNotes, notesOf, type RecordNote, wireRecordNotes } from "./recordNotes";
import { openShared, type SharedView, sharedViews, viewsOnShow } from "./sharedItems";
import { appById, eventTaps, toast } from "./store";

/** An item that can be linked, as the view that shows it named it. */
export interface Linkable extends SharedItem { appId: string; context: Context | undefined }

const said = signal<ReadonlyMap<string, Linkable>>(new Map());
/** View `itemId` said which item it shows; null for none, or when its document is gone. */
export function linkableSaid(itemId: string, item: Linkable | null): void {
  const cur = said.peek().get(itemId);
  if (item ? cur && cur.appId === item.appId && cur.key === item.key && cur.title === item.title && cur.context === item.context : !cur) return;
  const next = new Map(said.peek());
  if (item) next.set(itemId, item); else next.delete(itemId);
  said.value = next;
}
/** A shared record of an app the team made can be linked too: its app told Mini which one is open, by the name everyone there may see. */
function recordOf(v: SharedView | undefined): Linkable | null {
  if (!v || !recordOfKey(v.key) || !v.scope.account || !v.scope.workspaceId) return null;
  const { account, orgId, workspaceId, projectId } = v.scope;
  return { appId: v.appId, key: v.key, title: v.title, context: { account, ...(orgId ? { org: orgId } : {}), workspace: workspaceId, ...(projectId ? { project: projectId } : {}) } };
}
const recordsOnShow = computed((): Linkable[] => viewsOnShow.value.flatMap((v) => (said.value.has(v.itemId) ? [] : (recordOf(v) ?? []))));
/** What the view shows, when it can be linked here: the app that keeps the links must be on. */
export function linkableOf(itemId: string | undefined): Linkable | null {
  return (itemId !== undefined && appById.value.get(LINKS_APP)?.enabled && (said.value.get(itemId) ?? recordOf(sharedViews.value.get(itemId)))) || null;
}
/** Everything that is looked up now: what the views show, and what the sheet is open for. */
const lookedUp = (): Linkable[] => [...said.peek().values(), ...recordsOnShow.peek(), ...(linkedSheet.peek() ? [linkedSheet.peek() as Linkable] : [])];

/** The notes that mention a record, without those that are linked to it as well; null for any other item. `undefined`: not looked for yet. */
export function linkedNotes(v: Linkable): { notes: RecordNote[]; behind?: true; failed?: string } | null | undefined {
  if (!hasNotes(v)) return null;
  const n = notesOf(v);
  return n && { ...n, notes: besidesLinked(n.notes, linkedOf(v)?.rows ?? []) };
}

const refOf = (v: Linkable): string => JSON.stringify([v.context?.account, v.context?.org, v.context?.workspace, v.context?.project, v.appId, v.key]);

export interface LinkedState { rows: LinkedRow[]; /** Why the newest look failed, in words. */ failed?: string }
const states = signal<ReadonlyMap<string, LinkedState>>(new Map());
/** What it is linked to; undefined until it was read once. */
export const linkedOf = (v: Linkable): LinkedState | undefined => states.value.get(refOf(v));

async function call(action: string, input: Record<string, unknown>, context: Context | undefined): Promise<Record<string, unknown>> {
  const r = await api.invoke({ action, input, ...(context ? { context } : {}) });
  if (r.status === "ok") return (r.output ?? {}) as Record<string, unknown>;
  throw r.status === "denied" ? r.error : new Error("Mini waits for your answer in Requests.");
}
const named = (v: Pick<Linkable, "appId" | "key">) => ({ app: v.appId, id: v.key });

const reading = new Map<string, number>();
let turn = 0;
export async function loadLinked(v: Linkable): Promise<void> {
  const ref = refOf(v), mine = ++turn;
  reading.set(ref, mine);
  let next: LinkedState;
  try { next = { rows: parseLinkedRows((await call(ITEMS_LINKED, named(v), v.context)).linked) }; }
  catch (e) { next = { rows: untracked(() => linkedOf(v)?.rows) ?? [], failed: explain(e) }; }
  // Only the newest look counts, and only for an item that is still on screen or in the sheet.
  if (reading.get(ref) !== mine) return;
  reading.delete(ref);
  const keep = new Set(lookedUp().map(refOf));
  states.value = new Map([...states.peek(), [ref, next] as const].filter(([k]) => keep.has(k)));
}

export interface FoundItems { rows: LinkedRow[]; /** Apps that did not answer, by name: more may be there. */ silent: string[] }
/** Items by a word or two of their names, without the item itself and what it is linked to already. */
export async function findToLink(v: Linkable, query: string): Promise<FoundItems> {
  const have = new Set([`${v.appId} ${v.key}`, ...(linkedOf(v)?.rows ?? []).map((r) => `${r.app} ${r.key}`)]);
  const said = await call(ITEMS_FIND, { query, limit: 24 }, v.context);
  return {
    rows: parseLinkedRows(said.items).filter((r) => r.there && !have.has(`${r.app} ${r.key}`)),
    silent: Array.isArray(said.notAsked) ? said.notAsked.filter((n): n is string => typeof n === "string" && !!n).slice(0, 30) : [],
  };
}
const SMALL = new Set("about after before with from this that your their have will into over the and for".split(" "));
/** The word of an item's name that others about the same thing most likely have too: the longest one with a meaning of its own. */
export function wordToTry(title: string): string | null {
  const words = (title.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).filter((w) => [...w].length >= 4 && !/^\p{N}+$/u.test(w) && !SMALL.has(w.toLowerCase()));
  return words.reduce<string | null>((best, w) => (best && best.length >= w.length ? best : w), null);
}

type Undo = { action?: unknown; input?: unknown } | undefined;
/** Runs the way back an answer gave, which only ever names one of these two actions. */
function takeBack(undo: Undo, v: Linkable): (() => void) | undefined {
  const action = undo?.action;
  if ((action !== ITEMS_LINK && action !== ITEMS_UNLINK) || !undo?.input) return undefined;
  return () => void call(action, undo.input as Record<string, unknown>, v.context).then(() => loadLinked(v), (e) => { toast(explain(e), { icon: "warn" }); });
}
function told(text: string, undo: Undo, v: Linkable): void {
  const back = takeBack(undo, v);
  toast(text, { icon: "check", ...(back ? { action: "Undo", undo: true, onAction: back } : {}) });
}

/** Links two items. The words of what went wrong, or null. */
export async function linkTo(v: Linkable, to: LinkedRow): Promise<string | null> {
  if (!to.key) return "That item can’t be linked.";
  try {
    const r = await call(ITEMS_LINK, { item: named(v), to: [{ app: to.app, id: to.key }] }, v.context);
    await loadLinked(v);
    told(`Linked to ${to.title}`, r.undo as Undo, v);
    return null;
  } catch (e) { return explain(e); }
}
export async function unlink(v: Linkable, row: LinkedRow): Promise<void> {
  if (!row.id) return;
  try {
    const r = await call(ITEMS_UNLINK, { ids: [row.id] }, v.context);
    await loadLinked(v);
    told(row.title ? `No longer linked to ${row.title}` : "Link removed", r.undo as Undo, v);
  } catch (e) { toast(explain(e), { icon: "warn" }); }
}

/** Opens a linked item in its own app, which gets the key and nothing else. */
export const openLinked = (v: Linkable, row: LinkedRow): boolean => !!row.key && openShared(row.app, row.key, undefined, v.context) !== null;

/** Opens a note that mentions a record, in the place that note is in. */
export const openNote = (n: Pick<RecordNote, "key" | "context">): boolean => openShared(NOTES_APP, n.key, undefined, n.context) !== null || !!n.context;

/** The item whose linked items are on show, in the sheet at the window's edge (frame/LinkedItems.tsx). */
export const linkedSheet = signal<Linkable | null>(null);
/** Whether the sheet opens on the search. */
export const linkedAdding = signal(false);
/** `add`: go straight to the search for one more. */
export function openLinkedSheet(v: Linkable, add = false): void { linkedAdding.value = add; linkedSheet.value = v; void loadLinked(v); void loadRecordNotes(v); }
export const closeLinkedSheet = (): void => { linkedSheet.value = null; };

/** An agent, another window or this one linked something, or took a link away. */
export function linksChanged(ev: MiniEvent): boolean {
  const a = ev.type === "activity.appended" ? (ev as { activity?: { kind?: unknown; action?: unknown } }).activity : undefined;
  return a?.kind === "action.invoke" && (a.action === ITEMS_LINK || a.action === ITEMS_UNLINK);
}

/** Something was done in the app of an item that the sheet lists: it may have a new name now, or be gone. */
function itemMayHaveChanged(ev: MiniEvent): boolean {
  const v = linkedSheet.peek(), a = ev.type === "activity.appended" ? (ev as { activity?: { kind?: unknown; action?: unknown } }).activity : undefined;
  if (!v || a?.kind !== "action.invoke" || typeof a.action !== "string" || a.action.startsWith("platform.") || a.action.endsWith(".linked.items.v1")) return false;
  const ns = a.action.split(".")[0];
  return (untracked(() => linkedOf(v))?.rows ?? []).some((r) => r.app.endsWith(`.${ns}`));
}

let wired = false;
/** Idempotent. An item is looked up when a view shows it, and again when a link was made or taken away anywhere. */
export function wireLinkedItems(): void {
  if (wired) return;
  wired = true;
  wireRecordNotes(() => (appById.value.get(LINKS_APP)?.enabled ? [...recordsOnShow.value, ...(linkedSheet.value ? [linkedSheet.value] : [])] : []));
  effect(() => {
    if (!appById.value.get(LINKS_APP)?.enabled) return;
    const shown = [...said.value.values(), ...recordsOnShow.value];
    untracked(() => { for (const v of shown) if (!states.peek().has(refOf(v)) && !reading.has(refOf(v))) void loadLinked(v); });
  });
  let soon: ReturnType<typeof setTimeout> | undefined, renamed: ReturnType<typeof setTimeout> | undefined;
  eventTaps.add((ev) => {
    if (itemMayHaveChanged(ev)) {
      clearTimeout(renamed);
      renamed = setTimeout(() => { const v = linkedSheet.peek(); if (v) void loadLinked(v); }, 600);
    }
    if (!linksChanged(ev)) return;
    clearTimeout(soon);
    soon = setTimeout(() => { for (const v of new Map(lookedUp().map((x) => [refOf(x), x])).values()) void loadLinked(v); }, 150);
  });
}
export function resetLinkedForTests(): void { said.value = new Map(); states.value = new Map(); reading.clear(); linkedSheet.value = null; linkedAdding.value = false; }

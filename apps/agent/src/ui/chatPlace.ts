// Pins as places in the Agent, the view's half (core/place.ts holds the rules). The open thread (Chat.tsx) registers itself
// here, so a press in the sidebar, the chat list or the palette can keep where the person is reading (`keepSpot`, and pinning
// with `pinChat`) or bring the chat back there (`goBack`). Everything here runs on the person's press and only moves the view:
// nothing is sent, run or changed in a chat. The spots are kept in the Agent's own storage on this device.
import { useEffect, useRef, useState } from "preact/hooks";
import {
  addMorePlace, clearGiven, emptyPlaces, forgetMorePlace, giveUp, keepPinned, loadChatPlaces, moreOf, morePlaceRows, resolveChatSpot,
  restoreMorePlace, saveChatPlaces, scrollTopFor, spotFromView, spotOf, SPOT_GONE_NOTE, undoGiveUp, withoutFirstSpot, withSpot,
  withoutSpot, type ChatPlaces, type ChatSpot, type ItemRef, type PlacesKv, type RowBox, type SpotFound,
} from "../core/place";
import type { Controller } from "./controller";

// ---------------------------------------------------------------- the kept spots, per controller

type Listener = () => void;
const UNREADABLE = "Mini couldn’t read the saved chat places. Try again.";

/** The spots kept on this device, read once and then kept in step with every write made here. */
export class ChatPlacesStore {
  places: ChatPlaces = emptyPlaces();
  loaded = false;
  private loading: Promise<void> | undefined;
  private listeners = new Set<Listener>();
  /** One change at a time: each starts from what the one before it wrote. */
  private changes: Promise<unknown> = Promise.resolve();
  constructor(private kv: PlacesKv | undefined) {}

  /** Read what is kept (again when `fresh`, e.g. after a workspace switch: the host's storage is per workspace). */
  load(fresh = false): Promise<void> {
    if (!this.kv) { this.loaded = true; return Promise.resolve(); }
    if (this.loading && !fresh) return this.loading;
    const kv = this.kv;
    this.loaded = false;
    const loading: Promise<void> = loadChatPlaces(kv).then((p) => {
      // A fresh workspace read supersedes earlier replies, even if those finish later.
      if (this.loading !== loading) return this.loading;
      this.places = p;
      this.loaded = true;
      this.emit();
    }, () => {
      if (this.loading !== loading) return this.loading;
      this.loading = undefined;
      // Do not display a previous workspace's places or make this unavailable read a writable empty list.
      this.places = emptyPlaces();
      this.emit();
    });
    this.loading = loading;
    return loading;
  }

  /** An explicit action needs a confirmed list. The next press can re-read an unavailable one. */
  async requireLoaded(): Promise<void> {
    await this.load();
    if (!this.loaded) throw new Error(UNREADABLE);
  }

  /**
   * Change what is kept and write it. `fn` gets the places as they are stored now: another window writes the same list, so what
   * this one read earlier may lack a spot kept there since. `pinned`: the chats still pinned, so spots of others go too.
   */
  change(fn: (p: ChatPlaces) => ChatPlaces, pinned?: ReadonlySet<string>): Promise<ChatPlaces> {
    const run = this.changes.then(() => this.write(fn, pinned));
    this.changes = run.catch(() => undefined);
    return run;
  }

  private async write(fn: (p: ChatPlaces) => ChatPlaces, pinned?: ReadonlySet<string>): Promise<ChatPlaces> {
    const before = this.loaded;
    await this.requireLoaded();
    const loading = this.loading;
    if (before && this.kv) {
      const now = await loadChatPlaces(this.kv).catch(() => { throw new Error(UNREADABLE); });
      // Read for another workspace meanwhile: that list is the one to change.
      if (this.loading === loading) this.places = now;
      else await this.requireLoaded();
    }
    let next = fn(this.places);
    if (pinned) next = keepPinned(next, pinned);
    this.places = next;
    this.emit();
    if (this.kv) await saveChatPlaces(this.kv, next);
    return next;
  }

  subscribe(f: Listener): () => void { this.listeners.add(f); return () => this.listeners.delete(f); }
  private emit() { this.listeners.forEach((f) => { f(); }); }
}

const stores = new WeakMap<object, ChatPlacesStore>();

/** The store for this controller (its `mini.kv`; none outside Mini, where nothing is kept). */
export function placesFor(c: Pick<Controller, "mini">): ChatPlacesStore {
  let s = stores.get(c);
  if (!s) {
    const kv = (c as { mini?: { kv?: PlacesKv } }).mini?.kv;
    s = new ChatPlacesStore(kv);
    stores.set(c, s);
  }
  return s;
}

// ---------------------------------------------------------------- the open thread

/** What the open thread offers: where the person is now, and a way to put the view back at a spot. */
export interface ThreadHandle {
  convId: string;
  /** The spot at the top of the view, or null when the thread is not showing (another page, no messages). */
  here(): ChatSpot | null;
  /** Put the view at `spot`: `kept` when the message is there, `gone` when it is not (the chat is shown at its end), null when it could not. */
  show(spot: ChatSpot): Promise<SpotFound | null>;
}

let thread: ThreadHandle | null = null;
const waiting = new Set<Listener>();

/** The thread registers itself while it shows `convId`. Returns the way to unregister. */
export function registerThread(h: ThreadHandle): () => void {
  thread = h;
  waiting.forEach((f) => { f(); });
  return () => { if (thread === h) thread = null; };
}

/** The thread showing `convId` here, waiting up to `ms` for it to register (a chat just opened renders after). */
function threadFor(convId: string, ms = 3000): Promise<ThreadHandle | null> {
  if (thread?.convId === convId) return Promise.resolve(thread);
  return new Promise((resolve) => {
    const done = (h: ThreadHandle | null) => { waiting.delete(on); clearTimeout(timer); resolve(h); };
    const on = () => { if (thread?.convId === convId) done(thread); };
    const timer = setTimeout(() => done(null), ms);
    waiting.add(on);
  });
}

/** The spot where the person is in `convId`, when that chat is the one open in this view. */
export const spotHere = (convId: string): ChatSpot | null => (thread?.convId === convId ? thread.here() : null);

// ---------------------------------------------------------------- presses

type Ctl = Pick<Controller, "mini" | "pin" | "open" | "state">;

const pinnedIds = (c: Pick<Controller, "state">, also?: string): Set<string> =>
  new Set([...c.state.convs.filter((x) => x.pinned && !x.archived).map((x) => x.id), ...(also ? [also] : [])]);

/**
 * Pin or unpin a chat (the chat list, the palette, the sidebar). Pinning a chat open in this view keeps where the person is
 * reading as its spot; pinning one that is not open keeps none (an old spot is dropped); unpinning ends the place.
 */
export async function pinChat(c: Ctl, id: string, on: boolean): Promise<void> {
  const spot = on ? spotHere(id) : null;
  await c.pin(id, on);
  // Unpinning gives the place up, with its spots, kept a minute so Mini's Undo can pin it back (`undoUnpin`). Pinning by hand
  // starts afresh, so that Undo no longer applies.
  await placesFor(c).change((p) => (on ? (spot ? withSpot(clearGiven(withoutSpot(p, id), id), id, spot) : clearGiven(withoutSpot(p, id), id)) : giveUp(p, id, Date.now())), on ? pinnedIds(c, id) : undefined).catch(() => undefined);
}

/** Refuse a press with `conflict`, in words for the person (Mini shows them); nothing kept changes. */
const refuse = (message: string): never => { throw Object.assign(new Error(message), { code: "conflict" }); };

/**
 * Undo on Mini's toast after Unpin: pin the chat back with the spot and the more places it had, within a minute, if it was not
 * pinned again by hand and is not archived. Answers the chat's title.
 */
export async function undoUnpin(c: Ctl, id: string): Promise<string> {
  const conv = c.state.convs.find((x) => x.id === id);
  if (!conv || conv.archived || conv.pinned) refuse("That place can't be brought back now.");
  const st = placesFor(c);
  await st.requireLoaded();
  const back = undoGiveUp(st.places, id, Date.now());
  if (!back) refuse("That place can't be brought back now.");
  await c.pin(id, true);
  await st.change((p) => undoGiveUp(p, id, Date.now()) ?? p, pinnedIds(c, id));
  return conv?.title || "this chat";
}

let placeSeq = 0;
const newPlaceId = () => `${Date.now().toString(36)}${(++placeSeq).toString(36)}`.slice(-12);

/**
 * "Keep another place in this chat": keep where the person is reading in the open, pinned chat as another place, once its first
 * spot is kept. Answers the new place's id and name. Throws with words for the person otherwise.
 */
export async function keepMore(c: Ctl, id: string): Promise<{ placeId: string; name: string }> {
  const conv = c.state.convs.find((x) => x.id === id);
  if (!conv?.pinned) refuse("Pin this chat first: a pin is a place.");
  if (thread?.convId !== id) refuse("Open this chat first, then keep another place in it.");
  const spot = thread?.here();
  if (!spot) return refuse("Couldn't keep a place in this chat. Try again.");
  const placeId = newPlaceId();
  const next = await placesFor(c).change((p) => {
    const r = addMorePlace(p, id, placeId, spot);
    return "why" in r ? refuse(r.why) : r.places;
  }, pinnedIds(c, id));
  const items = c.state.conv?.id === id ? itemRefs(c.state.conv.items) : null;
  const name = morePlaceRows(conv?.title ?? "", items, moreOf(next, id)).find((m) => m.id === placeId)?.name ?? conv?.title ?? "this chat";
  return { placeId, name };
}

/** Forget one more place (Places' remove button, or "Forget the moved place"); kept a minute for Mini's Undo. */
export async function forgetMore(c: Ctl, id: string, placeId: string): Promise<void> {
  await placesFor(c).change((p) => forgetMorePlace(p, id, placeId, Date.now()) ?? refuse("This place is no longer kept in this chat."));
}

/** Undo on Mini's toast after a more place was forgotten: only that one, within a minute, while there is room. */
export async function restoreMore(c: Ctl, id: string, placeId: string): Promise<void> {
  if (!c.state.convs.find((x) => x.id === id)?.pinned) refuse("That place can't be brought back now.");
  await placesFor(c).change((p) => restoreMorePlace(p, id, placeId, Date.now()) ?? refuse("That place can't be brought back now."), pinnedIds(c));
}

/** A thread's items as the place names read them: ids and kinds only, never their text. */
export const itemRefs = (items: readonly { id: string; kind?: string }[]): ItemRef[] => items.map((i) => ({ id: i.id, kind: i.kind ?? "" }));

/** "Remember this spot": keep where the person is in the open, pinned chat. Throws with words for the person otherwise. */
export async function keepSpot(c: Ctl, id: string): Promise<ChatSpot> {
  const conv = c.state.convs.find((x) => x.id === id);
  if (!conv?.pinned) throw new Error("Pin this chat first: a pin is a place.");
  if (thread?.convId !== id) throw new Error("Open this chat first, then remember a spot in it.");
  const spot = thread.here();
  if (!spot) throw new Error("Couldn't keep a spot in this chat. Try again.");
  await placesFor(c).change((p) => withSpot(p, id, spot), pinnedIds(c, id));
  return spot;
}

/** "Forget the moved spot": drop the first spot, keep the pin and the chat's other places. */
export const forgetSpot = (c: Ctl, id: string) => placesFor(c).change((p) => withoutFirstSpot(p, id)).then(() => undefined);

/**
 * "Back to where you were": open the chat if need be and put the view at the kept message. When the message is gone the chat
 * is shown at its end with a plain note. Only the view moves.
 */
export async function goBack(c: Ctl, id: string, placeId?: string): Promise<{ done: boolean; found?: SpotFound | "none" }> {
  const st = placesFor(c);
  await st.requireLoaded();
  // Another place in the chat (`place:<id>`) is gone back to the same way, by its own spot.
  const spot = placeId ? moreOf(st.places, id).find((m) => m.id === placeId)?.spot : spotOf(st.places, id);
  if (c.state.conv?.id !== id && !(await c.open(id))) return { done: false };
  if (!spot) return { done: true, found: "none" };
  const h = await threadFor(id);
  if (!h) return { done: false };
  const found = await h.show(spot);
  return found ? { done: true, found } : { done: false };
}

// ---------------------------------------------------------------- the thread's hook (Chat.tsx)

/** Thread rows, measured within the scroller's content. */
function rowBox(scroller: HTMLElement, row: HTMLElement): RowBox {
  const r = row.getBoundingClientRect();
  return { id: row.dataset.item ?? "", top: r.top - scroller.getBoundingClientRect().top + scroller.scrollTop, height: r.height };
}
const rowsOf = (scroller: HTMLElement) => [...scroller.querySelectorAll<HTMLElement>(".ag-thread > [data-item]")];

/** The spot at the top of the thread's view now. */
export const measureSpot = (scroller: HTMLElement): ChatSpot | null => spotFromView(scroller.scrollTop, rowsOf(scroller).map((r) => rowBox(scroller, r)));

/** What a scroll event carries when the thread was taken to a spot on purpose (Chat.tsx `useStickToBottom`). */
export const WENT_THERE = "went-there";

/** Move the scroller and tell its stick-to-bottom listener at once, so the next render does not pull it back down. */
export function takeThread(scroller: HTMLElement, top: number) {
  scroller.scrollTop = top;
  scroller.dispatchEvent(new CustomEvent("scroll", { detail: WENT_THERE }));
}

export interface ThreadPlaceInput {
  convId: string | undefined;
  itemIds: readonly string[] | undefined;
  /** The first item the thread mounts (a long chat mounts only its latest turns). */
  start: number;
  /** Whether item `index` is mounted, when some after `start` may not be. */
  mounted?: (index: number) => boolean;
  /** The thread is the page shown. */
  active: boolean;
  scroller: () => HTMLElement | null;
  /** Mount the thread back to item `index`. */
  mountFrom: (index: number) => void;
  /** Show the thread (the chat page) if another page is open. */
  showThread: () => void;
  /** Changes whenever the thread may have rendered more. */
  tick: unknown;
}

/** How long a go-back waits for the message to render before giving up. */
const SHOW_WAIT_MS = 3000;

/** Registers the open thread for keeping and going back to spots. Returns the note to show when a kept message is gone. */
export function useThreadPlace(o: ThreadPlaceInput): string | null {
  const live = useRef(o);
  live.current = o;
  const [note, setNote] = useState<{ conv: string; text: string } | null>(null);
  const [kick, setKick] = useState(0);
  const pending = useRef<{ conv: string; spot: ChatSpot; resolve: (f: SpotFound | null) => void; until: number } | null>(null);
  const finish = (f: SpotFound | null) => { const p = pending.current; pending.current = null; p?.resolve(f); };

  useEffect(() => {
    const convId = o.convId;
    if (!convId) return;
    const off = registerThread({
      convId,
      here: () => { const l = live.current; const el = l.active ? l.scroller() : null; return el ? measureSpot(el) : null; },
      show: (spot) => new Promise((resolve) => {
        finish(null);
        pending.current = { conv: convId, spot, resolve, until: Date.now() + SHOW_WAIT_MS };
        live.current.showThread();
        setKick((k) => k + 1);
      }),
    });
    return () => { off(); finish(null); };
  }, [o.convId]);
  useEffect(() => setNote(null), [o.convId]);

  useEffect(() => {
    const p = pending.current;
    if (!p) return;
    const l = live.current;
    const el = l.active ? l.scroller() : null;
    const retry = () => {
      if (Date.now() > p.until) { finish(null); return undefined; }
      const t = setTimeout(() => setKick((k) => k + 1), 80);
      return () => clearTimeout(t);
    };
    if (p.conv !== l.convId || !l.itemIds || !el) return retry();
    if (resolveChatSpot(l.itemIds, p.spot) === "gone") {
      takeThread(el, el.scrollHeight);
      setNote({ conv: p.conv, text: SPOT_GONE_NOTE });
      finish("gone");
      return undefined;
    }
    const at = l.itemIds.indexOf(p.spot.item);
    if (l.mounted ? !l.mounted(at) : at < l.start) { l.mountFrom(at); return retry(); }
    const row = rowsOf(el).find((r) => r.dataset.item === p.spot.item);
    if (!row) return retry();
    takeThread(el, scrollTopFor(p.spot, rowBox(el, row)));
    setNote(null);
    finish("kept");
    return undefined;
  }, [kick, o.tick, o.start, o.convId, o.itemIds, o.active]);

  return note && note.conv === o.convId ? note.text : null;
}

// ---------------------------------------------------------------- Living seams: back to the message a passage came from

/** Said when the chat a passage was copied from can't be opened here any more. */
export const SEAM_CHAT_GONE = "The chat this came from is no longer here.";
/** Said when the message a passage was copied from is no longer in its chat (rewound, edited away or on another branch). */
export const SEAM_ITEM_GONE = "The message this came from is no longer in this chat.";

const SEAM_TOKEN = /^[A-Za-z0-9_.-]{1,64}$/;

/**
 * The chat and message a seam's "Go to where it came from" names (`seams.ts` `chatSeamPlace`: `{ conversationId, seamItem,
 * seam: true }`), or null when these view params are not that. Never throws.
 */
export function seamItemOf(params: unknown): { convId: string; item: string } | null {
  if (!params || typeof params !== "object") return null;
  const p = params as { conversationId?: unknown; seamItem?: unknown; seam?: unknown };
  if (p.seam !== true || typeof p.conversationId !== "string" || typeof p.seamItem !== "string") return null;
  return SEAM_TOKEN.test(p.conversationId) && SEAM_TOKEN.test(p.seamItem) ? { convId: p.conversationId, item: p.seamItem } : null;
}

/** Light the message briefly, as the turn rail does (`ag-flash`; an outline instead under reduced motion). */
function flashItem(item: string): void {
  const row = document.querySelector<HTMLElement>(`.ag-thread > [data-item="${CSS.escape(item)}"]`);
  const target = (row?.firstElementChild as HTMLElement | null) ?? row;
  if (!target) return;
  target.classList.add("ag-flash");
  setTimeout(() => target.classList.remove("ag-flash"), 1200);
}

/**
 * Bring `item` of chat `convId` into view in this pane: open the chat if another is on screen, show the thread, mount back to
 * the message in a long chat, put it at the top and light it. Answers `kept`, `closed` (the chat can't be opened),
 * `gone` (the message is no longer in it) or null (the person moved on, or the thread never showed). Only the view moves.
 */
export async function showSeamItem(c: Pick<Controller, "open" | "state">, convId: string, item: string): Promise<"kept" | "closed" | "gone" | null> {
  if (c.state.conv?.id !== convId && !(await c.open(convId))) return "closed";
  const conv = c.state.conv;
  if (conv?.id !== convId) return null;
  if (!conv.items.some((i) => i.id === item)) return "gone";
  const h = await threadFor(convId);
  if (!h) return null;
  const found = await h.show({ v: 1, item, frac: 0, px: 0, at: Date.now() });
  if (found !== "kept") return found === "gone" ? "gone" : null;
  flashItem(item);
  return "kept";
}

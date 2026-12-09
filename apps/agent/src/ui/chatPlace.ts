// Pins as places in the Agent, the view's half (core/place.ts holds the rules). The open thread (Chat.tsx) registers itself
// here, so a press in the sidebar, the chat list or the palette can keep where the person is reading (`keepSpot`, and pinning
// with `pinChat`) or bring the chat back there (`goBack`). Everything here runs on the person's press and only moves the view:
// nothing is sent, run or changed in a chat. The spots are kept in the Agent's own storage on this device.
import { useEffect, useRef, useState } from "preact/hooks";
import {
  emptyPlaces, keepPinned, loadChatPlaces, resolveChatSpot, saveChatPlaces, scrollTopFor, spotFromView, spotOf, SPOT_GONE_NOTE,
  withSpot, withoutSpot, type ChatPlaces, type ChatSpot, type PlacesKv, type RowBox, type SpotFound,
} from "../core/place";
import type { Controller } from "./controller";

// ---------------------------------------------------------------- the kept spots, per controller

type Listener = () => void;

/** The spots kept on this device, read once and then kept in step with every write made here. */
export class ChatPlacesStore {
  places: ChatPlaces = emptyPlaces();
  loaded = false;
  private loading: Promise<void> | undefined;
  private listeners = new Set<Listener>();
  constructor(private kv: PlacesKv | undefined) {}

  /** Read what is kept (again when `fresh`, e.g. after a workspace switch: the host's storage is per workspace). */
  load(fresh = false): Promise<void> {
    if (!this.kv) { this.loaded = true; return Promise.resolve(); }
    if (this.loading && !fresh) return this.loading;
    const kv = this.kv;
    this.loading = loadChatPlaces(kv).then((p) => { this.places = p; this.loaded = true; this.emit(); });
    return this.loading;
  }

  /** Change what is kept and write it. `pinned`: the chats still pinned, so spots of chats no longer pinned go too. */
  async change(fn: (p: ChatPlaces) => ChatPlaces, pinned?: ReadonlySet<string>): Promise<ChatPlaces> {
    await this.load();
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
  await placesFor(c).change((p) => (spot ? withSpot(p, id, spot) : withoutSpot(p, id)), on ? pinnedIds(c, id) : undefined).catch(() => undefined);
}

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

/** "Forget the moved spot": drop the spot, keep the pin. */
export const forgetSpot = (c: Ctl, id: string) => placesFor(c).change((p) => withoutSpot(p, id)).then(() => undefined);

/**
 * "Back to where you were": open the chat if need be and put the view at the kept message. When the message is gone the chat
 * is shown at its end with a plain note. Only the view moves.
 */
export async function goBack(c: Ctl, id: string): Promise<{ done: boolean; found?: SpotFound | "none" }> {
  const st = placesFor(c);
  await st.load();
  const spot = spotOf(st.places, id);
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

/** Move the scroller and tell its stick-to-bottom listener at once, so the next render does not pull it back down. */
function scrollTo(scroller: HTMLElement, top: number) {
  scroller.scrollTop = top;
  scroller.dispatchEvent(new Event("scroll"));
}

export interface ThreadPlaceInput {
  convId: string | undefined;
  itemIds: readonly string[] | undefined;
  /** The first item the thread mounts (a long chat mounts only its latest turns). */
  start: number;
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
      scrollTo(el, el.scrollHeight);
      setNote({ conv: p.conv, text: SPOT_GONE_NOTE });
      finish("gone");
      return undefined;
    }
    const at = l.itemIds.indexOf(p.spot.item);
    if (at < l.start) { l.mountFrom(at); return retry(); }
    const row = rowsOf(el).find((r) => r.dataset.item === p.spot.item);
    if (!row) return retry();
    scrollTo(el, scrollTopFor(p.spot, rowBox(el, row)));
    setNote(null);
    finish("kept");
    return undefined;
  }, [kick, o.tick, o.start, o.convId, o.itemIds, o.active]);

  return note && note.conv === o.convId ? note.text : null;
}

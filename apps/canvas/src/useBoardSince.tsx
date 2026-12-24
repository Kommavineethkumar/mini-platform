// Since you last looked, wired to the board: when a visit begins and ends, what is kept of it, the line, and the walk through the
// places. The rule for what the line may say is boardSince.ts; the line and the stepper are SinceLine.tsx.
//
// A visit begins when the team board opens, and again when somebody comes back to it after AWAY_MS with Canvas hidden or untouched.
// The board is then looked at once, in idle time. It ends when they leave: the board closes, Canvas is hidden, or nothing is
// touched for a while. The last look is moved on then (and now and then before, as Mini can be quit without a word), but only once
// they saw the line or there was none, and only to what they were there for: a board left open on an empty chair stays news.
import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { frameHidden, onFrameHidden } from "@mini/kit";
import type { Kv } from "@mini/sdk";
import { userAddress, type Address, type CollabScope } from "@mini/types";
import { goneWords, placesOf, placeWords, readVisit, sinceLine, sinceVisit, visitKey, visitOf, type Place, type PlacesIn, type Since, type Stand } from "./boardSince";
import { channelScope } from "./chat";
import type { Note, ThreadId } from "./feedback";
import { boundsOfAll } from "./fit";
import type { Rect, ShapeId } from "./model";
import { SinceLine, SinceSteps, type SinceStop } from "./SinceLine";
import type { PortalRequest } from "./workshopIo";

/** Away this long, hidden or untouched, and the next look is a new visit. */
export const AWAY_MS = 15 * 60_000;
/** Untouched for less than this, a person may well be watching: what they see arrive counts as seen. */
const WATCHING_MS = 3 * 60_000;
/** While they are at the board, what they have seen is kept this often, for a Mini that is quit without a word. */
const KEEP_MS = 2 * 60_000;
/** The comments and the history are waited for this long, no longer: without them the line says less. */
export const PARTS_MS = 5_000;

const idle = (run: () => void): (() => void) => {
  if (typeof requestIdleCallback === "function") { const n = requestIdleCallback(run, { timeout: 2_000 }); return () => cancelIdleCallback(n); }
  const t = setTimeout(run, 50);
  return () => clearTimeout(t);
};

/** What the people met on this board are called, by id; `ask` reads the names of everybody on it. */
export function namesHere(from: {
  names: Partial<Record<Address, string>>; peers: readonly { id: string; name: string }[]; notes: readonly { value: Note }[];
  scope: CollabScope | undefined; request: PortalRequest | undefined;
}): { nameOf(id: string): string | undefined; ask(): Promise<ReadonlyMap<string, string>> } {
  const authors = new Map<string, string>();
  for (const { value: { author } } of from.notes) if (author?.name.trim()) authors.set(author.id, author.name.trim());
  return {
    nameOf(id) { const a = userAddress(id); return (a && from.names[a]?.trim()) || from.peers.find((p) => p.id === id)?.name.trim() || authors.get(id) || undefined; },
    async ask() {
      const where = from.scope && channelScope(from.scope);
      const r = where && from.request ? await from.request<{ members?: { userId?: unknown; name?: unknown }[] }>("GET", `/${where.kind}s/${encodeURIComponent(where.id)}/members`) : null;
      return new Map((Array.isArray(r?.members) ? r.members : []).flatMap((m) => (typeof m?.userId === "string" && typeof m.name === "string" && m.name.trim() ? [[m.userId, m.name.trim()] as const] : [])));
    },
  };
}

const GONE = "No longer on the board";

interface Walk { places: Place[]; gone: Since["gone"]; at: number }
type Shown = { key: string; since: Since; text: string; walk: Walk | null };

export function useBoardSince(o: {
  /** The team's own board, open here with its shapes read; null on any other, and while it opens. */
  board: string | null;
  me: { id: string; name: string }; kv: Kv | undefined;
  /** The board now. `whole`: its comments and history are read, or will not be. */
  stand: Omit<Stand, "at">; whole: boolean;
  /** Presenting, or looking at the history: the line waits, and a walk ends. */
  blocked: boolean;
  /** Who this id is, among those met here; `ask` finds the rest, once. */
  nameOf(id: string): string | undefined;
  ask(): Promise<ReadonlyMap<string, string>>;
  layout(): PlacesIn;
  show(r: Rect): void;
  halo(ids: ShapeId[]): void;
  say(text: string): void;
  read(thread: ThreadId): void;
  /** Where the keyboard goes when the line or the walk is over. */
  back(): void;
}): { key: string; node: JSX.Element; going: boolean } | null {
  const { board, me, kv } = o, key = board === null ? null : visitKey(board, me.id);
  const live = useRef(o);
  live.current = o;
  const [shown, setShown] = useState<Shown | null>(null);
  const up = useRef<Shown | null>(null);
  const put = (next: Shown | null) => { up.current = next; setShown(next); };
  /** Whether this visit's news was seen (or there was none): until then the last look stays where it was. */
  const seen = useRef(false);
  const ready = useRef(false), keepNow = useRef<() => void>(() => {});
  const waiting = useRef<(() => void) | null>(null);
  useEffect(() => { if (o.whole) waiting.current?.(); }, [o.whole]);

  // By board: as one gives way to the next, the first is still kept as it stood.
  const last = useRef(new Map<string, Stand>());
  if (key) last.current.set(key, { ...o.stand, at: Date.now() });

  useEffect(() => {
    put(null);
    if (!key || !kv) return;
    let here = true, stop = () => {}, touched = Date.now(), look = 0;
    const latest = () => last.current.get(key) ?? null;
    let mark = latest(), kept = Date.now();
    const keep = () => {
      const now = Date.now();
      // The person stopped touching the board long ago: what came after that they may never have seen.
      const stand = now - touched < WATCHING_MS ? latest() : mark;
      if (!seen.current || !ready.current || !stand) return;
      kept = now;
      void kv.set(key, visitOf({ ...stand, at: Math.min(now, Math.max(stand.at, touched)) })).catch(() => { /* no storage: the next visit is a first one */ });
    };
    const visit = async () => {
      const mine = ++look, current = () => here && mine === look;
      seen.current = false; ready.current = false;
      const was = readVisit(await kv.get(key).catch(() => null));
      if (!current()) return;
      if (!live.current.whole) await new Promise<void>((go) => { waiting.current = go; const t = setTimeout(go, PARTS_MS); stop = () => { clearTimeout(t); go(); }; });
      waiting.current = null;
      if (!current()) return;
      await new Promise<void>((go) => { const off = idle(go); stop = () => { off(); go(); }; });
      if (!current()) return;
      const h = live.current, since = was && sinceVisit(was, { ...h.stand, at: Date.now() }, h.me);
      ready.current = true;
      if (!since || !h.stand.shapes.length) { seen.current = true; return; }
      const ids = [...new Set([...since.who, ...since.comments.map((c) => c.by)])];
      const found = ids.every((id) => h.nameOf(id)) ? null : await h.ask().catch(() => null);
      if (!current()) return;
      put({ key: `since:${since.at}:${mine}`, since, text: sinceLine(since, (id) => live.current.nameOf(id) ?? found?.get(id), Date.now()), walk: null });
    };
    void visit();
    keepNow.current = keep;

    const again = () => { keep(); if (!up.current?.walk) { put(null); void visit(); } };
    const touch = () => {
      const now = Date.now(), away = now - touched >= AWAY_MS;
      if (away) again();
      if (away || now - touched > 1_000) mark = latest();
      touched = now;
      if (now - kept >= KEEP_MS && !up.current) { kept = now; idle(() => { if (here) keep(); }); }
    };
    let hiddenAt = frameHidden() ? Date.now() : 0;
    const offHidden = onFrameHidden((hidden) => {
      if (hidden) { hiddenAt = Date.now(); keep(); return; }
      if (hiddenAt && Date.now() - hiddenAt >= AWAY_MS) { put(null); void visit(); }
      hiddenAt = 0; touched = Date.now(); mark = latest();
    });
    const events = ["pointerdown", "pointermove", "keydown", "wheel"] as const, quiet = { passive: true, capture: true };
    for (const e of events) window.addEventListener(e, touch, quiet);
    window.addEventListener("pagehide", keep);
    return () => {
      keep();
      keepNow.current = () => {};
      last.current.delete(key);
      here = false; stop(); offHidden(); waiting.current = null;
      for (const e of events) window.removeEventListener(e, touch, quiet);
      window.removeEventListener("pagehide", keep);
    };
  }, [key, kv]);

  // ------------------------------------------------------------------ the walk

  const stops = (w: Walk): number => w.places.length + (w.gone.length ? 1 : 0);
  const stopAt = (w: Walk): SinceStop => {
    const p = w.places[w.at];
    if (!p) return { title: w.gone.length === 1 ? "1 thing went away" : `${w.gone.length} things went away`, words: goneWords(w.gone) };
    const first = p.comments[0];
    return { title: p.title, words: onBoard(p).length ? placeWords(p) : GONE, ...(first ? { read: () => { end(); live.current.read(first.thread); } } : {}) };
  };
  /** What a place shows: its shapes that are still there, or the frame its comments are on. */
  function onBoard(p: Place): ShapeId[] {
    const { doc } = live.current.layout(), here = [...p.added, ...p.changed].filter((id) => doc.has(id));
    return here.length || !p.frame || !doc.has(p.frame) ? here : [p.frame];
  }
  const go = (s: Shown, w: Walk) => {
    put({ ...s, walk: w });
    const p = w.places[w.at], h = live.current, on = h.layout(), ids = p ? onBoard(p) : [], box = boundsOfAll({ bounds: (id) => on.bounds(id) }, ids);
    if (box) h.show(box);
    h.halo(ids);
    const stop = stopAt(w);
    h.say(`${stop.title}. ${stop.words}.`);
  };
  const end = () => {
    const was = up.current;
    if (!was) return;
    seen.current = true;
    if (was.walk) live.current.halo([]);
    put(null);
    keepNow.current();
  };
  const leave = () => { end(); live.current.back(); };
  const show = () => {
    const s = up.current;
    if (!s) return;
    seen.current = true;
    const walk = { places: placesOf(s.since, live.current.layout()), gone: s.since.gone, at: 0 };
    if (stops(walk)) go(s, walk); else leave();
  };

  const walking = !!shown?.walk;
  // Presenting, the history or another board: the outline goes with the walk.
  useLayoutEffect(() => { if (o.blocked && up.current?.walk) end(); }, [o.blocked]);
  useEffect(() => {
    if (!walking) return;
    const key_ = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      if (e.target instanceof Element && e.target.closest("input, textarea, select, [contenteditable], [role=dialog], [role=menu]")) return;
      e.preventDefault(); e.stopPropagation();
      leave();
    };
    window.addEventListener("keydown", key_, true);
    return () => { window.removeEventListener("keydown", key_, true); live.current.halo([]); };
  }, [walking]);

  if (!shown || o.blocked || !key || !o.stand.shapes.length) return null;
  const w = shown.walk;
  return {
    key: w ? `${shown.key}:walk` : shown.key, going: !!w,
    node: w ? <SinceSteps stop={stopAt(w)} at={w.at} of={stops(w)} onGo={(at) => go(shown, { ...w, at: Math.min(Math.max(at, 0), stops(w) - 1) })} onEnd={leave} />
      : <SinceLine text={shown.text} onSeen={() => { seen.current = true; }} onShow={show} onDismiss={leave} />,
  };
}

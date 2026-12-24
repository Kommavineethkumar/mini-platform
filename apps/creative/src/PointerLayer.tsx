// Everyone's pointers (Labs, pointers.ts): sends where my pointer is on the board, and draws everyone else's.
//
// Sending: while my mouse or pen is over the board, the card (or lane, or the board) under it and how far into it go
// into presence as `cursor`; leaving the board takes it away. A touch has no pointer to share. Moving by keyboard puts
// my pointer at the corner of the card I am on, so people who use the keyboard are on the board too.
// Drawing: one pointer per person per window, gliding on a spring, its name trailing on a softer one. The positions are
// written straight to the elements each frame; Preact only redraws when someone arrives, leaves or changes mood. The
// frame loop runs only while something is still moving, and a slow check notices a card that moved under a pointer.
// The layer is hidden from assistive technology: where a pointer is means nothing non-visually.
// Pointing at something for everyone ("look here", P) is PointMarks.tsx, drawn beside the pointers.
// Following someone's view (press their name, or Shift+P) is FollowView.tsx; this layer keeps who is followed.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import "./PointerLayer.css";
import { mini, type LiveSession } from "@mini/sdk";
import { motionLevel, peerHue, peerShape, type CollabPeerLike } from "@mini/kit";
import {
  cardTarget, followNext, followStopped, followText, glide, huddles, JUMP_PX, leanOf, liveWhere, moods, pointersLab, sameWhere, settled, TAG_SPRING, tagText, whereIn,
  type Glide, type Mood, type Where,
} from "./pointers";
import { boxOf, placeAt, resolve } from "./pointerDom";
import { PointMarks, type LivePeer, type MouseSpot } from "./PointMarks";
import { FollowView } from "./FollowView";
import { rawRoom } from "./calmPresence";

// Follow, from outside the layer (host controls' "follow me"): the mounted layer's own setter.
let followSet: ((key: string | null) => void) | null = null;
let followKey: string | null = null;
/** Follow a person here, by their window (session) or their id. False when the layer is off or they have no pointer. */
export function followPerson(key: string): boolean {
  if (!followSet) return false;
  followSet(key);
  return true;
}
/** Stop following whoever is followed on this screen. */
export function stopFollowing(): void { followSet?.(null); }
/** Who this screen follows now, by window (session) or id; null when no one. */
export function followingNow(): string | null { return followKey; }

function typingIn(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

/** The part of a room the layer uses: who is here, and my own presence. */
export interface PointerRoom {
  readonly scope: { self?: { id: string } };
  setPresence(p: { cursor?: Where | null }): void;
  /** Everyone here now, pointers and all. A calm view of the room leaves pointers out, so the layer reads the room behind it. */
  presence?(): readonly LivePeer[];
  subscribe?(type: "presence", cb: (e: unknown) => void): () => void;
}

/**
 * Everyone here, pointers and all, while the lab is on. The board is given a calm view of the room that hands on no
 * pointer move (calmPresence.ts), so the layer listens to the room behind it, and only this layer redraws for a move.
 * A room that cannot be listened to (a test's) gives way to the people passed in.
 */
function useLivePeers(room: PointerRoom | null, on: boolean, given: readonly LivePeer[] | undefined): readonly LivePeer[] {
  const raw = room ? rawRoom(room) : null;
  const listens = !!raw?.presence && !!raw.subscribe;
  const [peers, setPeers] = useState<readonly LivePeer[]>(() => (on && listens ? (raw?.presence?.() ?? []) : []));
  useEffect(() => {
    const presence = raw?.presence?.bind(raw);
    const subscribe = raw?.subscribe?.bind(raw);
    if (!on || !presence || !subscribe) { setPeers([]); return undefined; }
    setPeers(presence());
    try { return subscribe("presence", () => setPeers(presence())); } catch { return undefined; /* a closed room */ }
  }, [raw, on]);
  return listens ? peers : (given ?? NO_PEERS);
}
const NO_PEERS: readonly LivePeer[] = [];

/** Creative's own `labsPointers` setting, followed live. */
export function usePointersLab(): boolean {
  const [on, setOn] = useState(() => { try { return pointersLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(pointersLab(s))); } catch { return undefined; } }, []);
  return on;
}

/** Where a still keyboard user's pointer sits on the card they are on: its top end corner. */
const KEY_SPOT = { x: 0.94, y: 0.12 } as const;
/** A pointer that moved within this long is a mouse in use, so focus following it does not move the pointer. */
const MOUSE_FRESH_MS = 1200;
/** How often a still board is checked for a card that moved under a resting pointer. */
const CHECK_MS = 500;
/** Under reduced motion a pointer is redrawn at most this often, without gliding. */
const STILL_MS = 250;
/** How far the name sits from the tip of the pointer, in pixels. */
const TAG_DX = 14, TAG_DY = 18;
/** A followed pointer gone from the board this long counts as the person having left. */
const LEFT_MS = 1500;

/** Sends my pointer while the lab is on; takes it away when it goes off, the board goes or the window is hidden. */
function useSendPointer(room: PointerRoom | null, board: { current: HTMLElement | null }, on: boolean, mouse: { current: MouseSpot }) {
  useEffect(() => {
    const el = board.current;
    if (!on || !room || !el) return;
    let sent: Where | null = null;
    let frame: number | null = null;
    let pending: { x: number; y: number; el: Element | null } | null = null;
    let mouseAt = 0;
    const send = (w: Where | null) => {
      if (sameWhere(w, sent)) return;
      sent = w;
      try { room.setPresence({ cursor: w }); } catch { /* a closed room */ }
    };
    const flush = () => {
      frame = null;
      const p = pending;
      pending = null;
      if (!p) return;
      const { target, box } = placeAt(el, p.el);
      const w = whereIn(target, boxOf(box), p.x, p.y);
      mouse.current = { where: w, at: Date.now() };
      send(w);
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      mouseAt = Date.now();
      pending = { x: e.clientX, y: e.clientY, el: e.target instanceof Element ? e.target : null };
      frame ??= requestAnimationFrame(flush);
    };
    const onLeave = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      pending = null;
      mouse.current = { where: null, at: 0 };
      send(null);
    };
    const onFocus = (e: FocusEvent) => {
      if (Date.now() - mouseAt < MOUSE_FRESH_MS) return;
      const card = (e.target instanceof Element ? e.target : null)?.closest<HTMLElement>("[data-card]");
      if (card?.dataset.card && el.contains(card)) send({ target: cardTarget(card.dataset.card), ...KEY_SPOT });
    };
    const onVisible = () => { if (document.visibilityState === "hidden") send(null); };
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerleave", onLeave);
    el.addEventListener("focusin", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerleave", onLeave);
      el.removeEventListener("focusin", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
      if (frame !== null) cancelAnimationFrame(frame);
      send(null);
    };
  }, [room, board, on, mouse]);
}

interface Track {
  key: string;
  name: string;
  hue: number;
  where: Where;
  movedAt: number;
  ptr: Glide | null;
  tag: Glide | null;
  /** Where it was last drawn, in the layer's own pixels, and on which edge if its lane is out of sight. */
  at: { x: number; y: number } | null;
  edge: "start" | "end" | null;
}

/** Each person's pointer, by the window it comes from (a person in two windows has two). */
function pointersOf(peers: readonly CollabPeerLike[], self: string | undefined): Map<string, { name: string; hue: number; where: Where }> {
  const out = new Map<string, { name: string; hue: number; where: Where }>();
  for (const p of peers) {
    if (self && p.id === self) continue;
    const where = liveWhere(p.cursor);
    if (!where) continue;
    out.set(p.session ?? p.id, { name: p.name, hue: p.hue, where });
  }
  return out;
}

/**
 * Everyone else's pointers over the board, and mine sent while the lab is on. Mount it inside the board (a positioned
 * element): it covers the board and takes no pointer. Draws nothing while the lab is off.
 */
export function PointerLayer({ room, live = null, peers: given, board, laneOf, showLane, names }: {
  room: PointerRoom | null;
  /** Who is here, only for a room that cannot be listened to; a real room is read directly, pointers and all. */
  peers?: readonly LivePeer[];
  board: { current: HTMLElement | null };
  /** The lane a card is in, for a card that is not on screen (in a pile, or in another lane on a phone). */
  laneOf?: (card: string) => string | undefined;
  /** The session's live state, which a point ("look here") travels in. */
  live?: LiveSession | null;
  /** Brings a lane into view on a screen that shows one lane at a time. */
  showLane?: (lane: string) => void;
  /** A card's words and a lane's name, for what a screen reader hears when someone points. */
  names?: { card(id: string): string | undefined; lane(id: string): string | undefined };
}) {
  const on = usePointersLab();
  const peers = useLivePeers(room, on, given);
  const mouse = useRef<MouseSpot>({ where: null, at: 0 });
  useSendPointer(room, board, on, mouse);
  const self = room?.scope.self?.id;
  const layer = useRef<HTMLDivElement>(null);
  const tracks = useRef(new Map<string, Track>());
  const els = useRef(new Map<string, { ptr: HTMLElement | null; tag: HTMLElement | null }>());
  const [drawn, setDrawn] = useState<{ key: string; name: string; hue: number; mood: Mood; more: number; lead: boolean; edge: "start" | "end" | null }[]>([]);
  const frame = useRef<number | null>(null);
  const last = useRef(0);
  // Under reduced motion: when the pointers were last redrawn, and the redraw waiting for its turn.
  const stillAt = useRef(0);
  const stillWait = useRef<ReturnType<typeof setTimeout> | null>(null);
  const laneOfRef = useRef(laneOf);
  laneOfRef.current = laneOf;
  // Whose view this screen follows (a pointer's key), and the last thing said about following.
  const [following, setFollowing] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const pointing = pointersOf(peers, self);
  /** The key of a person's pointer, from their window or their id. */
  const keyOf = (key: string): string | null => {
    if (pointing.has(key)) return key;
    const p = peers.find((x) => x.id === key && x.id !== self);
    return p ? (p.session ?? p.id) : null;
  };
  const keyOfRef = useRef(keyOf);
  keyOfRef.current = keyOf;
  const follow = useRef<(key: string | null) => void>(() => {});
  // The followed person's name and colour, kept for when their pointer is gone (they left, or stepped off the board).
  const followedLook = useRef({ name: "", hue: 0 });
  const nameOf = (key: string): string => tracks.current.get(key)?.name ?? peers.find((p) => (p.session ?? p.id) === key)?.name ?? "";
  const seen = following === null ? undefined : pointing.get(following);
  if (seen) followedLook.current = { name: seen.name, hue: seen.hue };
  follow.current = (key) => {
    const k = key === null ? null : keyOfRef.current(key);
    const was = followKey;
    if (was === k) return;
    followKey = k;
    setFollowing(k);
    if (k) { followedLook.current = { name: nameOf(k), hue: tracks.current.get(k)?.hue ?? 0 }; setSaid(followText(followedLook.current.name)); }
    else if (was) setSaid(followStopped(followedLook.current.name, "you"));
  };

  // Who is drawn and how: recomputed when presence changes and on a slow tick (moods change with time alone).
  const restyle = useRef<() => void>(() => {});
  restyle.current = () => {
    const now = Date.now();
    const m = moods(new Map([...tracks.current.values()].map((t) => [t.key, t.movedAt])), now);
    const spots = [...tracks.current.values()].flatMap((t) => (t.at && m.get(t.key) !== "gone" ? [{ key: t.key, x: t.at.x, y: t.at.y, at: t.movedAt }] : []));
    const bunch = huddles(spots);
    const next = [...tracks.current.values()]
      .filter((t) => t.at && m.get(t.key) !== "gone")
      .map((t) => {
        const b = bunch.get(t.key);
        return { key: t.key, name: t.name, hue: t.hue, mood: m.get(t.key) ?? "resting", more: b?.more ?? 0, lead: !b || b.lead === t.key, edge: t.edge };
      })
      .sort((a, b) => (a.key < b.key ? -1 : 1));
    setDrawn((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
  };

  /** Put a pointer and its name where its glide is now. */
  const paint = (tr: Track, still: boolean) => {
    const e = els.current.get(tr.key);
    if (e?.ptr && tr.ptr) {
      e.ptr.style.transform = `translate(${tr.ptr.x.toFixed(1)}px, ${tr.ptr.y.toFixed(1)}px)`;
      e.ptr.style.setProperty("--lean", `${still ? 0 : leanOf(tr.ptr.vx)}deg`);
    }
    if (e?.tag && tr.tag) e.tag.style.transform = `translate(${tr.tag.x.toFixed(1)}px, ${tr.tag.y.toFixed(1)}px)`;
  };

  const run = useRef<() => void>(() => {});
  run.current = () => {
    if (frame.current !== null || stillWait.current !== null) return;
    if (motionLevel() !== "full") {
      const wait = stillAt.current + STILL_MS - Date.now();
      if (wait > 0) { stillWait.current = setTimeout(() => { stillWait.current = null; run.current(); }, wait); return; }
      stillAt.current = Date.now();
    }
    const step = (t: number) => {
      frame.current = null;
      const b = board.current, l = layer.current;
      if (!b || !l) return;
      const still = motionLevel() !== "full";
      const dt = last.current > 0 ? (t - last.current) / 1000 : 0;
      last.current = t;
      const box = boxOf(l);
      let moving = false, moved = false;
      for (const tr of tracks.current.values()) {
        const to = resolve(b, box, tr.where, laneOfRef.current);
        if (!to) { if (tr.at) { tr.at = null; moved = true; } continue; }
        if (to.edge !== tr.edge) { tr.edge = to.edge; moved = true; }
        if (!tr.at) moved = true;
        tr.at = { x: to.x, y: to.y };
        const was = tr.ptr;
        const far = !was || Math.hypot(was.x - to.x, was.y - to.y) > JUMP_PX;
        tr.ptr = still || !was || far ? { x: to.x, y: to.y, vx: 0, vy: 0 } : glide(was, to.x, to.y, dt);
        const tx = to.x + TAG_DX, ty = to.y + TAG_DY;
        tr.tag = still || far || !tr.tag ? { x: tx, y: ty, vx: 0, vy: 0 } : glide(tr.tag, tx, ty, dt, TAG_SPRING);
        if (!settled(tr.ptr, to.x, to.y) || !settled(tr.tag, tx, ty)) moving = true;
        paint(tr, still);
      }
      if (moved) restyle.current();
      if (moving) frame.current = requestAnimationFrame(step);
      else last.current = 0;
    };
    frame.current = requestAnimationFrame(step);
  };

  // Presence: take in where everyone is now; a changed place counts as moving.
  useEffect(() => {
    if (!on) { tracks.current.clear(); setDrawn([]); return; }
    const now = Date.now();
    const live = pointersOf(peers, self);
    for (const key of [...tracks.current.keys()]) if (!live.has(key)) tracks.current.delete(key);
    for (const [key, p] of live) {
      const tr = tracks.current.get(key);
      if (!tr) tracks.current.set(key, { key, name: p.name, hue: p.hue, where: p.where, movedAt: now, ptr: null, tag: null, at: null, edge: null });
      else {
        if (!sameWhere(tr.where, p.where)) { tr.where = p.where; tr.movedAt = now; }
        tr.name = p.name; tr.hue = p.hue;
      }
    }
    restyle.current();
    run.current();
  }, [peers, self, on]);

  // The person followed left (or took their pointer off the board for good): stop, and say so.
  const followedHere = following !== null && pointing.has(following);
  useEffect(() => {
    if (following === null || followedHere) return undefined;
    const name = followedLook.current.name || "They";
    // A pointer that leaves the board for a moment (a menu, another window) is given a little while to come back.
    const t = setTimeout(() => { followKey = null; setFollowing(null); setSaid(followStopped(name, "left")); }, LEFT_MS);
    return () => clearTimeout(t);
  }, [following, followedHere]);
  useEffect(() => {
    if (!on) { setFollowing(null); return undefined; }
    const set = (k: string | null) => follow.current(k);
    followSet = set;
    return () => { if (followSet === set) followSet = null; followKey = null; };
  }, [on]);

  // Pressing a name follows that person; pressing the followed name again stops. (The keyboard's way is Shift+P: the
  // pointers are hidden from assistive technology, so the names are pressed here rather than made into buttons.)
  useEffect(() => {
    const l = layer.current;
    if (!on || !l) return undefined;
    const onPress = (e: MouseEvent) => {
      const who = e.target instanceof Element ? e.target.closest<HTMLElement>(".ptr-tag")?.closest<HTMLElement>("[data-key]") : null;
      const key = who?.dataset.key;
      if (key) follow.current(followKey === key ? null : key);
    };
    l.addEventListener("click", onPress);
    return () => l.removeEventListener("click", onPress);
  }, [on]);

  // Shift+P: follow the next person on the board, and after the last, stop.
  useEffect(() => {
    if (!on) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "P" || !e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.isComposing) return;
      if (typingIn(e.target) || document.querySelector('[role="menu"], [role="dialog"]')) return;
      const keys = [...tracks.current.values()].filter((t) => t.at).map((t) => t.key).sort();
      if (keys.length === 0 && followKey === null) return;
      e.preventDefault();
      follow.current(followNext(keys, followKey));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [on]);

  // Time alone changes moods, and a card can move under a still pointer (a card added above it, a lane opened).
  const any = tracks.current.size > 0;
  useEffect(() => {
    if (!on || !any) return;
    const t = setInterval(() => { restyle.current(); run.current(); }, CHECK_MS);
    return () => clearInterval(t);
  }, [on, any]);

  // A pointer drawn for the first time is placed before the browser paints it, then carries on gliding.
  useLayoutEffect(() => {
    if (!on) return;
    const still = motionLevel() !== "full";
    for (const tr of tracks.current.values()) paint(tr, still);
    run.current();
  }, [drawn, on]);
  useEffect(() => () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    if (stillWait.current !== null) clearTimeout(stillWait.current);
  }, []);
  // Forget the elements of pointers no longer drawn.
  useEffect(() => { for (const k of [...els.current.keys()]) if (!drawn.some((d) => d.key === k)) els.current.delete(k); }, [drawn]);

  if (!on) return null;
  return (
    <>
    <div ref={layer} class="ptrs" aria-hidden="true">
      {drawn.map((d) => (
        <span key={d.key} data-peer-hue={peerHue(d.hue)} data-mood={d.mood} data-edge={d.edge ?? undefined} data-huddled={d.lead ? undefined : "true"} data-followed={following === d.key ? "true" : undefined} data-key={d.key} class="ptr-who">
          <span class="ptr" ref={(el) => { const e = els.current.get(d.key) ?? { ptr: null, tag: null }; e.ptr = el; els.current.set(d.key, e); }}>
            <svg class="ptr-arrow" aria-hidden="true" viewBox="0 0 16 18" width="16" height="18"><path d="M1.5 1.2 1.7 14.6 5.4 11.3 7.9 16.8 10.4 15.7 7.9 10.3 12.9 10.1Z" /></svg>
          </span>
          <span
            class="ptr-tag"
            title={following === d.key ? undefined : `Follow ${d.name}`}
            ref={(el) => { const e = els.current.get(d.key) ?? { ptr: null, tag: null }; e.tag = el; els.current.set(d.key, e); }}
          >
            <span class="peer-glyph">{peerShape(d.hue)}</span><span class="ptr-name">{tagText(d.name, d.more)}</span>
          </span>
        </span>
      ))}
    </div>
    <PointMarks live={live} peers={peers} self={self} board={board} laneOf={laneOf} showLane={showLane} names={names} mouse={mouse} />
    {following !== null && (
      <FollowView
        followed={{ key: following, ...followedLook.current }}
        where={pointing.get(following)?.where ?? null}
        board={board}
        laneOf={laneOf}
        showLane={showLane}
        onStop={() => follow.current(null)}
      />
    )}
    <span class="sr-only" role="status" aria-live="polite">{said}</span>
    </>
  );
}

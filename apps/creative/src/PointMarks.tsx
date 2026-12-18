// Everyone's pointers (Labs): "look here". Anyone in a session can point at a card or a spot on the board, and for a
// few seconds everyone sees a ring open there in that person's colour, the card framed, and "Asha: look here" beside it.
//
// Pointing: P outside a field points where the mouse is over the board, or at the card the keyboard is on; a card's
// menu has "Point here for everyone" for a phone, where there is no pointer to aim. The point travels as a presence
// `live` extra (pointers.ts POINT_KEY, shared through liveExtra.ts so it never wipes a wave) and is taken down when it
// ends. Seeing: a point whose spot this screen does not show (scrolled out of its lane, or in a lane a phone does not
// show) becomes a small chip at that edge; pressing it brings the spot into view. A screen reader hears each point once,
// with the card's words. Calm: one point per person, three at most at once, and a person cannot point more than about
// once a second. Under reduced motion the ring does not ripple; the frame and the words are the same.
import { useEffect, useRef, useState } from "preact/hooks";
import { motionLevel, peerHue, peerShape, type CollabPeerLike } from "@mini/kit";
import type { LiveSession } from "@mini/sdk";
import { liveExtra, setLiveExtra } from "./liveExtra";
import { keepOffBoard } from "./calmPresence";
import { placePoint, type PointPlace } from "./pointerDom";
import {
  cardTarget, livePoint, placeOf, POINT_GAP_MS, POINT_KEY, POINT_MOUSE_MS, POINT_MS, pointSaid, pointsShown, pointTag, type Away, type Shown, type Where,
} from "./pointers";

// A point changes far more often than anything the board shows, so the board does not redraw for one (calmPresence.ts).
keepOffBoard(POINT_KEY);

/** How often the points are placed again while any shows (a list scrolled, a lane switched). */
const TICK_MS = 200;
/** A point fades out over its last stretch. */
const FADE_MS = 600;
/** Where P points on the card the keyboard is on: its middle. */
const CARD_MIDDLE = { x: 0.5, y: 0.5 } as const;

// The card menu's "Point here for everyone" reaches the mounted layer through here (one session shows at a time).
let pointCard: ((card: string) => void) | null = null;
/** Whether "Point here for everyone" can be offered now: the lab is on and a live room is open. */
export const canPointHere = (): boolean => pointCard !== null;
/** Point at a card for everyone, from its menu. */
export function pointHere(card: string): void { pointCard?.(card); }

/** A person in the room, with what they share for the moment (a wave, a point). */
export type LivePeer = CollabPeerLike & { live?: Record<string, unknown> | null };

interface Mark extends Shown { name: string | null; hue: number | null }

/** The last spot the mouse was over on the board, kept by the pointer layer for P. */
export interface MouseSpot { where: Where | null; at: number }

function typingIn(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}
const overlayOpen = () => document.querySelector('[role="menu"], [role="dialog"]') !== null;

const AWAY_TEXT: Record<Away, string> = { above: "↑", below: "↓", start: "‹", end: "›" };

export function PointMarks({ live, peers, self, board, laneOf, showLane, names, mouse }: {
  live: LiveSession | null;
  peers: readonly LivePeer[];
  self: string | undefined;
  board: { current: HTMLElement | null };
  laneOf?: (card: string) => string | undefined;
  /** Brings a lane into view on a screen that shows one lane at a time. */
  showLane?: (lane: string) => void;
  /** A card's words and a lane's name, for what a screen reader hears. */
  names?: { card(id: string): string | undefined; lane(id: string): string | undefined };
  mouse: { current: MouseSpot };
}) {
  const [marks, setMarks] = useState<Mark[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const [said, setSaid] = useState("");
  const seen = useRef(new Set<string>());
  const sentAt = useRef(0);
  const sentTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const laneOfRef = useRef(laneOf);
  laneOfRef.current = laneOf;

  const namesRef = useRef(names);
  namesRef.current = names;
  /** Words for a screen reader: the card's own words, or the lane's name. */
  const sayFor = (name: string | null, where: Where) => {
    const place = placeOf(where.target);
    const card = place?.kind === "card" ? namesRef.current?.card(place.id) ?? null : null;
    const lane = place?.kind === "lane" ? namesRef.current?.lane(place.id) ?? null : null;
    setSaid(pointSaid(name, card, lane));
  };

  // Pointing myself.
  const point = useRef<(where: Where) => void>(() => {});
  point.current = (where: Where) => {
    if (!live) return;
    const at = Date.now();
    if (at - sentAt.current < POINT_GAP_MS) return;
    sentAt.current = at;
    const n = at;
    try { setLiveExtra(live, POINT_KEY, { ...where, n }); } catch { /* a closed room */ }
    if (sentTimer.current) clearTimeout(sentTimer.current);
    sentTimer.current = setTimeout(() => {
      sentTimer.current = null;
      const mine = liveExtra(live, POINT_KEY) as { n?: number } | undefined;
      if (mine?.n === n) { try { setLiveExtra(live, POINT_KEY, null); } catch { /* a closed room */ } }
    }, POINT_MS);
    setMarks((was) => [...was, { key: `me:${n}`, who: "", where, since: at, name: null, hue: null }]);
    sayFor(null, where);
  };

  // P, and the card menu.
  useEffect(() => {
    if (!live) return undefined;
    pointCard = (card) => point.current({ target: cardTarget(card), ...CARD_MIDDLE });
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "p" || e.defaultPrevented || e.isComposing || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (typingIn(e.target) || overlayOpen()) return;
      const b = board.current;
      if (!b) return;
      const m = mouse.current;
      const focused = document.activeElement instanceof Element ? document.activeElement.closest<HTMLElement>("[data-card]") : null;
      let where: Where | null = null;
      if (m.where && Date.now() - m.at < POINT_MOUSE_MS) where = m.where;
      else if (focused?.dataset.card && b.contains(focused)) where = { target: cardTarget(focused.dataset.card), ...CARD_MIDDLE };
      else where = m.where;
      if (!where) return;
      e.preventDefault();
      point.current(where);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      pointCard = null;
    };
  }, [live, board, mouse]);

  // Take my point down when the layer goes (the lab switched off, the session closed).
  useEffect(() => () => {
    if (sentTimer.current) clearTimeout(sentTimer.current);
    if (live) { try { setLiveExtra(live, POINT_KEY, null); } catch { /* a closed room */ } }
  }, [live]);

  // Other people's points, each taken in once.
  useEffect(() => {
    const at = Date.now();
    const fresh: Mark[] = [];
    for (const p of peers) {
      if (self && p.id === self) continue;
      const pt = livePoint(p.live);
      if (!pt) continue;
      const key = `${p.session ?? p.id}:${pt.n}`;
      if (seen.current.has(key)) continue;
      seen.current.add(key);
      fresh.push({ key, who: p.session ?? p.id, where: { target: pt.target, x: pt.x, y: pt.y }, since: at, name: p.name, hue: p.hue });
    }
    if (seen.current.size > 400) seen.current = new Set([...seen.current].slice(-200));
    if (fresh.length === 0) return;
    setMarks((was) => [...was, ...fresh]);
    const last = fresh[fresh.length - 1];
    if (last) sayFor(last.name, last.where);
  }, [peers, self]);

  // While any point shows: place them again now and then, and let them go when their time is up.
  const showing = pointsShown(marks, now);
  const any = showing.length > 0;
  useEffect(() => {
    if (!any && marks.length === 0) return undefined;
    setNow(Date.now());
    const t = setInterval(() => {
      const at = Date.now();
      setNow(at);
      setMarks((was) => { const keep = was.filter((m) => at - m.since < POINT_MS); return keep.length === was.length ? was : keep; });
    }, TICK_MS);
    return () => clearInterval(t);
  }, [any, marks.length]);

  const b = board.current;
  const layer = b?.getBoundingClientRect();
  const box = layer ? { left: layer.left, top: layer.top, width: layer.width, height: layer.height } : null;
  const placed: { m: Mark; p: PointPlace }[] = [];
  if (b && box) for (const m of showing) { const p = placePoint(b, box, m.where, laneOfRef.current); if (p) placed.push({ m, p }); }
  const ripple = motionLevel() === "full";

  const bring = (p: PointPlace) => {
    if (p.away === "start" || p.away === "end") { if (p.lane) showLane?.(p.lane); }
    setTimeout(() => {
      const el = p.card ?? (p.lane ? board.current?.querySelector<HTMLElement>(`[data-lane="${CSS.escape(p.lane)}"]`) : null);
      el?.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: ripple ? "smooth" : "auto" });
    }, 0);
  };

  return (
    <>
      <div class="pts" aria-hidden="true">
        {placed.map(({ m, p }) => {
          const hue = m.hue === null ? undefined : peerHue(m.hue);
          const leaving = now - m.since > POINT_MS - FADE_MS;
          return (
            <span key={m.key} class="pt-who" data-peer-hue={hue} data-self={m.hue === null ? "true" : undefined} data-leaving={leaving ? "true" : undefined}>
              {p.frame && (
                <span class="pt-frame" style={{ left: `${p.frame.left}px`, top: `${p.frame.top}px`, width: `${p.frame.width}px`, height: `${p.frame.height}px` }} />
              )}
              {!p.away && (
                <span class="pt" data-ripple={ripple ? "true" : undefined} style={{ transform: `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)` }}>
                  <span class="pt-ring" /><span class="pt-ring" /><span class="pt-ring" />
                  <span class="pt-dot" />
                  <span class="pt-tag">{m.hue !== null && <span class="peer-glyph">{peerShape(m.hue)}</span>}{pointTag(m.name)}</span>
                </span>
              )}
            </span>
          );
        })}
      </div>
      <div class="pt-chips">
        {placed.filter(({ p }) => p.away).map(({ m, p }) => (
          <button
            key={m.key} type="button" class="pt-chip" data-away={p.away ?? undefined} data-peer-hue={m.hue === null ? undefined : peerHue(m.hue)}
            style={p.away === "above" || p.away === "below" ? { left: `${p.x.toFixed(1)}px`, top: `${p.y.toFixed(1)}px` } : { top: `${p.y.toFixed(1)}px` }}
            onClick={() => bring(p)}
          >
            {m.hue !== null && <span class="peer-glyph" aria-hidden="true">{peerShape(m.hue)}</span>}
            <span>{m.name ? `${m.name} is pointing` : "You pointed"}</span>
            <span aria-hidden="true">{AWAY_TEXT[p.away ?? "below"]}</span>
          </button>
        ))}
      </div>
      <span class="sr-only" role="status" aria-live="polite">{said}</span>
    </>
  );
}

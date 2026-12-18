// Sort together (Labs, hands.ts): the hands on the board, drawn over the lanes. Each person who is dragging a card shows
// as a small picture of that card gliding where their pointer is, tilted a little as if held, in their colour with their
// shape and name; the place it was lifted from is outlined in the same colour, and a card it is over, ready to take it
// into a stack, is ringed. When the drop takes, the stack settles with one pulse. Nothing here can be pressed or reached
// by the keyboard: it shows what other people do. A screen reader hears one line when someone picks a card up.
//
// `useMyHold` is the other half: while this person drags a card, it tells the room where (through the live session's
// own `setLive`, through liveExtra.ts, so what the rest of Creative shares is kept).
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { JSX } from "preact";
import type { LiveSession } from "@mini/sdk";
import { Icon, motionLevel, peerHue, peerShape } from "@mini/kit";
import {
  handsOf, HOLD_KEY, holdLive, holdingText, landedIn, landedText, LAND_WAIT_MS, released, sameHold, SETTLE_MS, unitOf,
  type Hand, type HandPeer, type Hold,
} from "./hands";
import { setLiveExtra } from "./liveExtra";
import "./HandsLayer.css";

/** The live session `useMyHold` shares through (a light test session may have no `setLive`). */
type LiveExtra = Pick<LiveSession, "setLive"> | Partial<Pick<LiveSession, "setLive">>;
/** Share under one key, keeping what the rest of Creative shares (liveExtra.ts). */
const share = (live: LiveExtra, key: string, value: unknown) => {
  if (typeof live.setLive === "function") setLiveExtra(live as LiveSession, key, value);
};

/**
 * While `dragging` names a card, follow the pointer over the board and share where it is: the lane under it, the point
 * in that lane, and the card it is about to stack onto (the one the board has marked `stack-over`). Stops sharing the
 * moment the drag ends, the lab is turned off or the board goes.
 */
export function useMyHold(on: boolean, live: LiveExtra | null, lanes: { current: HTMLElement | null }, dragging: string | null): void {
  const last = useRef<Hold | null>(null);
  useEffect(() => {
    if (!on || !live || dragging === null) return;
    const send = (h: Hold) => {
      if (sameHold(last.current, h)) return;
      last.current = h;
      share(live, HOLD_KEY, holdLive(h)[HOLD_KEY]);
    };
    send({ card: dragging });
    const doc = lanes.current?.ownerDocument ?? document;
    const onOver = (e: DragEvent) => {
      const board = lanes.current;
      const at = e.target instanceof Element ? e.target : null;
      const lane = at && board?.contains(at) ? at.closest<HTMLElement>(".lane[data-lane]") : null;
      if (!lane || !board?.contains(lane)) { send({ card: dragging }); return; }
      const r = lane.getBoundingClientRect();
      const h: Hold = { card: dragging, lane: lane.dataset.lane, x: unitOf(e.clientX, r.left, r.width), y: unitOf(e.clientY, r.top, r.height) };
      const onto = at?.closest<HTMLElement>(".card.stack-over[data-card]")?.dataset.card;
      if (onto && onto !== dragging) h.onto = onto;
      send(h);
    };
    doc.addEventListener("dragover", onOver, true);
    return () => {
      doc.removeEventListener("dragover", onOver, true);
      last.current = null;
      share(live, HOLD_KEY, null);
    };
  }, [on, live, lanes, dragging]);
}

export interface Box { left: number; top: number; width: number; height: number }
interface Placed { hand: Hand; home: Box | null; onto: Box | null; at: { x: number; y: number } | null }
interface Settle { key: string; top: string; hue: number; box: Box | null }

const near = (a: Box | null, b: Box | null) =>
  a === b || (a !== null && b !== null && Math.abs(a.left - b.left) < 0.5 && Math.abs(a.top - b.top) < 0.5 && Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5);
const samePlaced = (a: readonly Placed[], b: readonly Placed[]) =>
  a.length === b.length && a.every((p, i) => {
    const q = b[i];
    return q !== undefined && p.hand === q.hand && near(p.home, q.home) && near(p.onto, q.onto) &&
      (p.at === q.at || (p.at !== null && q.at !== null && Math.abs(p.at.x - q.at.x) < 0.5 && Math.abs(p.at.y - q.at.y) < 0.5));
  });

/** A card's box within the board, or null when the card is not drawn (in a closed stack, a hidden lane, off the board). */
export function cardBox(board: HTMLElement, origin: DOMRect, card: string): Box | null {
  const el = [...board.querySelectorAll<HTMLElement>(".card[data-card]")].find((c) => c.dataset.card === card);
  if (!el || el.closest("[hidden]")) return null;
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return null;
  return { left: r.left - origin.left, top: r.top - origin.top, width: r.width, height: r.height };
}

export interface HandsLayerProps {
  peers: readonly HandPeer[];
  meId: string;
  lanes: { current: HTMLElement | null };
  /** Whether the board shows this card (a card face down in a writing round is not on it). */
  onBoard: (id: string) => boolean;
  /** The words a card's picture shows. */
  textOf: (id: string) => string | null;
  /** The card on top of the stack a card is in, or the card itself. */
  topOf: (id: string) => string;
}

/** Draws nothing until someone else picks a card up. */
export function HandsLayer({ peers, meId, lanes, onBoard, textOf, topOf }: HandsLayerProps) {
  const hands = handsOf(peers, meId, onBoard);
  const handsKey = hands.map((h) => `${h.key}\u0001${h.hold.card}\u0001${h.hold.lane ?? ""}\u0001${h.hold.x ?? ""}\u0001${h.hold.y ?? ""}\u0001${h.hold.onto ?? ""}`).join("\u0002");
  const handsNow = useRef(hands);
  handsNow.current = hands;
  const [placed, setPlaced] = useState<readonly Placed[]>([]);
  const [settles, setSettles] = useState<readonly Settle[]>([]);
  const [said, setSaid] = useState<{ seq: number; text: string } | null>(null);
  const textNow = useRef(textOf);
  textNow.current = textOf;
  const topNow = useRef(topOf);
  topNow.current = topOf;

  // Where each hand is on this screen: measured after each change, and each frame while any hand is up, since the
  // board under it scrolls and reflows (a card lands, a lane grows) without the hand moving.
  useLayoutEffect(() => {
    const measure = () => {
      const board = lanes.current;
      const now = handsNow.current;
      if (!board || now.length === 0) { setPlaced((was) => (was.length === 0 ? was : [])); return; }
      const origin = board.getBoundingClientRect();
      const next: Placed[] = now.map((hand) => {
        const h = hand.hold;
        const lane = h.lane ? [...board.querySelectorAll<HTMLElement>(".lane[data-lane]")].find((l) => l.dataset.lane === h.lane) : undefined;
        let at: Placed["at"] = null;
        if (lane && !lane.hidden && h.x !== undefined && h.y !== undefined) {
          const r = lane.getBoundingClientRect();
          if (r.width > 0) at = { x: r.left - origin.left + h.x * r.width, y: r.top - origin.top + h.y * r.height };
        }
        return { hand, home: cardBox(board, origin, h.card), onto: h.onto ? cardBox(board, origin, h.onto) : null, at };
      });
      setPlaced((was) => (samePlaced(was, next) ? was : next));
    };
    measure();
    if (handsNow.current.length === 0) return;
    let frame = requestAnimationFrame(function loop() { measure(); frame = requestAnimationFrame(loop); });
    return () => cancelAnimationFrame(frame);
  }, [handsKey, lanes]);

  // One line for a screen reader when someone picks a card up: per hand and card, never per move.
  const told = useRef(new Set<string>());
  const heldKey = hands.map((h) => `${h.key}\u0001${h.hold.card}`).join("\u0002");
  const seq = useRef(0);
  useEffect(() => {
    const fresh = hands.filter((h) => !told.current.has(`${h.key}\u0001${h.hold.card}`));
    told.current = new Set(hands.map((h) => `${h.key}\u0001${h.hold.card}`));
    const [one] = fresh;
    if (fresh.length === 1 && one) setSaid({ seq: ++seq.current, text: holdingText(one.name, textNow.current(one.hold.card)) });
    else if (fresh.length > 1) setSaid({ seq: ++seq.current, text: `${fresh.length} people are moving cards` });
    // The hands' keys are what changed; the words are read from the latest hands.
  }, [heldKey]);

  // A hand that let go over a card: once the board shows the card in that stack, the stack settles in their colour. The
  // write can come a moment after the hand, so it waits a little; a drop that did not take settles nothing.
  const before = useRef<readonly Hand[]>([]);
  const waiting = useRef<{ hand: Hand; until: number }[]>([]);
  const settleTimers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => () => { for (const t of settleTimers.current) clearTimeout(t); }, []);
  useEffect(() => {
    const now = Date.now();
    for (const h of released(before.current, hands)) waiting.current.push({ hand: h, until: now + LAND_WAIT_MS });
    before.current = hands;
    const keep: typeof waiting.current = [];
    for (const w of waiting.current) {
      const top = landedIn(w.hand, topNow.current);
      if (top !== null) {
        const key = `${w.hand.key}\u0001${w.hand.hold.card}\u0001${now}`;
        const board = lanes.current;
        const box = board ? cardBox(board, board.getBoundingClientRect(), top) : null;
        if (motionLevel() === "full") {
          setSettles((was) => [...was, { key, top, hue: w.hand.hue, box }]);
          const t = setTimeout(() => { settleTimers.current.delete(t); setSettles((was) => was.filter((s) => s.key !== key)); }, SETTLE_MS);
          settleTimers.current.add(t);
        }
        setSaid({ seq: ++seq.current, text: landedText(w.hand.name, textNow.current(top)) });
      } else if (w.until > now) keep.push(w);
    }
    waiting.current = keep;
  });

  if (placed.length === 0 && settles.length === 0 && !said) return null;
  return (
    <>
      <div class="hands-layer" aria-hidden="true">
        {placed.map(({ hand, home, onto, at }) => {
          const hue = String(peerHue(hand.hue));
          const words = textOf(hand.hold.card);
          return (
            <div key={hand.key} class="hand" data-peer-hue={hue}>
              {home && (
                <div class="hand-home" style={boxStyle(home)}>
                  {!at && <span class="hand-name hand-name-home"><span class="hand-shape">{peerShape(hand.hue)}</span>{hand.name}</span>}
                </div>
              )}
              {onto && <div class="hand-onto" style={boxStyle(onto)}><span class="hand-onto-tag"><Icon name="layers" size={12} />Stack here</span></div>}
              {at && (
                <div class="hand-ghost" style={{ transform: `translate(${Math.round(at.x)}px, ${Math.round(at.y)}px)` }}>
                  <div class={`hand-ghost-card${onto ? " over" : ""}`}>
                    <span class="hand-name"><span class="hand-shape">{peerShape(hand.hue)}</span>{hand.name}</span>
                    {words && <span class="hand-words">{words}</span>}
                  </div>
                </div>
              )}
            </div>
          );
        })}
        {settles.map((s) => s.box && <div key={s.key} class="hand-settle" data-peer-hue={String(peerHue(s.hue))} style={boxStyle(s.box)} />)}
      </div>
      <span class="sr-only" aria-live="polite">{said && <span key={said.seq}>{said.text}</span>}</span>
    </>
  );
}

const boxStyle = (b: Box): JSX.CSSProperties => ({ left: `${Math.round(b.left)}px`, top: `${Math.round(b.top)}px`, width: `${Math.round(b.width)}px`, height: `${Math.round(b.height)}px` });

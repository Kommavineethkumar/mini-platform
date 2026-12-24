// Sort together (Labs, hands.ts): the groups other people are about to make with Find groups, drawn over the lanes. While
// someone has a group in view in their tray, its cards are ringed in their colour and threaded to the card they will
// gather onto, with a tag on that card saying who and under what name. When they press Group and the board shows the
// stack, the cards fly onto it on this screen too, in their colour, the same sweep the person pressing it sees. Nothing
// here can be pressed: it shows what other people do. A screen reader hears one line when a group is in view, one when
// it lands.
//
// `shareGather` is the other half: Session hands it the group in view in this person's tray (FindGroups' onLook).
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { LiveSession } from "@mini/sdk";
import { Icon, motionLevel, peerHue, peerShape } from "@mini/kit";
import type { Found } from "./clusters";
import { boxStyle, flightStyle, GATHER_MS, threadPath, type Flight } from "./FindGroups";
import { cardBox, type Box } from "./HandsLayer";
import {
  GATHER_KEY, gatheredIn, gatheredText, gatherLive, gatheringText, gathersOf, LAND_WAIT_MS, sameGather,
  type HandPeer, type PeerGather,
} from "./hands";
import { setLiveExtra } from "./liveExtra";
import { oneLine } from "./model";

/** Share the group in view in this person's tray, or take it down with null. Other Creative keys are kept. */
export function shareGather(live: Partial<Pick<LiveSession, "setLive">> | null, group: Pick<Found, "top" | "joins" | "name"> | null): void {
  if (!live || typeof live.setLive !== "function") return;
  setLiveExtra(live as LiveSession, GATHER_KEY, group ? gatherLive(group.top, group.joins, group.name) : null);
}

interface Drawn { peer: PeerGather; top: Box; joins: Box[]; cards: string[] }
interface Pending { peer: PeerGather; boxes: Map<string, Box>; until: number }

const sameBox = (a: Box, b: Box) => Math.abs(a.left - b.left) < 0.5 && Math.abs(a.top - b.top) < 0.5 && Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5;
const sameDrawn = (a: readonly Drawn[], b: readonly Drawn[]) =>
  a.length === b.length && a.every((d, i) => {
    const e = b[i];
    return e !== undefined && d.peer.key === e.peer.key && sameGather(d.peer.gather, e.peer.gather) && sameBox(d.top, e.top) &&
      d.joins.length === e.joins.length && d.joins.every((j, k) => { const f = e.joins[k]; return f !== undefined && sameBox(j, f); });
  });

export interface PeerGathersProps {
  peers: readonly HandPeer[];
  meId: string;
  lanes: { current: HTMLElement | null };
  onBoard: (id: string) => boolean;
  textOf: (id: string) => string | null;
  topOf: (id: string) => string;
}

/** Draws nothing until someone else has a group in view. */
export function PeerGathers({ peers, meId, lanes, onBoard, textOf, topOf }: PeerGathersProps) {
  const gathers = gathersOf(peers, meId, onBoard);
  const key = gathers.map((g) => `${g.key}\u0001${g.gather.top}\u0001${g.gather.cards.join("\u0001")}\u0001${g.gather.name ?? ""}`).join("\u0002");
  const now = useRef(gathers);
  now.current = gathers;
  const topNow = useRef(topOf);
  topNow.current = topOf;
  const textNow = useRef(textOf);
  textNow.current = textOf;
  const [drawn, setDrawn] = useState<readonly Drawn[]>([]);
  const [flights, setFlights] = useState<readonly (Flight & { hue: number })[]>([]);
  const [said, setSaid] = useState<{ seq: number; text: string } | null>(null);
  const seq = useRef(0);
  // The last place each group's cards were drawn: a card folds into its stack when it lands, so its flight starts here.
  const lastBoxes = useRef(new Map<string, Map<string, Box>>());

  useLayoutEffect(() => {
    const measure = () => {
      const board = lanes.current;
      const list = now.current;
      if (!board || list.length === 0) { setDrawn((was) => (was.length === 0 ? was : [])); return; }
      const origin = board.getBoundingClientRect();
      const next: Drawn[] = [];
      for (const peer of list) {
        const top = cardBox(board, origin, peer.gather.top);
        if (!top) continue;
        const boxes = new Map<string, Box>([[peer.gather.top, top]]);
        const joins: Box[] = [];
        const cards: string[] = [];
        for (const c of peer.gather.cards) {
          const b = cardBox(board, origin, c);
          if (!b) continue;
          joins.push(b);
          cards.push(c);
          boxes.set(c, b);
        }
        lastBoxes.current.set(peer.key, boxes);
        next.push({ peer, top, joins, cards });
      }
      setDrawn((was) => (sameDrawn(was, next) ? was : next));
    };
    measure();
    if (!key) return;
    const scroller = lanes.current?.closest<HTMLElement>(".creative-app") ?? window;
    scroller.addEventListener("scroll", measure, { passive: true, capture: true });
    window.addEventListener("resize", measure);
    return () => { scroller.removeEventListener("scroll", measure, { capture: true }); window.removeEventListener("resize", measure); };
  }, [key, lanes]);

  // One line when someone has a group in view: per person and group, not per keystroke of its name.
  const told = useRef(new Set<string>());
  const viewKey = gathers.map((g) => `${g.key}\u0001${g.gather.top}`).join("\u0002");
  useEffect(() => {
    const fresh = now.current.filter((g) => !told.current.has(`${g.key}\u0001${g.gather.top}`));
    told.current = new Set(now.current.map((g) => `${g.key}\u0001${g.gather.top}`));
    const [one] = fresh;
    if (one) setSaid({ seq: ++seq.current, text: gatheringText(one.name, one.gather) });
  }, [viewKey]);

  // A group that went out of view: once the board shows its cards in the stack, they fly onto it here too. The write can
  // come a moment after the tray lets go, so it waits a little; a group that was only looked at flies nowhere.
  const before = useRef<readonly PeerGather[]>([]);
  const waiting = useRef<Pending[]>([]);
  const flightTimers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => () => { for (const t of flightTimers.current) clearTimeout(t); }, []);
  useEffect(() => {
    const at = Date.now();
    for (const was of before.current) {
      const still = gathers.find((g) => g.key === was.key);
      if (still && sameGather(still.gather, was.gather)) continue;
      const boxes = lastBoxes.current.get(was.key);
      if (boxes) waiting.current.push({ peer: was, boxes, until: at + LAND_WAIT_MS });
    }
    before.current = gathers;
    const keep: Pending[] = [];
    for (const w of waiting.current) {
      const landed = gatheredIn(w.peer.gather, topNow.current);
      if (landed.length === 0) { if (w.until > at) keep.push(w); continue; }
      const board = lanes.current;
      const top = topNow.current(w.peer.gather.top);
      const to = board ? cardBox(board, board.getBoundingClientRect(), top) ?? w.boxes.get(top) : w.boxes.get(top);
      if (to && motionLevel() === "full") {
        const next = landed.flatMap((c, i) => {
          const from = w.boxes.get(c);
          return from ? [{ key: `${w.peer.key}:${c}:${at}`, from, to, words: oneLine(textNow.current(c) ?? "", 60), delay: i * 40, hue: w.peer.hue }] : [];
        });
        if (next.length > 0) {
          setFlights((was) => [...was, ...next]);
          const keys = new Set(next.map((f) => f.key));
          const t = setTimeout(() => { flightTimers.current.delete(t); setFlights((was) => was.filter((f) => !keys.has(f.key))); }, GATHER_MS + next.length * 40 + 80);
          flightTimers.current.add(t);
        }
      }
      setSaid({ seq: ++seq.current, text: gatheredText(w.peer.name, landed.length + 1, w.peer.gather.name) });
    }
    waiting.current = keep;
  });

  if (drawn.length === 0 && flights.length === 0 && !said) return null;
  return (
    <>
      <div class="gather-layer gather-peers" aria-hidden="true">
        {drawn.map((d) => (
          <div key={d.peer.key} class="gather-peer" data-peer-hue={String(peerHue(d.peer.hue))}>
            <svg class="gather-threads" aria-hidden="true">
              {d.joins.map((b, i) => <path key={d.cards[i]} class="gather-thread" d={threadPath(b, d.top)} pathLength={1} />)}
            </svg>
            {d.joins.map((b, i) => <div key={d.cards[i]} class="gather-ring" style={boxStyle(b)} />)}
            <div class="gather-ring top" style={boxStyle(d.top)}>
              <span class="gather-peer-tag">
                <span class="hand-shape">{peerShape(d.peer.hue)}</span>{d.peer.name}
                <Icon name="layers" size={12} />
                {d.peer.gather.name && <span class="gather-peer-name">{d.peer.gather.name}</span>}
              </span>
            </div>
          </div>
        ))}
        {flights.map((f) => (
          <div key={f.key} class="gather-flight gather-peer" data-peer-hue={String(peerHue(f.hue))} style={flightStyle(f)}>
            <span class="gather-flight-words">{f.words}</span>
          </div>
        ))}
      </div>
      <span class="sr-only" aria-live="polite">{said && <span key={said.seq}>{said.text}</span>}</span>
    </>
  );
}

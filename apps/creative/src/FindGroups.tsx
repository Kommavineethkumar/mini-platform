// Find groups (part of Sort together, clusters.ts): a tray above the lanes that offers the groups the board sees, each
// with a name you can change, and a press that gathers each group into one stack. While a group has the pointer or the
// keyboard, its cards on the board are ringed and drawn together by a thread to the card they will gather onto. When a
// group is made, a picture of each card flies onto that card, the way a hand sweeps cards into a pile, and the stack
// settles. Undo takes the whole step back. Nothing in the gather layer can be pressed: the tray is the way in.
import { createPortal } from "preact/compat";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { JSX } from "preact";
import { Button, Icon, IconButton, motionLevel } from "@mini/kit";
import { foundText, type Found } from "./clusters";
import { cardBox, type Box } from "./HandsLayer";
import { oneLine, STACK_NAME_MAX } from "./model";
import "./FindGroups.css";

/** How long the cards take to fly onto their top card. */
export const GATHER_MS = 420;
/** How many cards a row names before "and N more". */
const ROW_CARDS = 3;

export interface FindGroupsProps {
  found: readonly Found[];
  lanes: { current: HTMLElement | null };
  /** The words on a card. */
  textOf: (id: string) => string | null;
  /** Make these groups, each with the name it should have. */
  onGroup: (groups: readonly Found[]) => void;
  onClose: () => void;
  readonly?: boolean;
  /** The group in view changed (or there is none): the room is shown the same group in this person's colour. */
  onLook?: (group: Found | null) => void;
}

export interface Flight { key: string; from: Box; to: Box; words: string; delay: number }

/** The tray and, over the lanes, the threads of the group in view and the cards in flight. */
export function FindGroups({ found, lanes, textOf, onGroup, onClose, readonly, onLook }: FindGroupsProps) {
  const [names, setNames] = useState<Readonly<Record<string, string>>>({});
  const [look, setLook] = useState<string | null>(null);
  const [flights, setFlights] = useState<readonly Flight[]>([]);
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const tray = useRef<HTMLElement>(null);
  useLayoutEffect(() => { setTarget(lanes.current); }, [lanes]);
  // The tray takes the keyboard when it opens, so the next Tab is the first group.
  useEffect(() => { tray.current?.focus(); }, []);

  const flightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (flightTimer.current) clearTimeout(flightTimer.current); }, []);

  const named = (f: Found): Found => {
    if (f.named) return f;
    const n = oneLine(names[f.key] ?? f.name, STACK_NAME_MAX);
    return n === f.name ? f : { ...f, name: n };
  };

  const gather = (groups: readonly Found[]) => {
    const board = lanes.current;
    if (board && motionLevel() === "full") {
      const origin = board.getBoundingClientRect();
      const next: Flight[] = [];
      for (const g of groups) {
        const to = cardBox(board, origin, g.top);
        if (!to) continue;
        g.joins.forEach((id, i) => {
          const from = cardBox(board, origin, id);
          if (from) next.push({ key: `${g.key}:${id}`, from, to, words: oneLine(textOf(id) ?? "", 60), delay: i * 40 });
        });
      }
      if (next.length > 0) {
        setFlights(next);
        if (flightTimer.current) clearTimeout(flightTimer.current);
        flightTimer.current = setTimeout(() => setFlights([]), GATHER_MS + next.length * 40 + 80);
      }
    }
    setLook(null);
    onGroup(groups.map(named));
  };

  const lookAt = found.find((f) => f.key === look) ?? null;
  // The room sees the group in view as it is named; the tray closing takes it down.
  const shared = lookAt ? named(lookAt) : null;
  const sharedKey = shared ? `${shared.top}\u0001${shared.joins.join("\u0001")}\u0001${shared.name}` : "";
  const sharedNow = useRef(shared);
  sharedNow.current = shared;
  const lookNow = useRef(onLook);
  lookNow.current = onLook;
  useEffect(() => { lookNow.current?.(sharedNow.current); }, [sharedKey]);
  useEffect(() => () => { lookNow.current?.(null); }, []);
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
    e.preventDefault();
    onClose();
  };

  return (
    <>
      <section ref={tray} class="find-groups" aria-label="Groups found" tabIndex={-1} onKeyDown={onKey}>
        <header class="find-groups-head">
          <Icon name="layers" size={14} />
          <span class="find-groups-title" role="status">{foundText(found.length)}</span>
          {found.length > 1 && !readonly && <Button size="sm" kind="primary" onClick={() => gather(found)}>Group all</Button>}
          <IconButton icon="x" label="Close groups found" onClick={onClose} />
        </header>
        {found.length === 0 && <p class="find-groups-empty muted">Cards that share a word go together here. Add a few more, or stack them by hand.</p>}
        {found.length > 0 && (
          <ul class="find-groups-list">
            {found.map((f) => {
              const words = f.cards.map((id) => textOf(id)).filter((t): t is string => !!t);
              const rest = words.length - ROW_CARDS;
              return (
                <li key={f.key} class={`find-group${look === f.key ? " looking" : ""}`}
                  onPointerEnter={() => setLook(f.key)} onPointerLeave={() => setLook((l) => (l === f.key ? null : l))}
                  onFocusIn={() => setLook(f.key)} onFocusOut={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setLook((l) => (l === f.key ? null : l)); }}>
                  {f.named || readonly
                    ? <span class="find-group-name">{f.name}</span>
                    : <input class="inp find-group-name" aria-label={`Name for the group of ${words.length} cards`} value={names[f.key] ?? f.name} maxLength={STACK_NAME_MAX}
                        onInput={(e) => { const v = e.currentTarget.value; setNames((n) => ({ ...n, [f.key]: v })); }}
                        onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); gather([f]); } }} />}
                  <span class="find-group-cards">
                    {words.slice(0, ROW_CARDS).map((w, i) => <span key={i} class="find-group-card">{oneLine(w, 28)}</span>)}
                    {rest > 0 && <span class="find-group-more muted">{`and ${rest} more`}</span>}
                  </span>
                  {!readonly && <Button size="sm" icon="layers" label={`Group ${words.length} cards as ${named(f).name}`} onClick={() => gather([f])}>Group</Button>}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {target && createPortal(<GatherLayer lanes={lanes} look={lookAt} flights={flights} />, target)}
    </>
  );
}

/** Over the lanes: the group in view, ringed and threaded to its top card, and the cards flying onto it. */
function GatherLayer({ lanes, look, flights }: { lanes: { current: HTMLElement | null }; look: Found | null; flights: readonly Flight[] }) {
  const [boxes, setBoxes] = useState<{ top: Box; joins: Box[] } | null>(null);
  const lookKey = look ? `${look.key}\u0001${look.top}\u0001${look.joins.join("\u0001")}` : "";
  const lookNow = useRef(look);
  lookNow.current = look;
  useLayoutEffect(() => {
    const measure = () => {
      const board = lanes.current;
      const f = lookNow.current;
      if (!board || !f) { setBoxes(null); return; }
      const origin = board.getBoundingClientRect();
      const top = cardBox(board, origin, f.top);
      const joins = f.joins.map((id) => cardBox(board, origin, id)).filter((b): b is Box => b !== null);
      setBoxes(top ? { top, joins } : null);
    };
    measure();
    if (!lookKey) return;
    // The board can scroll under the group while it is in view.
    const scroller = lanes.current?.closest<HTMLElement>(".creative-app") ?? window;
    scroller.addEventListener("scroll", measure, { passive: true, capture: true });
    window.addEventListener("resize", measure);
    return () => { scroller.removeEventListener("scroll", measure, { capture: true }); window.removeEventListener("resize", measure); };
  }, [lookKey, lanes]);

  if (!boxes && flights.length === 0) return null;
  return (
    <div class="gather-layer" aria-hidden="true">
      {boxes && (
        <>
          <svg class="gather-threads" aria-hidden="true">
            {boxes.joins.map((b, i) => <path key={i} class="gather-thread" d={threadPath(b, boxes.top)} pathLength={1} />)}
          </svg>
          {boxes.joins.map((b, i) => <div key={i} class="gather-ring" style={boxStyle(b)} />)}
          <div class="gather-ring top" style={boxStyle(boxes.top)} />
        </>
      )}
      {flights.map((f) => (
        <div key={f.key} class="gather-flight" style={flightStyle(f)}>
          <span class="gather-flight-words">{f.words}</span>
        </div>
      ))}
    </div>
  );
}

/** A thread that sags a little, like string between two pins, from the middle of one card to the middle of another. */
export function threadPath(from: Box, to: Box): string {
  const a = { x: from.left + from.width / 2, y: from.top + from.height / 2 }, t = { x: to.left + to.width / 2, y: to.top + to.height / 2 };
  const cx = (a.x + t.x) / 2, cy = Math.max(a.y, t.y) + Math.min(48, Math.abs(a.x - t.x) / 4 + 12);
  return `M${a.x},${a.y} Q${cx},${cy} ${t.x},${t.y}`;
}

/** The custom properties a card in flight reads (FindGroups.css, creative-gather). */
export const flightStyle = (f: Flight): JSX.CSSProperties => ({
  ...boxStyle(f.to), "--fx": `${Math.round(f.from.left - f.to.left)}px`, "--fy": `${Math.round(f.from.top - f.to.top)}px`,
  "--fw": String(f.from.width / Math.max(1, f.to.width)), "--fh": String(f.from.height / Math.max(1, f.to.height)), "--fd": `${f.delay}ms`, "--fdur": `${GATHER_MS}ms`,
} as JSX.CSSProperties);

export const boxStyle = (b: Box): JSX.CSSProperties => ({ left: `${Math.round(b.left)}px`, top: `${Math.round(b.top)}px`, width: `${Math.round(b.width)}px`, height: `${Math.round(b.height)}px` });

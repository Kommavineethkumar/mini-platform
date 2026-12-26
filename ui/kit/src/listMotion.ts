// Rows that arrive, leave and change place in a list. A row that is deleted, added, pinned or moved used to be there in
// one frame and somewhere else in the next, and the eye had to work out which row went and what closed the gap. With
// useListMotion the row that left fades where it stood, the others slide the short way to their new places, a new row
// settles into the room they made, and a row that jumped the queue travels there on top of the rest.
//
// The layout is final before anything moves (FLIP), so nothing is waited on and every row takes presses at once.
// What stands around the list follows too: a heading or a footer between its rows, the next card, the next section, at every
// level of the page (neighbours.ts). All lists that one press changed are worked out together, so nothing goes its way twice.
//
// It runs only as the answer to something the person did (acted.ts): never on first paint, on a refresh, for a change
// made elsewhere, or while they type in a search. A change too large to follow row by row settles as a whole instead.
// Reduced motion keeps the fades and drops every slide; motion off does nothing.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { personActed } from "./acted";
import { leaveRow, sameLook, type RowPlace } from "./exit";
import { begun, drawnOff, further, land, play, pushedSince, slide, slidesBegun } from "./flight";
import { toMs } from "./ms";
import { motionLevel } from "./motion";
import { ASIDE, beside, FEW, isEl, landIfScrolled, placedElsewhere, places, type Place } from "./neighbours";
import { SETTLE_SM, settle } from "./settle";

/** The most rows that may arrive, or leave, one by one. More than this at once is a new list, not a changed one. */
export const LIST_FEW = 6;
/** The most rows that may overtake others at once; a list sorted another way settles as a whole. */
export const LIST_CROSS = 3;
/** Lists longer than this are left alone: measuring them costs more than the motion explains. */
export const LIST_MAX = 400;

export interface ListMotionOptions {
  /** Which rows take part, inside the container. Default: everything that carries `data-flip-key`. */
  selector?: string;
  /** What the list is showing: its folder, filter, tab or search. When this changes the rows are other rows, so the list settles as a whole and none of them slides. */
  view?: string;
  /** Anything else that moves rows without adding or removing one: the row that is unfolded. */
  layout?: string;
  /**
   * Whether the rows have been read. A page opens on a press, so the first rows it reads would arrive as if the person had just added
   * them: until a render with `ready` was drawn, rows are simply there. Leave it out for a list that is complete when it is first drawn.
   */
  ready?: boolean;
  /** Keep this one change still: rows that came or went by themselves, though a press was just made for something else. */
  still?: boolean;
  /** The rows are whole columns, each scrolled to a place of its own: they go sideways only, never the way they are scrolled. */
  aside?: boolean;
}

interface Row extends RowPlace {
  el: HTMLElement;
  parent: HTMLElement | null;
  /** A row about to go, as it looks now: a table that numbers its rows shows the next row in the same element a moment later. */
  look?: HTMLElement;
}

/** Pure: the keys that kept their order relative to each other (a longest increasing run); the others overtook them. */
export function keptOrder(before: readonly string[], after: readonly string[]): Set<string> {
  const at = new Map(before.map((k, i) => [k, i]));
  const seq = after.filter((k) => at.has(k));
  const tails: number[] = [];
  const prev: number[] = [];
  seq.forEach((k, i) => {
    const v = at.get(k) as number;
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if ((at.get(seq[tails[mid] as number] as string) as number) < v) lo = mid + 1; else hi = mid; }
    prev[i] = lo > 0 ? (tails[lo - 1] as number) : -1;
    tails[lo] = i;
  });
  const out = new Set<string>();
  for (let i = tails.length ? (tails[tails.length - 1] as number) : -1; i >= 0; i = prev[i] as number) out.add(seq[i] as string);
  return out;
}

const rowsOf = (root: HTMLElement, selector: string) => [...root.querySelectorAll<HTMLElement>(selector)].filter((el) => !el.closest("[data-exit]"));

/** Where every row is. `next`, before a change, are the rows about to be drawn: one that is not among them also keeps its look, and a table's its cells. */
function measure(root: HTMLElement, selector: string, keys: readonly string[], next?: readonly string[], place?: (el: Element) => Place & { w: number }): Map<string, Row> {
  const out = new Map<string, Row>();
  rowsOf(root, selector).forEach((el, i) => {
    const k = el.dataset.flipKey ?? keys[i];
    if (k === undefined || out.has(k)) return;
    if (place) { out.set(k, { el, parent: el.parentElement, ...place(el) }); return; }
    const r = el.getBoundingClientRect();
    out.set(k, { el, parent: el.parentElement, x: r.left, y: r.top, w: r.width, h: r.height });
  });
  if (!next) return out;
  const stay = new Set(next), gone = [...out].filter(([k]) => !stay.has(k));
  if (gone.length <= LIST_FEW) for (const [, row] of gone) {
    if (row.el.tagName === "TR") row.cells = [...row.el.children].map((c) => c.getBoundingClientRect().width);
    land(row.el);
    row.look = sameLook(row.el);
  }
  return out;
}

/** The colour behind `el`: the nearest solid fill. Null where that is not a plain colour (glass, a picture). */
function ground(el: HTMLElement): string | null {
  for (let n: HTMLElement | null = el.parentElement; n; n = n.parentElement) {
    const cs = getComputedStyle(n);
    if (cs.backgroundImage !== "none") return null;
    const c = cs.backgroundColor;
    if (!c || c === "transparent" || /[,/]\s*0\)$/.test(c)) continue;
    return /^rgba\(|\/\s*[\d.]+%?\)$/.test(c) ? null : c;
  }
  return null;
}

/** For the length of a flight, a row that passes over others is above them and covers their words. Returns the undo. */
function lift(el: HTMLElement): () => void {
  const was = { position: el.style.position, zIndex: el.style.zIndex, background: el.style.background, transition: el.style.transition };
  const cs = getComputedStyle(el);
  if (cs.position === "static") el.style.position = "relative";
  el.style.zIndex = "1";
  // On a plane that is not drawn as a plain fill (a tinted or clear sidebar) the list says what stands for it.
  const under = cs.getPropertyValue("--list-ground").trim() || ground(el);
  if (under && cs.backgroundImage === "none") {
    const own = cs.backgroundColor;
    // Rows ease their hover colour; the cover must be there, and gone, in one frame or words show through and the row blinks.
    el.style.transition = "none";
    el.style.background = `linear-gradient(${own}, ${own}), ${under}`;
  }
  return () => {
    el.style.position = was.position; el.style.zIndex = was.zIndex; el.style.background = was.background;
    if (el.isConnected) void getComputedStyle(el).backgroundColor;
    el.style.transition = was.transition;
  };
}

/** A list that a press changed: its rows and what stands around it, read before the change. */
interface Change {
  root: HTMLElement;
  was: Map<string, Row>;
  /** Boxes inside the list that hold rows (a group, a card), and what else is in there (its heading, a footer). */
  groups: Map<HTMLElement, Place>;
  inside: Map<HTMLElement, Place>;
  outside: Map<HTMLElement, Place>;
  /** What holds the list, as it stood then. A list deeper in the page is read after what is above it has already changed, so one move can count in one list and not in another. */
  above: Map<HTMLElement, Place>;
  /** How far down the list, and each box in it that holds rows, was scrolled. */
  scrolled: Map<HTMLElement, number>;
  /** Its turn among the lists read for one press: the first one read what they share before any of it changed. */
  turn: number;
  /** Which slides it saw as they are drawn (flight.ts). */
  read: number;
  selector: string;
  keys: readonly string[];
  /** It shows other rows now. */
  swapped: boolean;
  aside: boolean;
}

/** Where `el` is laid out now, whatever a slide begun a moment ago makes of it. */
function placeOf(el: Element): Place & { w: number } {
  const r = el.getBoundingClientRect(), off = drawnOff(el);
  return { x: r.left - off.dx, y: r.top - off.dy, w: r.width, h: r.height };
}

/** Where the rest of the page around the rows stands. */
function readAround(root: HTMLElement, rows: Iterable<Row>): Pick<Change, "groups" | "inside" | "outside" | "above"> {
  const groups = new Map<HTMLElement, Place>(), inside = new Map<HTMLElement, Place>(), outside = new Map<HTMLElement, Place>(), above = new Map<HTMLElement, Place>();
  const isRow = new Set<Element>(), holds = new Set<Element>(), rest: Element[] = [];
  for (const { el } of rows) {
    isRow.add(el);
    for (let n = el.parentElement; n && n !== root && !holds.has(n); n = n.parentElement) holds.add(n);
  }
  const look = (box: Element) => {
    for (const c of box.children) {
      if (isRow.has(c)) continue;
      if (!holds.has(c)) { rest.push(c); continue; }
      const r = c.getBoundingClientRect();
      groups.set(c as HTMLElement, { x: r.left, y: r.top, h: r.height });
      look(c);
    }
  };
  look(root);
  places(rest, inside);
  places(beside(root), outside);
  for (let n: HTMLElement | null = root; n && n !== document.body; n = n.parentElement) { const r = n.getBoundingClientRect(); above.set(n, { x: r.left, y: r.top, h: r.height }); }
  return { groups, inside, outside, above };
}

/** How far down the list itself, and each box in it that holds one of these rows, is scrolled now. */
function scrollsOf(root: HTMLElement, rows: Iterable<Row>): Map<HTMLElement, number> {
  const out = new Map<HTMLElement, number>([[root, root.scrollTop]]);
  for (const { parent } of rows) for (let n = parent; n && !out.has(n); n = n.parentElement) out.set(n, n.scrollTop);
  return out;
}

/**
 * A list that is its own scroll box can answer the change by showing the row it is about (a new tab at the end, a row the keyboard
 * moved): the browser puts it there in one frame, and rows read before that would all slide the whole way, past the window's edge.
 * So their old places go with the scroll, and only what changed place in the list moves. Scrolled up because the list became too
 * short for where it was, nothing was asked for: the rows above come down into the room, as they are seen to.
 */
function withScroll(c: Change): void {
  const by = new Map<HTMLElement, number>();
  for (const [box, top] of c.scrolled) {
    const d = box.scrollTop - top;
    if (Math.abs(d) >= 0.5 && !(d < 0 && box.scrollTop >= box.scrollHeight - box.clientHeight - 1)) by.set(box, d);
  }
  if (!by.size) return;
  const went = (el: HTMLElement | null) => { let d = 0; for (let n = el; n; n = n === c.root ? null : n.parentElement) d += by.get(n) ?? 0; return d; };
  for (const r of c.was.values()) r.y -= went(r.parent?.isConnected ? r.parent : c.root);
  for (const m of [c.groups, c.inside]) for (const [el, at] of m) if (el.isConnected) at.y -= went(el.parentElement);
}

/** The boxes around a list, and those in it that hold rows, that take a scroll bar only when they need one, and do not need one now. */
function barless(c: Change): HTMLElement[] {
  const boxes = new Set(c.scrolled.keys());
  for (let n: HTMLElement | null = c.root; n && n !== document.body; n = n.parentElement) boxes.add(n);
  const out: HTMLElement[] = [];
  for (const n of boxes) {
    held.get(n)?.();
    if (n.scrollHeight <= n.clientHeight + 1 && getComputedStyle(n).overflowY === "auto") out.push(n);
  }
  return out;
}

/**
 * Whether an edge of `box` came in with this change and every row was seen in it before. Its rows then start outside it, in the room
 * it gave up (a list at the foot of a column gives it up at its top), and would be cut off at its new edge.
 */
function gaveRoom(box: HTMLElement, c: Change): boolean {
  const old = c.above.get(box), now = placeOf(box);
  if (!old || (old.y > now.y - 0.5 && old.y + old.h < now.y + now.h + 0.5)) return false;
  return [...c.was.values()].every((r) => r.y >= old.y - 0.5 && r.y + r.h <= old.y + old.h + 0.5);
}

/** Boxes that show no scroll bar for a moment, each with the function that gives it back. */
const held = new Map<HTMLElement, () => void>();

/**
 * Rows that come up from below start outside a box that has already become shorter, and it would show a scroll bar for as long as
 * they are under way. A box whose content fits has nothing to scroll, so it takes no bar in that time. `open`: it does not cut off
 * what it holds either.
 */
function noPassingBar(box: HTMLElement, ms: number, open: boolean): void {
  const { overflowX, overflowY } = box.style;
  if (open) box.style.overflowX = "visible";
  box.style.overflowY = open ? "visible" : "hidden";
  const timer = setTimeout(() => free(), ms);
  const free = () => { clearTimeout(timer); held.delete(box); box.style.overflowX = overflowX; box.style.overflowY = overflowY; };
  held.set(box, free);
}

/** How far from its place `at` a thing starts, and the list it was read with. */
interface Shift { dx: number; dy: number; at: Place; of: Change; lifted?: boolean }

function run(changes: readonly Change[], pushed: ReadonlyMap<HTMLElement, number>): void {
  const level = motionLevel();
  const first = changes[0]?.root;
  if (!first || level === "off" || document.visibilityState === "hidden" || typeof first.animate !== "function") return;
  const cs = getComputedStyle(first);
  const token = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  const vh = window.innerHeight;
  const seen = (y: number, h: number) => y + h > 0 && y < vh;
  const full = level === "full";
  const duration = full ? toMs(token("--dur-settle", ""), 320) : toMs(token("--dur-base", ""), 90);
  const easing = full ? token("--ease-settle", "cubic-bezier(.22,1,.36,1)") : "linear";
  const step = full ? toMs(token("--t-stagger", ""), 14) : 0;

  // How far each thing is drawn from where it is laid out now, as the eye should first find it. Everything is worked out before
  // anything is started: a flight, or the lift of a row, must not disturb what the next one measures.
  const shifts = new Map<HTMLElement, Shift>();
  const taken = new Set<Element>();
  const ghosts: (() => void)[] = [], arrivals: (() => void)[] = [];
  const around: { el: HTMLElement; was: Place; of: Change; outside: boolean }[] = [];
  const bars = new Map<HTMLElement, boolean>();
  let top = Number.POSITIVE_INFINITY, longest = duration;

  for (const c of changes) {
    const { root, was } = c;
    const after = measure(root, c.selector, c.keys, undefined, placeOf);
    for (const { el } of after.values()) taken.add(el);
    if (c.swapped) { settle(root, SETTLE_SM); continue; }
    const wasKeys = [...was.keys()], keys = [...after.keys()];
    const left = wasKeys.filter((k) => !after.has(k)), came = keys.filter((k) => !was.has(k));
    const kept = keptOrder(wasKeys, keys);
    const crossed = keys.filter((k) => was.has(k) && !kept.has(k));
    for (const box of barless(c)) bars.set(box, gaveRoom(box, c));
    for (const [el, at] of c.outside) around.push({ el, was: at, of: c, outside: true });
    if (left.length > LIST_FEW || came.length > LIST_FEW || crossed.length > LIST_CROSS) { settle(root, SETTLE_SM); continue; }

    // A group that only changed place goes there as a whole, its rows in it. One that a row joined or passed through does not.
    const mixed = new Set<Element>();
    const regrouped = keys.filter((k) => was.has(k) && was.get(k)?.parent !== after.get(k)?.parent);
    for (const k of [...came, ...crossed, ...regrouped]) for (let n = after.get(k)?.el.parentElement; n && n !== root; n = n.parentElement) mixed.add(n);
    for (const [el, at] of c.groups) if (!mixed.has(el) && Math.abs(placeOf(el).h - at.h) < 0.5) around.push({ el, was: at, of: c, outside: false });
    for (const [el, at] of c.inside) around.push({ el, was: at, of: c, outside: false });

    for (const k of left) {
      const r = was.get(k) as Row;
      if (!seen(r.y, r.h)) continue;
      // What holds the row is slid as well: the copy goes with it, and must start where the row stood all the same.
      ghosts.push(() => { const by = carried(r.parent?.isConnected ? r.parent : root, c, true); leaveRow(r.look ?? r.el, r.parent, { ...r, x: r.x - by.dx, y: r.y - by.dy }, root); });
    }
    if (full) for (const k of keys) {
      const now = after.get(k) as Row, old = was.get(k);
      if (!old) continue;
      // A row held at its right edge that became wider or narrower stands still sideways.
      const dx = Math.abs(old.x + old.w - now.x - now.w) < 0.5 ? 0 : old.x - now.x, dy = c.aside ? 0 : old.y - now.y;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
      // A row that travels only outside the window has nothing to show.
      if (Math.max(now.y, old.y) + now.h <= 0 || Math.min(now.y, old.y) >= vh) continue;
      shifts.set(now.el, { dx, dy, at: now, of: c, lifted: !kept.has(k) });
      if (dy > 0) top = Math.min(top, old.y);
    }
    // A new row waits a beat, so it lands in the room the others have made for it and not on top of them.
    const wait = full && keys.length > came.length ? toMs(token("--dur-fast", ""), 70) : 0;
    came.forEach((k, i) => {
      const { el, y, h } = after.get(k) as Row;
      if (!seen(y, h)) return;
      const from = full ? { opacity: 0, transform: `scale(${token("--motion-settle", ".97")})` } : { opacity: 0 };
      longest = Math.max(longest, duration + wait + i * step);
      arrivals.push(() => play(el, [from, full ? { opacity: 1, transform: "none" } : { opacity: 1 }], { duration, easing, delay: wait + i * step, fill: "backwards" }));
    });
  }

  const follow: HTMLElement[] = [], rising: Shift[] = [];
  if (full) for (const { el, was, of, outside } of around) {
    if (taken.has(el) || shifts.has(el) || !el.isConnected) continue;
    const r = placeOf(el), dy = further(was.y - r.y, pushed.get(el) ?? 0);
    if (Math.abs(dy) < 0.5 || Math.abs(was.x - r.x) > ASIDE || (r.w === 0 && r.h === 0)) continue;
    if (Math.max(r.y, was.y) + r.h <= 0 || Math.min(r.y, was.y) >= vh || placedElsewhere(el)) continue;
    // A scrolled box that took the room (its lower edge stayed) keeps to it, and what it holds slides inside: it would cover what is under it.
    const fills = Math.abs(was.y + was.h - r.y - r.h) < 0.5 && getComputedStyle(el).overflowY !== "visible";
    const go = fills ? [...el.children].filter(isEl).slice(0, FEW).filter((n) => !shifts.has(n) && !taken.has(n) && !placedElsewhere(n)) : [el];
    if (dy > 0) top = Math.min(top, was.y);
    for (const n of go) {
      if (n !== el) land(n);
      const s: Shift = { dx: 0, dy, at: n === el ? r : placeOf(n), of };
      shifts.set(n, s);
      follow.push(n);
      if (dy > 0 && outside) rising.push(s);
    }
  }
  // What comes up from far below starts just under the window's edge: the rest of the way is not seen, only felt as speed.
  if (top !== Number.POSITIVE_INFINITY && top > vh) for (const s of rising) s.dy -= top - vh;

  /**
   * How much of the way of a thing in `el`, read with `c`, is the way of what holds it, which is slid itself. `drawn`: only what is
   * still to be slid counts, since the thing is put where it was seen, on a page that a fold has already set moving.
   */
  function carried(el: Element | null, c: Change, drawn = false): { dx: number; dy: number } {
    for (let n = el as HTMLElement | null; n && n !== document.body; n = n.parentElement) {
      const s = shifts.get(n), other = s || drawn ? undefined : begun(n); // A fold set the other one moving (unfold.ts).
      if (!s && !other) continue;
      const stood = s?.of === c ? undefined : c.above.get(n);
      if (!stood) return (s ?? other) as Shift;
      const at = s?.at ?? placeOf(n), off = other ?? { dx: 0, dy: 0 };
      return { dx: s && !s.dx ? 0 : stood.x - at.x + off.dx, dy: stood.y - at.y + off.dy };
    }
    return { dx: 0, dy: 0 };
  }

  for (const f of ghosts) f();
  let moves = 0;
  for (const [el, s] of shifts) {
    const by = carried(el.parentElement, s.of), dx = s.dx - by.dx, dy = s.dy - by.dy;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
    moves++;
    slide(el, dx, dy, { duration, easing }, s.lifted ? lift(el) : undefined, (box) => s.of.above.get(box)?.y);
  }
  for (const f of arrivals) f();
  if (moves || ghosts.length) for (const [box, open] of bars) noPassingBar(box, longest + 30, open);
  if (follow.length) for (const { root } of changes) landIfScrolled(root, follow);
}

// One press can change several lists at once, each with a hook of its own. The lists read in one render are answered together, by
// the last of them to be drawn; when one never is, the rest do not wait for it past this turn.
const reading = new Set<object>();
let drawn: Change[] = [];

function answer(): void {
  const changes = drawn.sort((a, b) => a.turn - b.turn);
  drawn = [];
  if (!changes.length) return;
  // What a fold that changed in the same press has set moving already (unfold.ts).
  const pushed = new Map<HTMLElement, number>();
  for (const c of changes) {
    for (const { el } of c.was.values()) land(el);
    for (const m of [c.groups, c.inside, c.outside]) for (const el of m.keys()) {
      const by = pushedSince(el, c.read);
      if (by) pushed.set(el, by);
      land(el);
    }
  }
  for (const c of changes) if (!c.swapped) withScroll(c);
  run(changes, pushed);
}

/**
 * Moves the rows of a list, and what stands around it, when the person adds, removes, pins or reorders one (see the file comment).
 * `keys` are the rows as rendered, in order; give each row `data-flip-key={key}` (or a `selector` that matches rows in that order).
 * The rows may sit in several groups inside `container`: one that changes group travels there.
 */
export function useListMotion(container: RefObject<HTMLElement | null>, keys: readonly string[], opts: ListMotionOptions = {}): void {
  const { selector = "[data-flip-key]", view = "", layout = "", ready = true, still = false, aside = false } = opts;
  const rows = keys.length > LIST_MAX ? String(keys.length) : keys.join("\u0001");
  const sig = `${view}\u0002${layout}\u0002${rows}`;
  const last = useRef({ sig, view, keys });
  const before = useRef<Omit<Change, "root" | "selector" | "keys" | "swapped" | "aside"> | null>(null);
  const read = useRef(false);
  // The places to come from are read while the old rows are still on the page: a render runs before its own changes
  // reach the document. Rows under way are read where they are drawn, so a second change carries on from there.
  if (sig !== last.current.sig && !before.current && read.current && ready && !still) {
    const root = container.current;
    if (root && keys.length <= LIST_MAX && last.current.keys.length <= LIST_MAX && motionLevel() !== "off" && personActed()) {
      const was = measure(root, selector, last.current.keys, keys);
      const alone = motionLevel() !== "full" || last.current.view !== view;
      before.current = { was, scrolled: scrollsOf(root, was.values()), turn: reading.size, read: slidesBegun(), ...(alone ? { groups: new Map(), inside: new Map(), outside: new Map(), above: new Map() } : readAround(root, was.values())) };
      if (!reading.size) queueMicrotask(() => { reading.clear(); answer(); });
      reading.add(before);
    }
  }
  useLayoutEffect(() => {
    const swapped = last.current.view !== view;
    last.current = { sig, view, keys };
    const was = before.current, root = container.current;
    before.current = null;
    if (!was) return;
    if (root) drawn.push({ root, ...was, selector, keys, swapped, aside });
    reading.delete(before);
    if (!reading.size) answer();
  }, [sig]);
  useLayoutEffect(() => { read.current = ready; });
}

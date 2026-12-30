// Idea maps (Labs; links.ts): the links between cards, drawn over the lanes.
//
// The lines are measured from the cards on screen, so they follow a card wherever it goes: to another lane, up the lane
// when its votes reorder it, into a stack, or out of sight as the lane scrolls (the end then runs dashed to the lane's
// edge). Hovering a card shows a small knob on its edge; pulling a thread out of it and letting go on another card links
// the two, and the loose end follows the pointer on a spring and snaps to the card it is over. The card's menu has
// "Connect to…" for the keyboard and for touch. Each link has a small pill halfway along: its name, if it has one, and
// the place to name it in one press, turn it around or take it off. A link someone else makes draws itself on in their
// colour. On a phone, where one lane shows at a time, a link to a card in another lane is a short stub whose pill names
// that lane and goes there.
import type { JSX, RefObject } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, MenuItem, MenuSep, motionLevel, Popover, springAnimator, SPRINGS, type SpringAnimator } from "@mini/kit";
import { linkId, oneLine, type Board, type CardLink, type CardView, type Entry, type Item, type Person } from "./model";
import { alreadyText, cleanLabel, connectingText, LINK_KEY, PEER_PULL_MS, pullOf, LINK_LABEL_MAX, LINK_WORDS, linkBetween, linkChoices, linkedText, linkedTo, linksOf, linkWords, namedLinkText, turnedText, unlinkedText, type LinkView } from "./links";
import type { Stacks } from "./stacks";
import type { Room } from "./rooms";
import type { Removed } from "./undo";
import type { LiveSession } from "@mini/sdk";
import type { PlayRoom } from "./PlayLayer";
import { setLiveExtra } from "./liveExtra";
import "./links.css";

/** What a link change says when it did not reach the room. */
export const LINK_FAILED = "The link did not change";
/** The menu row on a card, and the title of the list it opens. */
export const CONNECT_TO = "Connect to…";
/** How many cards the "Connect to…" list offers before "Show all". */
const PICK_FIRST = 8;
/** How long a link that just appeared keeps its maker's colour as it draws on. */
const FRESH_MS = 2600;

interface Box { x: number; y: number; w: number; h: number; top: number; bottom: number; lane: number }
interface Geo { w: number; h: number; lanes: number; boxes: ReadonlyMap<string, Box> }
const NO_GEO: Geo = { w: 0, h: 0, lanes: 0, boxes: new Map() };
interface Pt { x: number; y: number }

export interface LinksLayerProps {
  room: Room<Item>;
  entries: readonly Entry<Item>[];
  board: Board;
  stacks?: Stacks;
  openStacks: ReadonlySet<string>;
  cards: ReadonlyMap<string, CardView>;
  me: Person;
  hues: ReadonlyMap<string, number>;
  readOnly: boolean;
  /** One lane shows at a time: links to the others are stubs that go there. */
  narrow: boolean;
  /** No mouse or pen: no knob to pull, the card menu connects. */
  touchOnly: boolean;
  lanesRef: RefObject<HTMLDivElement>;
  showLane: (index: number) => void;
  /** Set to a function that opens "Connect to…" for a card (the card menu's row calls it). */
  pickRef: { current: ((id: string) => void) | null };
  track: <T>(p: Promise<T>) => Promise<T>;
  failed: (what: string, of?: string) => (e: unknown) => void;
  said: (text: string) => void;
  offerUndo: (r: Room<Item>, removed: Removed<Item>) => () => boolean;
  /** In a live session: this window shares the link it is drawing, and draws the ones others are drawing. */
  live?: LiveSession | null;
  signal?: PlayRoom | null;
}

const cardEl = (host: HTMLElement, id: string): HTMLElement | null => {
  for (const el of host.querySelectorAll<HTMLElement>(`.lane li.card[data-card="${CSS.escape(id)}"]`)) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return el;
  }
  return null;
};

const cubic = (p0: Pt, p1: Pt, p2: Pt, p3: Pt): string => `M${p0.x} ${p0.y}C${p1.x} ${p1.y} ${p2.x} ${p2.y} ${p3.x} ${p3.y}`;
const half = (p0: Pt, p1: Pt, p2: Pt, p3: Pt): Pt => ({ x: (p0.x + 3 * p1.x + 3 * p2.x + p3.x) / 8, y: (p0.y + 3 * p1.y + 3 * p2.y + p3.y) / 8 });
const clamp = (v: number, lo: number, hi: number): number => (hi < lo ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));
/** Where a line meets a card: halfway down it, kept inside the part of its lane that shows. */
const yOf = (b: Box): number => clamp(b.y + b.h / 2, b.top + 6, b.bottom - 6);
/** Whether the middle of a card is scrolled out of its lane. */
const outOf = (b: Box): boolean => b.y + b.h / 2 < b.top || b.y + b.h / 2 > b.bottom;

/** The curve between two cards: between their facing edges across lanes, an arc beside the lane within one. */
export function curveOf(a: Box, b: Box, lanes: number): { p: [Pt, Pt, Pt, Pt]; d: string; mid: Pt } {
  let p: [Pt, Pt, Pt, Pt];
  if (a.lane !== b.lane) {
    const right = a.x + a.w / 2 < b.x + b.w / 2;
    const p0 = { x: right ? a.x + a.w : a.x, y: yOf(a) }, p3 = { x: right ? b.x : b.x + b.w, y: yOf(b) };
    const c = Math.max(28, Math.abs(p3.x - p0.x) * 0.45) * (right ? 1 : -1);
    p = [p0, { x: p0.x + c, y: p0.y }, { x: p3.x - c, y: p3.y }, p3];
  } else {
    // Within one lane: out of the side that faces the next lane (the left side for the last lane), and back in.
    const left = a.lane === lanes - 1 && lanes > 1;
    const ya = yOf(a), yb = yOf(b);
    const xa = left ? a.x : a.x + a.w, xb = left ? b.x : b.x + b.w;
    const bulge = Math.min(48, 18 + Math.abs(yb - ya) * 0.12) * (left ? -1 : 1);
    const out = (left ? Math.min(xa, xb) : Math.max(xa, xb)) + bulge;
    p = [{ x: xa, y: ya }, { x: out, y: ya }, { x: out, y: yb }, { x: xb, y: yb }];
  }
  return { p, d: cubic(...p), mid: half(...p) };
}

/** The arrowhead at the end of a curve, pointing along it. */
function headOf(p2: Pt, p3: Pt, size = 7): string {
  let dx = p3.x - p2.x, dy = p3.y - p2.y;
  const n = Math.hypot(dx, dy) || 1;
  dx /= n; dy /= n;
  const bx = p3.x - dx * size, by = p3.y - dy * size;
  return `M${p3.x} ${p3.y}L${bx - dy * size * 0.55} ${by + dx * size * 0.55}L${bx + dy * size * 0.55} ${by - dx * size * 0.55}Z`;
}

/** Where a pulled thread lands on a card: the middle of the edge that faces where it comes from. */
const landOn = (b: Box, from: Pt): Pt => ({ x: from.x < b.x + b.w / 2 ? b.x : b.x + b.w, y: yOf(b) });

export function LinksLayer(props: LinksLayerProps): JSX.Element | null {
  const { room, entries, board, stacks, openStacks, cards, me, hues, readOnly, narrow, touchOnly, lanesRef, showLane, pickRef, track, failed, said, offerUndo, live, signal } = props;
  const links = useMemo(() => linksOf(entries, board, stacks, openStacks), [entries, board, stacks, openStacks]);
  const byCard = useMemo(() => linkedTo(links), [links]);
  const textOf = useCallback((id: string) => cards.get(id)?.card.text, [cards]);
  const laneIndex = useMemo(() => {
    const m = new Map<string, number>();
    board.lanes.forEach((l, i) => { for (const c of l.cards) m.set(c.id, i); });
    return m;
  }, [board]);
  const layer = useRef<HTMLDivElement>(null);
  const [geo, setGeo] = useState<Geo>(NO_GEO);
  const geoKey = useRef("");
  const [hover, setHover] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [pull, setPull] = useState<{ from: string; over: string | null; start: Pt } | null>(null);
  const pullRef = useRef<{ from: string; id: number; start: Pt; moved: boolean; over: string | null; spring: SpringAnimator | null; down: Pt } | null>(null);
  const thread = useRef<SVGPathElement>(null);
  const [picker, setPicker] = useState<{ from: string; all: boolean } | null>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; naming: string | null } | null>(null);
  const [fresh, setFresh] = useState<ReadonlyMap<string, number>>(new Map());
  const [flash, setFlash] = useState<string | null>(null);
  const known = useRef<Set<string> | null>(null);
  const dragMade = useRef<string | null>(null);

  // ---------------------------------------------------------------- connecting together, live

  // While this person pulls a thread or picks from "Connect to…", everyone else in the live session sees it being drawn.
  const sharing = pull ? { from: pull.from, over: pull.over } : picker ? { from: picker.from, over: null } : null;
  const shareKey = sharing ? `${sharing.from}>${sharing.over ?? ""}` : "";
  useEffect(() => {
    if (!live || readOnly) return undefined;
    try { setLiveExtra(live, LINK_KEY, sharing ? { ...sharing, at: Date.now() } : null); } catch { /* the session has closed */ }
    return undefined;
  }, [live, shareKey]);
  useEffect(() => () => { if (live) try { setLiveExtra(live, LINK_KEY, null); } catch { /* closed */ } }, [live]);

  // Theirs: a faint thread in their colour from the card they started at, reaching for the card they are over.
  const [peerTick, bumpPeers] = useState(0);
  useEffect(() => (signal ? signal.subscribe("presence", () => bumpPeers((n) => n + 1)) : undefined), [signal]);
  const firstSeen = useRef(new Map<string, number>());
  const peerPulls = useMemo(() => {
    if (!signal || !live) return [] as { id: string; name: string; hue: number | undefined; from: string; over: string | null }[];
    const now = Date.now();
    const out: { id: string; name: string; hue: number | undefined; from: string; over: string | null }[] = [];
    let peers: ReturnType<PlayRoom["presence"]> = [];
    try { peers = signal.presence(); } catch { /* not ready */ }
    for (const p of peers) {
      if (p.id === me.id) continue;
      const pl = pullOf(p.live);
      if (!pl || !cards.has(pl.from)) continue;
      // A peer's clock is not ours: a pull lasts from when it reached this window.
      const key = `${p.id}:${pl.at}`;
      const seen = firstSeen.current.get(key) ?? now;
      firstSeen.current.set(key, seen);
      if (now - seen > PEER_PULL_MS) continue;
      out.push({ id: p.id, name: p.name, hue: p.hue ?? undefined, from: pl.from, over: pl.over && cards.has(pl.over) ? pl.over : null });
    }
    if (firstSeen.current.size > 64) firstSeen.current.clear();
    return out;
  }, [signal, live, peerTick, cards, me.id]);
  useEffect(() => {
    if (peerPulls.length === 0) return undefined;
    const t = setTimeout(() => bumpPeers((n) => n + 1), PEER_PULL_MS + 50);
    return () => clearTimeout(t);
  }, [peerPulls]);

  // ---------------------------------------------------------------- measuring, so the lines follow the cards

  const want = useRef<ReadonlySet<string>>(new Set());
  want.current = useMemo(() => {
    const s = new Set<string>();
    for (const l of links) { s.add(l.a); s.add(l.b); }
    if (hover) s.add(hover);
    if (pull) { s.add(pull.from); if (pull.over) s.add(pull.over); }
    if (picker) s.add(picker.from);
    for (const p of peerPulls) { s.add(p.from); if (p.over) s.add(p.over); }
    return s;
  }, [links, hover, pull, picker, peerPulls]);

  const measure = useCallback((): Geo => {
    const host = lanesRef.current;
    if (!host) return NO_GEO;
    const H = host.getBoundingClientRect();
    const lanes = [...host.querySelectorAll<HTMLElement>(":scope > .lane")];
    const boxes = new Map<string, Box>();
    for (const id of want.current) {
      const el = cardEl(host, id);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      const list = el.closest("ul")?.getBoundingClientRect() ?? r;
      const lane = lanes.indexOf(el.closest<HTMLElement>(".lane") as HTMLElement);
      boxes.set(id, { x: r.left - H.left, y: r.top - H.top, w: r.width, h: r.height, top: list.top - H.top, bottom: list.bottom - H.top, lane: Math.max(0, lane) });
    }
    return { w: H.width, h: H.height, lanes: lanes.length, boxes };
  }, [lanesRef]);

  const frame = useRef(0);
  const tick = useCallback(() => {
    frame.current = 0;
    const g = measure();
    let key = `${Math.round(g.w)},${Math.round(g.h)},${g.lanes}`;
    for (const [id, b] of g.boxes) key += `|${id}:${Math.round(b.x)},${Math.round(b.y)},${Math.round(b.w)},${Math.round(b.h)},${Math.round(b.top)},${Math.round(b.bottom)},${b.lane}`;
    if (key !== geoKey.current) { geoKey.current = key; setGeo(g); }
    // Cards still sliding (a vote reordering the lane, a card arriving, a lane coming in): measure again next frame. What
    // goes round for good (a light that breathes, a dot that pulses) moves no card, and would keep this measuring all day.
    const host = lanesRef.current, mine = layer.current;
    const moving = host?.getAnimations?.({ subtree: true }).some((a) => {
      const t = (a.effect as KeyframeEffect | null)?.target;
      return a.playState === "running" && a.effect?.getTiming().iterations !== Number.POSITIVE_INFINITY && !(t && mine?.contains(t as Node));
    });
    if (moving) frame.current = requestAnimationFrame(tick);
  }, [measure, lanesRef]);
  const schedule = useCallback(() => { if (!frame.current) frame.current = requestAnimationFrame(tick); }, [tick]);

  useLayoutEffect(() => { schedule(); }, [schedule, links, hover, pull, picker, narrow, peerPulls]);
  useEffect(() => {
    const host = lanesRef.current;
    if (!host) return undefined;
    const mo = new MutationObserver((recs) => { if (recs.some((r) => !layer.current?.contains(r.target))) schedule(); });
    mo.observe(host, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "style", "hidden"] });
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
    ro?.observe(host);
    host.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    return () => {
      mo.disconnect(); ro?.disconnect();
      host.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
      if (frame.current) cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [lanesRef, schedule]);

  // ---------------------------------------------------------------- which card the pointer or the keyboard is on

  useEffect(() => {
    const host = lanesRef.current;
    if (!host) return undefined;
    const over = (e: PointerEvent) => {
      if (e.pointerType === "touch" || pullRef.current) return;
      const t = e.target as Element | null;
      if (t && layer.current?.contains(t)) return;
      setHover(t?.closest?.<HTMLElement>("li.card[data-card]")?.dataset.card ?? null);
    };
    const leave = () => { if (!pullRef.current) setHover(null); };
    const focusIn = (e: FocusEvent) => setFocus((e.target as Element | null)?.closest?.<HTMLElement>("li.card[data-card]")?.dataset.card ?? null);
    const focusOut = () => setFocus(null);
    host.addEventListener("pointerover", over);
    host.addEventListener("pointerleave", leave);
    host.addEventListener("focusin", focusIn);
    host.addEventListener("focusout", focusOut);
    return () => {
      host.removeEventListener("pointerover", over); host.removeEventListener("pointerleave", leave);
      host.removeEventListener("focusin", focusIn); host.removeEventListener("focusout", focusOut);
    };
  }, [lanesRef]);

  // ---------------------------------------------------------------- links appearing: drawn on in their maker's colour

  useEffect(() => {
    const ids = new Set(links.map((l) => l.id));
    if (known.current === null) { known.current = ids; return undefined; }
    const added = links.filter((l) => !known.current?.has(l.id));
    known.current = ids;
    if (added.length === 0) return undefined;
    const now = Date.now();
    setFresh((f) => {
      const next = new Map(f);
      for (const l of added) if (l.id !== dragMade.current) next.set(l.id, now);
      return next;
    });
    dragMade.current = null;
    const t = setTimeout(() => setFresh((f) => {
      const keep = new Map([...f].filter(([, at]) => Date.now() - at < FRESH_MS));
      return keep.size === f.size ? f : keep;
    }), FRESH_MS);
    return () => clearTimeout(t);
  }, [links]);
  useEffect(() => {
    if (!flash) return undefined;
    const t = setTimeout(() => setFlash(null), 900);
    return () => clearTimeout(t);
  }, [flash]);

  // ---------------------------------------------------------------- changing links

  const stored = useCallback((id: string): CardLink | null => {
    const e = entries.find((x) => x.id === id);
    return e && e.value.t === "link" ? e.value : null;
  }, [entries]);

  const connect = useCallback((from: string, to: string, byDrag = false) => {
    if (readOnly || room.readOnly || from === to) return;
    const was = linkBetween(links, from, to);
    if (was) { said(alreadyText); setFlash(was.id); return; }
    const id = linkId(from, to);
    if (byDrag) dragMade.current = id;
    said("");
    track(room.update(id, { t: "link", from, to, by: me, at: Date.now() }))
      .then(() => said(linkedText(textOf(from) ?? "", textOf(to) ?? "")), failed(LINK_FAILED, from));
  }, [readOnly, room, links, me, track, failed, said, textOf]);

  const unlink = useCallback((l: LinkView) => {
    if (readOnly || room.readOnly) return;
    // Every link stored for this pair, in case another client stored one under a different id.
    const gone = entries.filter((e) => e.value.t === "link" && linkId(e.value.from, e.value.to) === linkId(l.from, l.to)).map((e) => ({ id: e.id, value: e.value }));
    if (gone.length === 0) return;
    const still = offerUndo(room, { text: "Link taken off", items: gone });
    said("");
    track(room.batch(gone.map((e) => ({ op: "del" as const, id: e.id }))))
      .then(() => said(unlinkedText(textOf(l.from) ?? "", textOf(l.to) ?? "")), (e: unknown) => { still(); failed(LINK_FAILED, l.from)(e); });
  }, [readOnly, room, entries, offerUndo, track, failed, said, textOf]);

  const rename = useCallback((l: LinkView, label: string) => {
    const v = stored(l.id);
    if (!v || readOnly || room.readOnly) return;
    const clean = cleanLabel(label, LINK_LABEL_MAX);
    if (clean === (v.label ?? "")) return;
    const { label: _old, ...rest } = v;
    said("");
    track(room.update(l.id, clean ? { ...rest, label: clean } : rest)).then(() => said(namedLinkText(clean)), failed(LINK_FAILED, l.from));
  }, [stored, readOnly, room, track, failed, said]);

  const turn = useCallback((l: LinkView) => {
    const v = stored(l.id);
    if (!v || readOnly || room.readOnly) return;
    said("");
    track(room.update(l.id, { ...v, from: v.to, to: v.from })).then(() => said(turnedText), failed(LINK_FAILED, l.from));
  }, [stored, readOnly, room, track, failed, said]);

  const backTo = (id: string) => requestAnimationFrame(() => { const host = lanesRef.current; if (host) cardEl(host, id)?.focus(); });

  // The card menu's "Connect to…".
  useEffect(() => {
    pickRef.current = readOnly ? null : (id: string) => setPicker({ from: id, all: false });
    return () => { pickRef.current = null; };
  }, [pickRef, readOnly]);

  // ---------------------------------------------------------------- pulling a thread out of a card

  const toLocal = (x: number, y: number): Pt => {
    const H = lanesRef.current?.getBoundingClientRect();
    return H ? { x: x - H.left, y: y - H.top } : { x, y };
  };
  const cardAt = (x: number, y: number, not: string): string | null => {
    const host = lanesRef.current;
    const hit = host?.ownerDocument.elementFromPoint(x, y)?.closest<HTMLElement>("li.card[data-card]");
    const id = hit && host?.contains(hit) ? hit.dataset.card ?? null : null;
    return id === not || (id && stacks?.under.get(id) === not) ? null : id;
  };
  const drawThread = (start: Pt, end: Pt) => {
    const path = thread.current;
    if (!path) return;
    const c = Math.max(24, Math.abs(end.x - start.x) * 0.4) * (end.x >= start.x ? 1 : -1);
    path.setAttribute("d", cubic(start, { x: start.x + c, y: start.y }, { x: end.x - c, y: end.y }, end));
  };

  const knobDown = (e: PointerEvent, from: string, start: Pt) => {
    if (e.button !== 0 || readOnly) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const spring = motionLevel() === "full" ? springAnimator([start.x, start.y], SPRINGS.follow, ([x = 0, y = 0]) => drawThread(start, { x, y })) : null;
    pullRef.current = { from, id: e.pointerId, start, moved: false, over: null, spring, down: { x: e.clientX, y: e.clientY } };
  };
  const knobMove = (e: PointerEvent) => {
    const p = pullRef.current;
    if (!p || e.pointerId !== p.id) return;
    if (!p.moved) {
      if (Math.hypot(e.clientX - p.down.x, e.clientY - p.down.y) < 4) return;
      p.moved = true;
      setPull({ from: p.from, over: null, start: p.start });
    }
    const over = cardAt(e.clientX, e.clientY, p.from);
    const box = over ? measure().boxes.get(over) : undefined;
    const end = box ? landOn(box, p.start) : toLocal(e.clientX, e.clientY);
    if (p.spring) p.spring.to([end.x, end.y]); else drawThread(p.start, end);
    if (over !== p.over) { p.over = over; setPull({ from: p.from, over, start: p.start }); }
  };
  const knobUp = (e: PointerEvent) => {
    const p = pullRef.current;
    if (!p || e.pointerId !== p.id) return;
    pullRef.current = null;
    if (!p.moved) { p.spring?.stop(); setPicker({ from: p.from, all: false }); return; }
    if (p.over) { p.spring?.stop(); setPull(null); connect(p.from, p.over, true); return; }
    // Let go on nothing: the thread springs back into the card.
    if (p.spring) p.spring.to([p.start.x, p.start.y], () => setPull(null));
    else setPull(null);
  };
  const knobCancel = () => {
    const p = pullRef.current;
    pullRef.current = null;
    p?.spring?.stop();
    setPull(null);
  };
  useEffect(() => {
    if (!pull) return undefined;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); knobCancel(); } };
    document.addEventListener("keydown", esc, true);
    return () => document.removeEventListener("keydown", esc, true);
  }, [pull !== null]);

  // ---------------------------------------------------------------- drawing

  const lit = hover ?? focus;
  const near = lit ? byCard.get(lit) : undefined;
  const shown: JSX.Element[] = [];
  const pills: JSX.Element[] = [];
  const away = new Map<string, Map<number, { to: string; n: number; words: string[] }>>();
  for (const l of links) {
    const a = geo.boxes.get(l.a), b = geo.boxes.get(l.b);
    const hue = hues.get(l.by.name);
    const cls = `link${near?.includes(l) ? " near" : ""}${fresh.has(l.id) ? " fresh" : ""}${flash === l.id ? " flash" : ""}`;
    const words = linkWords(l, textOf);
    if (a && b) {
      const c = curveOf(a, b, geo.lanes);
      const dashed = outOf(a) || outOf(b);
      shown.push(
        <g key={l.id} class={cls} data-peer-hue={hue}>
          <path class={`link-line${dashed ? " out" : ""}`} d={c.d} pathLength={1} />
          <path class="link-head" d={headOf(c.p[2], c.p[3])} />
        </g>,
      );
      pills.push(
        <button key={l.id} type="button" class={`link-pill${l.label ? " named" : ""}${near?.includes(l) ? " near" : ""}${fresh.has(l.id) ? " fresh" : ""}`} data-peer-hue={hue}
          style={{ left: `${c.mid.x}px`, top: `${c.mid.y}px` }} aria-label={`Link: ${words}`} aria-haspopup="menu" aria-expanded={menu?.id === l.id}
          disabled={readOnly} title={readOnly ? words : undefined}
          onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ id: l.id, x: r.left, y: r.bottom + 4, naming: null }); }}>
          {l.label && <span>{l.label}</span>}
        </button>,
      );
    } else if (narrow && (a || b)) {
      // One lane at a time: a link to a card in another lane is a tag on this card's edge naming that lane.
      const here = a ? l.a : l.b, other = a ? l.b : l.a;
      const lane = laneIndex.get(other);
      if (lane === undefined) continue;
      const per = away.get(here) ?? new Map<number, { to: string; n: number; words: string[] }>();
      const was = per.get(lane);
      if (was) { was.n += 1; was.words.push(words); } else per.set(lane, { to: other, n: 1, words: [words] });
      away.set(here, per);
    }
  }
  for (const [here, per] of away) {
    const box = geo.boxes.get(here);
    if (!box || outOf(box)) continue;
    pills.push(
      <div key={`away:${here}`} class="link-away" style={{ left: `${box.x + box.w - 10}px`, top: `${box.y + box.h}px` }}>
        {[...per].map(([lane, g]) => {
          const title = board.lanes[lane]?.lane.title ?? "";
          return (
            <button key={lane} type="button" class="link-pill away" aria-label={`${g.words.join("; ")}. Show ${g.n === 1 ? "it" : "them"} in ${title}`}
              onClick={() => { showLane(lane); backTo(g.to); }}>
              <Icon name="link" size={11} /><span>{g.n > 1 ? `${title} · ${g.n}` : title}</span><Icon name="right" size={11} />
            </button>
          );
        })}
      </div>,
    );
  }

  // The knob on the card under the pointer, on the edge that faces the next lane; it stays where it was while it is pulled.
  const pullStart = pull?.start;
  const knobCard = readOnly || touchOnly ? null : pull ? pull.from : hover;
  const kb = knobCard ? geo.boxes.get(knobCard) : undefined;
  const knobAt = pullStart ?? (kb && !outOf(kb) ? { x: kb.lane === geo.lanes - 1 && geo.lanes > 1 ? kb.x : kb.x + kb.w, y: yOf(kb) } : null);
  const target = pull?.over ? geo.boxes.get(pull.over) : undefined;

  // Others drawing a link right now: their thread, the card it reaches for, and their name by the card it starts at.
  const theirs: JSX.Element[] = [];
  const theirNames: JSX.Element[] = [];
  for (const p of peerPulls) {
    const a = geo.boxes.get(p.from);
    if (!a || outOf(a)) continue;
    const b = p.over ? geo.boxes.get(p.over) : undefined;
    const right = !(a.lane === geo.lanes - 1 && geo.lanes > 1);
    const edge = { x: right ? a.x + a.w : a.x, y: yOf(a) };
    if (b) {
      theirs.push(
        <g key={p.id} class="link-peer" data-peer-hue={p.hue}>
          <path class="link-peer-line" d={curveOf(a, b, geo.lanes).d} />
          <rect class="link-peer-target" x={b.x - 3} y={b.y - 3} width={b.w + 6} height={b.h + 6} rx={10} />
        </g>,
      );
    } else {
      const tip = { x: edge.x + (right ? 30 : -30), y: edge.y };
      theirs.push(
        <g key={p.id} class="link-peer reaching" data-peer-hue={p.hue}>
          <path class="link-peer-line" d={`M${edge.x} ${edge.y}L${tip.x} ${tip.y}`} />
          <circle class="link-peer-tip" cx={tip.x} cy={tip.y} r={4} />
        </g>,
      );
    }
    theirNames.push(
      <span key={p.id} class="link-peer-name" data-peer-hue={p.hue} style={{ left: `${edge.x}px`, top: `${a.y}px` }} data-side={right ? "end" : "start"}>{connectingText(p.name)}</span>,
    );
  }

  const open = menu ? links.find((l) => l.id === menu.id) : undefined;
  useEffect(() => { if (menu && !open) setMenu(null); }, [menu, open]);
  const pickFrom = picker ? cards.get(picker.from) : undefined;
  const choices = useMemo(() => (picker ? linkChoices(board, picker.from, links, stacks) : null), [picker, board, links, stacks]);
  // The list opens beside the card; a card that is not laid out (its lane hidden) opens it at the board's corner.
  const pickAt = picker ? (cardEl(lanesRef.current ?? document.body, picker.from) ?? lanesRef.current)?.getBoundingClientRect() : undefined;
  const laneTitle = (id: string) => board.lanes[laneIndex.get(id) ?? -1]?.lane.title;
  const closePicker = () => { const from = picker?.from; setPicker(null); if (from) backTo(from); };

  return (
    <div ref={layer} class={`links-layer${near ? " focusing" : ""}${pull ? " pulling" : ""}`}>
      <svg class="links-lines" width={geo.w} height={geo.h} aria-hidden="true">
        {shown}
        {theirs}
        {pull && target && <rect class="link-target" x={target.x - 3} y={target.y - 3} width={target.w + 6} height={target.h + 6} rx={10} />}
        {pullStart && <path ref={thread} class="link-thread" d={`M${pullStart.x} ${pullStart.y}`} />}
      </svg>
      {pills}
      {theirNames}
      {knobAt && knobCard && (
        <button type="button" class="link-knob" style={{ left: `${knobAt.x}px`, top: `${knobAt.y}px` }} aria-label={`${CONNECT_TO.replace("…", "")} another card`} title="Pull to another card to connect them"
          tabIndex={-1}
          onPointerDown={(e) => knobDown(e, knobCard, knobAt)} onPointerMove={knobMove} onPointerUp={knobUp} onPointerCancel={knobCancel} onLostPointerCapture={() => { if (pullRef.current) knobCancel(); }}>
          <Icon name="link" size={12} />
        </button>
      )}

      {picker && pickFrom && choices && pickAt && (
        <Popover x={Math.max(8, pickAt.right - 12)} y={pickAt.top + 8} width={280} label={`Connect ${oneLine(pickFrom.card.text, 30)} to`} onClose={closePicker}>
          {choices.linked.map((c) => {
            const l = linkBetween(links, picker.from, c.id);
            return <MenuItem key={c.id} icon="link" check sub={l?.label} onClick={() => { if (l) unlink(l); closePicker(); }}>{oneLine(c.card.text, 36)}</MenuItem>;
          })}
          {choices.linked.length > 0 && choices.others.length > 0 && <MenuSep />}
          {(picker.all ? choices.others : choices.others.slice(0, PICK_FIRST)).map((c) => (
            <MenuItem key={c.id} icon="link" sub={laneIndex.get(c.id) !== laneIndex.get(picker.from) ? laneTitle(c.id) : undefined} onClick={() => { connect(picker.from, c.id); closePicker(); }}>{oneLine(c.card.text, 36)}</MenuItem>
          ))}
          {!picker.all && choices.others.length > PICK_FIRST && (
            <MenuItem icon="more" onClick={() => setPicker({ from: picker.from, all: true })}>{`Show all ${choices.others.length} cards`}</MenuItem>
          )}
          {choices.linked.length === 0 && choices.others.length === 0 && (
            <div role="menuitem" aria-disabled="true" tabIndex={-1} class="link-none">Write another card to connect this one to.</div>
          )}
        </Popover>
      )}

      {menu && open && menu.naming === null && (
        <Popover x={menu.x} y={menu.y} width={240} label="Link options" onClose={() => setMenu(null)}>
          {LINK_WORDS.map((w) => (
            <MenuItem key={w} icon="tag" check={open.label === w} onClick={() => { rename(open, open.label === w ? "" : w); setMenu(null); }}>{w}</MenuItem>
          ))}
          <MenuItem icon="edit" onClick={() => setMenu({ ...menu, naming: open.label && !(LINK_WORDS as readonly string[]).includes(open.label) ? open.label : "" })}>Own words…</MenuItem>
          <MenuSep />
          <MenuItem icon="rotate-right" onClick={() => { turn(open); setMenu(null); }}>Turn around</MenuItem>
          <MenuItem icon="trash" danger onClick={() => { unlink(open); setMenu(null); }}>Take the link off</MenuItem>
        </Popover>
      )}
      {menu && open && menu.naming !== null && (
        <Popover x={menu.x} y={menu.y} width={260} label="Name the link" role="dialog" onClose={() => setMenu(null)}>
          <form class="link-name" onSubmit={(e) => { e.preventDefault(); rename(open, menu.naming ?? ""); setMenu(null); }}>
            <input class="inp" type="text" aria-label="Name of the link" placeholder="A few words, like “leads to”" maxLength={LINK_LABEL_MAX} value={menu.naming}
              onInput={(e) => setMenu({ ...menu, naming: e.currentTarget.value })} />
            <Button size="sm" kind="primary" type="submit">Save</Button>
          </form>
        </Popover>
      )}
    </div>
  );
}

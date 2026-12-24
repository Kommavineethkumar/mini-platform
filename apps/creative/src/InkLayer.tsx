// Draw together (Labs, ink.ts): what the board draws when the lab is on.
//
//   - InkScope: holds the session's drawings and everyone's live strokes, and the pad when it is open. Around the lanes.
//   - CardInk: a card's sketch, above its words, with anyone drawing on it right now drawing in live, a nib in their
//     colour and their first name beside it. Pressing the sketch opens the pad on that card.
//   - DrawMenuItem: "Draw on this card" in a card's menu.
//   - SketchButton: "Sketch" in a lane's add field while it is empty, to make a card by drawing.
//   - InkGhosts: a faint card in a lane for each person sketching a new card there, filling in as they draw.
//
// When the lab is off InkScope hands its children on untouched and every other part draws nothing.
import { createContext, type ComponentChildren } from "preact";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { MenuItem, peerHue } from "@mini/kit";
import { mini, type LiveSession } from "@mini/sdk";
import type { CollabPeer } from "@mini/types";
import {
  drawingSaid, eraseOps, firstName, INK_H, INK_KEY, INK_W, inkId, inkLab, inkLabel, ingestInk, liveInk, LIVE_SEND, linePath, MARKER_SIZE, newOn,
  newPadOn, nibOf, penPath, penSize, pruneInk, restoreStrokes, strokePath, strokesByCard, withStroke,
  type CardStroke, type Ink, type InkColour, type InkWidth, type LiveDrawing, type LiveInk, type Stroke,
} from "./ink";
import { setLiveExtra } from "./liveExtra";
import type { Item, Person } from "./model";
import type { Room } from "./rooms";
import { InkPad } from "./InkPad";
import "./ink.css";

/** Whether the Draw together lab is on, kept up to date as Settings change. */
export function useInkLab(): boolean {
  const [on, setOn] = useState(() => { try { return inkLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(inkLab(s))); } catch { return undefined; } }, []);
  return on;
}

type Fn = () => void;
type Peer = Pick<CollabPeer, "id" | "name" | "hue" | "session" | "live">;

/** Where the pad is open: on a card, or on a new card for a lane. `from` is where it flies out of and back to. */
export interface PadTarget { card?: string; lane?: string; laneTitle?: string; from?: DOMRect | null }

/** A lane as the pad names it. */
export interface InkLane { id: string; title: string }

/**
 * The session's drawings and the strokes people are drawing now. Parts of the board listen by place (a card id, or
 * `lane:<id>` for the ghosts in a lane, or `pad`), so a stroke on one card redraws that card and nothing else.
 */
export class InkStore {
  private byCard = new Map<string, CardStroke[]>();
  private sigs = new Map<string, string>();
  private drawings = new Map<string, LiveDrawing>();
  private subs = new Map<string, Set<Fn>>();
  private frame = 0;
  private stopPresence: Fn | null = null;
  pad: PadTarget | null = null;
  lanes: readonly InkLane[] = [];
  readonly: boolean;

  constructor(readonly room: Room<Item>, public live: LiveSession | null, readonly me: Person, readonly = false, private now: () => number = Date.now) {
    this.readonly = readonly;
  }

  listen(key: string, fn: Fn): Fn {
    let set = this.subs.get(key);
    if (!set) { set = new Set(); this.subs.set(key, set); }
    set.add(fn);
    return () => { set?.delete(fn); };
  }
  private emit(key: string): void { for (const fn of [...(this.subs.get(key) ?? [])]) fn(); }

  // ---------------------------------------------------------------- kept drawings

  /** Takes in the room's entries as they are now, and tells each card whose drawing changed. */
  setEntries(entries: Iterable<{ id: string; value: unknown }>): void {
    const next = strokesByCard(entries);
    const changed = new Set<string>();
    for (const [card, list] of next) {
      const sig = list.map((s) => `${s.entry}:${s.stroke.k}`).join(",");
      if (this.sigs.get(card) !== sig) { this.sigs.set(card, sig); changed.add(card); }
    }
    for (const card of this.byCard.keys()) if (!next.has(card)) { this.sigs.delete(card); changed.add(card); }
    this.byCard = next;
    for (const c of changed) this.emit(c);
    if (changed.size && this.pad) this.emit("pad");
  }

  strokes(card: string): readonly CardStroke[] { return this.byCard.get(card) ?? NO_STROKES; }

  /** Keeps one finished stroke on a card, in this person's own entry. */
  async keep(card: string, stroke: Stroke): Promise<void> {
    if (this.readonly) return;
    const id = inkId(card, this.me.id);
    const now = this.room.get(id)?.value as Ink | undefined;
    const next = withStroke(now?.t === "ink" ? now : undefined, card, this.me, stroke, this.now());
    if (next) await this.room.update(id, next as Item);
  }

  /** Takes strokes away (anyone's, as on a shared board). Returns what puts them back. */
  async erase(card: string, keys: ReadonlySet<string>): Promise<Fn | null> {
    if (this.readonly || !keys.size) return null;
    const byEntry = new Map<string, Set<string>>();
    for (const s of this.strokes(card)) if (keys.has(s.stroke.k)) {
      let set = byEntry.get(s.entry);
      if (!set) { set = new Set(); byEntry.set(s.entry, set); }
      set.add(s.stroke.k);
    }
    const read = (id: string) => { const v = this.room.get(id)?.value as Ink | undefined; return v?.t === "ink" ? v : undefined; };
    const was = new Map<string, Ink>();
    for (const id of byEntry.keys()) { const v = read(id); if (v) was.set(id, v); }
    const ops = eraseOps(byEntry, read);
    if (!ops.length) return null;
    await this.room.batch(ops as Parameters<Room<Item>["batch"]>[0]);
    return () => {
      const back = [...was].map(([id, v]) => ({ op: "set" as const, id, value: restoreStrokes(read(id), v) as Item }));
      void this.room.batch(back).catch(() => undefined);
    };
  }

  /** Adds a new card to a lane with this sketch on it, in one write, so nobody sees the card without its drawing. */
  async sketchCard(lane: string, caption: string, strokes: readonly Stroke[]): Promise<string | null> {
    if (this.readonly || !strokes.length) return null;
    const id = crypto.randomUUID();
    const at = this.now();
    const text = caption.trim() || "Sketch";
    let ink: Ink | null = null;
    for (const s of strokes) ink = withStroke(ink ?? undefined, id, this.me, s, at) ?? ink;
    if (!ink) return null;
    await this.room.batch([
      { op: "set", id, value: { t: "card", text, lane, by: this.me, at } as Item },
      { op: "set", id: inkId(id, this.me.id), value: ink as Item },
    ]);
    return id;
  }

  // ---------------------------------------------------------------- the pad

  open(target: PadTarget): void { if (!this.readonly) { this.pad = target; this.emit("pad"); } }
  close(): void { this.pad = null; this.share(null); this.emit("pad"); }

  /** Shares the stroke this person is drawing (or nothing). Sent at most once a frame; presence carries it on. */
  share(l: LiveInk | null): void {
    if (!this.live) return;
    try { setLiveExtra(this.live, INK_KEY, l ? { ...l, pts: l.pts.slice(-LIVE_SEND * 3), from: Math.max(l.from, l.from + l.pts.length / 3 - LIVE_SEND) } : null); } catch { /* the session ended */ }
  }

  // ---------------------------------------------------------------- live strokes from others

  /** Starts listening to who is drawing where. Returns the way to stop. */
  watch(): Fn {
    const read = () => this.readPresence();
    try { this.stopPresence = this.room.subscribe("presence", read); } catch { this.stopPresence = null; }
    read();
    return () => { this.stopPresence?.(); this.stopPresence = null; if (this.frame) cancelAnimationFrame(this.frame); this.frame = 0; };
  }

  private readPresence(): void {
    let peers: Peer[] = [];
    try { peers = this.room.presence() as Peer[]; } catch { return; }
    const now = this.now();
    const seen = new Set<string>();
    const touched = new Set<string>();
    for (const p of peers) {
      if (p.id === this.me.id) continue;
      const l = liveInk(p.live);
      if (!l) continue;
      const key = p.session || p.id;
      seen.add(key);
      let d = this.drawings.get(key);
      if (d && d.on !== l.on) { touched.add(placeOf(d.on)); d = undefined; }
      if (!d) { d = { on: l.on, id: p.id, name: p.name, hue: typeof p.hue === "number" ? peerHue(p.hue) : null, strokes: [], seen: now }; this.drawings.set(key, d); }
      if (ingestInk(d, l, now)) touched.add(placeOf(d.on));
    }
    for (const [key, d] of this.drawings) {
      if (seen.has(key) || d.gone !== undefined) continue;
      d.gone = now;
      for (const s of d.strokes) s.ended ??= now;
      touched.add(placeOf(d.on));
    }
    for (const t of touched) this.emit(t);
    if (touched.size) this.tick();
  }

  /** Lets go of finished live strokes once their kept copy can have arrived, a frame at a time while any show. */
  private tick(): void {
    if (this.frame || typeof requestAnimationFrame !== "function") return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      const now = this.now();
      const touched = new Set<string>();
      let busy = false;
      for (const [key, d] of this.drawings) {
        const before = d.strokes.length;
        const showing = pruneInk(d, now);
        if (d.strokes.length !== before || d.gone !== undefined) touched.add(placeOf(d.on));
        if (!showing) this.drawings.delete(key);
        else if (d.gone !== undefined || d.strokes.some((s) => s.ended !== undefined)) busy = true;
      }
      for (const t of touched) this.emit(t);
      if (busy) this.tick();
    });
  }

  /** Everyone drawing on this card right now. */
  drawingOn(card: string): LiveDrawing[] { return [...this.drawings.values()].filter((d) => d.on === card); }
  /** Everyone sketching a new card in this lane right now (and those just stopping, fading). */
  sketchingIn(lane: string): LiveDrawing[] { return [...this.drawings.values()].filter((d) => newOn(d.on)?.lane === lane); }
}

const NO_STROKES: readonly CardStroke[] = [];
/** The place a live drawing redraws: the card itself, or the lane its new card is in. */
const placeOf = (on: string): string => { const n = newOn(on); return n ? `lane:${n.lane}` : on; };

const InkContext = createContext<InkStore | null>(null);

/** Redraws when the store says this place changed. */
function useInkPlace(store: InkStore | null, key: string): void {
  const [, bump] = useState(0);
  // Listen in a layout effect: it runs before the scope's own, which hands the store the room's entries on first draw.
  useLayoutEffect(() => (store ? store.listen(key, () => bump((n) => n + 1)) : undefined), [store, key]);
}

/** The Draw together scope around the lanes. When the lab is off it passes its children on as they are. */
export function InkScope({ on, room, live, me, readonly, entries, lanes, children }: {
  on: boolean; room: Room<Item> | null; live: LiveSession | null; me: Person; readonly: boolean; entries: readonly { id: string; value: unknown }[]; lanes: readonly InkLane[]; children: ComponentChildren;
}) {
  const store = useMemo(() => (on && room ? new InkStore(room, live, me, readonly) : null), [on, room, me.id, readonly]);
  if (store) { store.live = live; store.lanes = lanes; }
  useLayoutEffect(() => { store?.setEntries(entries); }, [store, entries]);
  useEffect(() => store?.watch(), [store]);
  useEffect(() => () => store?.close(), [store]);
  if (!store) return <>{children}</>;
  return (
    <InkContext.Provider value={store}>
      {children}
      <PadHost store={store} />
    </InkContext.Provider>
  );
}

function PadHost({ store }: { store: InkStore }) {
  useInkPlace(store, "pad");
  const pad = store.pad;
  if (!pad) return null;
  const strokes = pad.card ? store.strokes(pad.card) : NO_STROKES;
  return <InkPad key={pad.card ?? `new:${pad.lane}`} store={store} target={pad} strokes={strokes} />;
}

// ---------------------------------------------------------------- drawing it

/** Where a set of strokes sits, so a small doodle fills its card rather than a corner of it. */
function frameOf(strokes: readonly { p: readonly number[]; m?: true; w: InkWidth }[]): string {
  let x0 = INK_W, y0 = INK_H, x1 = 0, y1 = 0;
  for (const s of strokes) {
    const r = (s.m ? MARKER_SIZE : penSize(s.w)) / 2;
    for (let i = 0; i < s.p.length; i += 3) {
      const x = s.p[i] as number, y = s.p[i + 1] as number;
      if (x - r < x0) x0 = x - r; if (y - r < y0) y0 = y - r; if (x + r > x1) x1 = x + r; if (y + r > y1) y1 = y + r;
    }
  }
  if (x1 <= x0) return `0 0 ${INK_W} ${INK_H}`;
  // At least a third of the pad each way, so a single dot doesn't fill the card, and a little room around the drawing.
  const pad = 24, w = Math.max(x1 - x0 + pad * 2, INK_W / 3), h = Math.max(y1 - y0 + pad * 2, INK_H / 3);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  return `${Math.round(cx - w / 2)} ${Math.round(cy - h / 2)} ${Math.round(w)} ${Math.round(h)}`;
}

/** One kept stroke. A marker is a broad, see-through line; a pen is a filled shape. */
export function InkStroke({ s, fresh = false }: { s: Stroke; fresh?: boolean }) {
  return s.m
    ? <path class={`ink-marker ink-${s.c}${fresh ? " ink-wet" : ""}`} d={strokePath(s)} />
    : <path class={`ink-pen ink-${s.c}${fresh ? " ink-wet" : ""}`} d={strokePath(s)} />;
}

/** One live stroke, as far as it has come. */
export function LiveStrokePath({ c, w, m, p, ended }: { c: InkColour; w: InkWidth; m?: true; p: readonly number[]; ended?: number }) {
  if (p.length < 3) return null;
  return m
    ? <path class={`ink-marker ink-${c} ink-live`} d={linePath(p)} />
    : <path class={`ink-pen ink-${c} ink-live`} d={penPath(p, w, ended === undefined)} />;
}

/** Who is drawing, by the nib: a dot in their colour and their first name, at the newest point. */
function Nib({ d, box }: { d: LiveDrawing; box: string }) {
  const at = nibOf(d);
  if (!at) return null;
  const [bx, by, bw, bh] = box.split(" ").map(Number) as [number, number, number, number];
  const left = ((at.x - bx) / bw) * 100, top = ((at.y - by) / bh) * 100;
  if (left < -5 || left > 105 || top < -5 || top > 105) return null;
  return (
    <span class="ink-nib" data-peer-hue={d.hue ?? undefined} style={{ left: `${left}%`, top: `${top}%` }} aria-hidden="true">
      <i />
      <b>{firstName(d.name)}</b>
    </span>
  );
}

/** A card's sketch, with anyone drawing on it now drawing in live. Nothing when the card has no drawing and nobody draws. */
export function CardInk({ card }: { card: string }) {
  const store = useContext(InkContext);
  useInkPlace(store, card);
  const kept = store ? store.strokes(card) : NO_STROKES;
  const drawing = store ? store.drawingOn(card) : [];
  // Strokes that came in since this card first drew get the wet-ink beat; the ones it opened with don't.
  const known = useRef<Set<string> | null>(null);
  const fresh = new Set<string>();
  if (known.current === null) known.current = new Set(kept.map((s) => s.stroke.k));
  else for (const s of kept) if (!known.current.has(s.stroke.k)) { fresh.add(s.stroke.k); known.current.add(s.stroke.k); }
  const live = drawing.flatMap((d) => d.strokes);
  // A finished live stroke whose kept copy has come in is drawn once, from the kept one.
  const keptKeys = useMemo(() => new Set(kept.map((s) => s.stroke.p.slice(0, 6).join(","))), [kept]);
  const showLive = live.filter((s) => s.ended === undefined || !keptKeys.has(s.p.slice(0, 6).join(",")));
  if (!store || (kept.length === 0 && showLive.length === 0)) return null;
  const box = frameOf([...kept.map((s) => s.stroke), ...showLive]);
  const busy = drawing.filter((d) => nibOf(d) !== null);
  const label = busy.length ? `${inkLabel(kept)}. ${busy.map((d) => drawingSaid(d.name, false)).join(". ")}` : inkLabel(kept);
  const body = (
    <>
      <svg class="ink-svg" viewBox={box} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        {kept.map((s) => <InkStroke key={`${s.entry}:${s.stroke.k}`} s={s.stroke} fresh={fresh.has(s.stroke.k)} />)}
        {showLive.map((s, i) => <LiveStrokePath key={`live:${i}:${s.s}`} {...s} />)}
      </svg>
      {busy.map((d) => <Nib key={d.id} d={d} box={box} />)}
    </>
  );
  return store.readonly
    ? <div class="card-ink" role="img" aria-label={label}>{body}</div>
    : (
      <button type="button" class="card-ink" aria-label={`${label}. Draw on it`} data-drawing={busy.length ? "" : undefined}
        onClick={(e) => store.open({ card, from: e.currentTarget.getBoundingClientRect() })}>
        {body}
      </button>
    );
}

/** Whether a card can be drawn on here: Draw on cards is on, and the board can be changed. */
export function useCanDraw(): boolean {
  const store = useContext(InkContext);
  return store !== null && !store.readonly;
}

/** "Draw on this card" in a card's menu. `pick` closes the menu first. */
export function DrawMenuItem({ card, pick }: { card: string; pick: (run: () => void) => () => void }) {
  const store = useContext(InkContext);
  useInkPlace(store, card);
  if (!store || store.readonly) return null;
  const from = () => document.querySelector<HTMLElement>(`[data-card="${CSS.escape(card)}"]`)?.getBoundingClientRect() ?? null;
  return <MenuItem icon="edit" onClick={pick(() => store.open({ card, from: from() }))}>{store.strokes(card).length ? "Add to the drawing" : "Draw on this card"}</MenuItem>;
}

/** "Sketch" beside a lane's empty add field: make a card by drawing it. */
export function SketchButton({ lane, title }: { lane: string; title: string }) {
  const store = useContext(InkContext);
  if (!store || store.readonly) return null;
  return (
    <button type="button" class="ink-sketch-btn" title={`Sketch a card for ${title}`} aria-label={`Sketch a card for ${title}`}
      onClick={(e) => store.open({ lane, laneTitle: title, from: e.currentTarget.getBoundingClientRect() })}>
      <PenGlyph />
      <span>Sketch</span>
    </button>
  );
}

/** A small pen, drawn here so it matches the pad's tools. */
export function PenGlyph() {
  return (
    <svg class="ink-glyph" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path d="M3 13l1.2-3.6L10.6 3a1.4 1.4 0 012 0l.4.4a1.4 1.4 0 010 2L6.6 11.8z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" />
      <path d="M2.5 14.5c2-.6 4.5-.4 6 .2" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" opacity=".55" />
    </svg>
  );
}

/** A faint card in the lane for each person sketching a new card here, filling in with their strokes. */
export function InkGhosts({ lane }: { lane: string }) {
  const store = useContext(InkContext);
  useInkPlace(store, `lane:${lane}`);
  if (!store) return null;
  const ghosts = store.sketchingIn(lane);
  if (!ghosts.length) return null;
  return (
    <ul class="ink-ghosts" aria-label="Cards being sketched">
      {ghosts.map((d) => {
        const strokes = d.strokes;
        const box = `0 0 ${INK_W} ${INK_H}`;
        return (
          <li key={d.id} class="ink-ghost" data-peer-hue={d.hue ?? undefined} data-gone={d.gone !== undefined ? "" : undefined}>
            <svg class="ink-svg" viewBox={box} aria-hidden="true">
              {strokes.map((s) => <LiveStrokePath key={s.s} {...s} />)}
            </svg>
            <Nib d={d} box={box} />
            <p class="ink-ghost-who"><i aria-hidden="true" />{drawingSaid(firstName(d.name), true)}</p>
          </li>
        );
      })}
    </ul>
  );
}

export { newPadOn };

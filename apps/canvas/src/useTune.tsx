// The agent's memory and its helpers, on its own chat's board (Live board, Labs; part of useRun.tsx). Two quiet buttons in its pill's row
// open a tray each. Memory: how much is in use, a mark to drag for when it compacts, compact now, and the lines it kept, to edit. Helpers:
// four small robots to drag onto a card, or to press and then press a card, and how many work at once. A helper then stands on its card
// and says what it does and what it found. Everything is asked for with `agent.run.tune.v1`; the run takes it at its next step.
import { faceSvg, HELPERS, type Mood } from "@mini/boardkit";
import { Icon, IconButton } from "@mini/kit";
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { ownKeys } from "./BoardDock";
import type { LiveFilm } from "./film";
import type { Rect, ShapeId } from "./model";
import { AT_ONCE, keptEdit, keptRows, MARK, type KeptRow, type RunHelper, type RunNow } from "./run";
import type { ConnectorPath } from "./connector";
import type { Viewport } from "./tools";
import { useStops, type StopAsk } from "./useStops";
import "./tune.css";

export const TUNE = "agent.run.tune.v1";

export interface TuneHost {
  film: LiveFilm | null;
  now: RunNow | undefined;
  /** The run can still be told something. */
  going: boolean;
  paused: boolean;
  vp: Viewport;
  picked: ShapeId | null;
  bounds(id: ShapeId): Rect | undefined;
  title(id: ShapeId): string | undefined;
  cardAt(at: { clientX: number; clientY: number }): string | null;
  stage: { current: HTMLElement | null };
  path(id: ShapeId): ConnectorPath | undefined;
  /** Unfolds the question that is open. */
  see(helper?: string): void;
  /** Something was set for a run that has ended: the board asks for its word again. */
  refresh(): void;
  /** The card a helper is held over. */
  over(card: string | null): void;
  call?: (action: string, input: unknown) => Promise<unknown>;
  tell(text: string): void;
  leave(): void;
  newId(): string;
}
export interface TuneView {
  /** For the ring round the agent's face. */
  memory: { full: number; mark: number } | null;
  tools: ComponentChildren;
  tray: ComponentChildren;
  layer: ComponentChildren;
  /** The pill folded: its tray goes with it. */
  folded(): void;
  /** A helper waits for its card: Escape and a press beside every card put it back. */
  aiming: boolean;
  /** The face of a helper that asks something, in its own colour. */
  face(id: string): string;
}

/** The agent's own helpers are of plain paper; the coloured ones are the person's. */
const OWN = "#e8e2cf"; // style-ok: the kit's paper, in both themes
const NAMES = ["Violet", "Sky", "Mint", "Peach"];
const url = (mood: Mood, shell: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(faceSvg(mood, shell))}`;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const busy = (h: RunHelper): boolean => h.state === "waiting" || h.state === "working" || h.state === "asking";
const MOOD: Record<RunHelper["state"], Mood> = { waiting: "stop", working: "work", asking: "ask", done: "done", failed: "stop", stopped: "stop" };
/** What a helper says in its bubble. */
export const helperSays = (h: Pick<RunHelper, "state" | "line">, paused: boolean): string =>
  h.state === "waiting" ? (paused ? "Waits until the agent goes on" : "Waits for its turn") : h.state === "working" ? h.line ?? "Reading" : h.state === "asking" ? "I need an answer from you" : h.state === "done" ? h.line ?? "Done. I told the agent what I found." : h.state === "failed" ? h.line ?? "I could not do it." : "I was stopped before I was done.";
/** The pointer moves this far before a press becomes a drag. */
const DRAG = 6;
/** A mark set with the arrow keys is sent once they rest. */
export const KEYS_REST_MS = 600;
const inRange = (n: number): number => Math.max(MARK.min, Math.min(MARK.max, Math.round(n)));

type Asked = { compactAt: number | null } | { atOnce: number } | { compact: true } | { keep: { of: string } & NonNullable<ReturnType<typeof keptEdit>> } | { helper: { card: string; title: string; text?: string } } | { away: string } | StopAsk;

export function useTune(host: TuneHost): TuneView {
  const live = useRef(host);
  live.current = host;
  const { film, now, going } = host, task = film?.task;
  const [tray, setTray] = useState<"" | "memory" | "helpers" | "stops">("");
  /** What was asked for and not heard of yet, by id. */
  const [sent, setSent] = useState<{ id: string; what: Asked; hue?: number }[]>([]);
  const [mark, setMark] = useState<number | null>(null);
  const [edit, setEdit] = useState<{ of: string; lines: string[]; rows: KeptRow[] } | null>(null);
  const [arm, setArm] = useState<number | null>(null);
  const [drag, setDrag] = useState<{ hue: number; x: number; y: number } | null>(null);
  const [errand, setErrand] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [gone, setGone] = useState<readonly string[]>([]);
  const hues = useRef(new Map<string, number>()), n = useRef(0), bar = useRef<HTMLDivElement>(null), knob = useRef<HTMLSpanElement>(null), list = useRef<HTMLFormElement>(null), rest = useRef<ReturnType<typeof setTimeout>>(), aim = useRef<HTMLDivElement>(null);
  const buttons = { memory: useRef<HTMLSpanElement>(null), helpers: useRef<HTMLSpanElement>(null), stops: useRef<HTMLSpanElement>(null) };

  useEffect(() => { clearTimeout(rest.current); setTray(""); setSent([]); setMark(null); setEdit(null); setArm(null); setGone([]); setErrand(""); hues.current.clear(); }, [task]);
  useEffect(() => { if (!going) { clearTimeout(rest.current); drop.current(); setTray(""); setArm(null); setSent([]); setMark(null); } }, [going]);
  /** Ends a drag under way: the board went, or the run. */
  const drop = useRef<() => void>(() => {});
  useEffect(() => () => { clearTimeout(rest.current); drop.current(); }, []);

  // The run has heard: what was asked for shows from its own word now. What came too late is said once.
  const heard = now?.heard, late = now?.late, broke = now?.failed;
  useEffect(() => {
    if (!sent.length || !heard) return;
    const taken = new Set(heard), missed = new Set(late), failed = new Set(broke), done = sent.filter((s) => taken.has(s.id));
    if (!done.length) return;
    for (const s of done) {
      if ("compactAt" in s.what && !sent.some((x) => x !== s && !taken.has(x.id) && "compactAt" in x.what)) setMark(null);
      if ("keep" in s.what) { setEdit(null); if (missed.has(s.id)) live.current.tell("I had compacted again before I saw your changes. Look at the new list."); else live.current.tell("I'll keep it that way."); }
      if ("compact" in s.what) live.current.tell(failed.has(s.id) ? "I couldn't compact my memory this time. I still have all of it." : missed.has(s.id) ? "There isn't enough to compact yet." : "I've compacted my memory. You can change what I kept.");
    }
    setSent((was) => was.filter((s) => !taken.has(s.id)));
  }, [heard, late, broke, sent]);

  const ask = async (what: Asked, hue?: number): Promise<void> => {
    const { call, newId, tell } = live.current;
    if (!task || !call) { tell("I couldn't reach the agent from here. Use the chat instead."); return; }
    const id = newId();
    if (hue !== undefined) hues.current.set(id, hue);
    setSent((was) => [...was, { id, what, ...(hue === undefined ? {} : { hue }) }]);
    const back = (text: string) => { setSent((was) => was.filter((s) => s.id !== id)); if ("compactAt" in what) setMark(null); tell(text); };
    try {
      const out = await call(TUNE, { task, id, ...what });
      if (isObj(out) && out.taken === true && out.next === true) { live.current.refresh(); setSent((was) => was.filter((s) => s.id !== id)); }
      else if (!(isObj(out) && out.taken === true)) back("I'm not working on this any more. Tell me in the chat how to go on.");
    } catch { back("I couldn't reach the agent from here. Use the chat instead."); }
  };

  // ---- the mark
  const memory = going ? now?.memory : undefined, at = mark ?? memory?.mark ?? MARK.usual;
  const setAt = (percent: number) => { setMark(inRange(percent)); return inRange(percent); };
  const settle = (percent: number) => { clearTimeout(rest.current); if (percent === memory?.mark) setMark(null); else void ask({ compactAt: percent }); };
  const pull = (e: JSX.TargetedPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = e.currentTarget, box = bar.current?.getBoundingClientRect(), view = el.ownerDocument.defaultView;
    if (!box?.width || !view) return;
    e.preventDefault();
    clearTimeout(rest.current);
    try { el.setPointerCapture(e.pointerId); } catch { /* the pointer is gone already */ }
    const where = (x: number) => (x - box.left) / box.width * 100;
    let last = setAt(where(e.clientX));
    const move = (m: PointerEvent) => { last = setAt(where(m.clientX)); };
    drop.current = () => { view.removeEventListener("pointermove", move); view.removeEventListener("pointerup", up); view.removeEventListener("pointercancel", up); drop.current = () => {}; };
    const up = (u: PointerEvent) => { drop.current(); if (u.type === "pointercancel") setMark(null); else settle(last); };
    view.addEventListener("pointermove", move); view.addEventListener("pointerup", up); view.addEventListener("pointercancel", up);
    el.querySelector<HTMLElement>("[role=slider]")?.focus({ preventScroll: true });
  };
  const keyed = (e: KeyboardEvent) => {
    const to = { ArrowUp: at + 5, ArrowRight: at + 5, ArrowDown: at - 5, ArrowLeft: at - 5, Home: MARK.min, End: MARK.max }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = setAt(to);
    clearTimeout(rest.current);
    rest.current = setTimeout(() => settle(next), KEYS_REST_MS);
  };

  // ---- what it kept
  const kept = going ? now?.kept : undefined, stale = !!edit && !!kept && edit.of !== kept.of;
  // It compacted again while the person was writing: their own words come along, at the end of the new list.
  useEffect(() => {
    if (!stale || !edit || !kept || sent.some((s) => "keep" in s.what)) return;
    const mine = edit.rows.filter((r) => r.text.trim() && r.text !== r.was).map((r) => ({ key: `n${++n.current}`, was: "", text: r.text }));
    setEdit(mine.length ? { ...kept, rows: [...keptRows(kept.lines), ...mine] } : null);
    if (mine.length) live.current.tell("I compacted again, so the list is new. Your own words are at its end.");
  }, [stale, sent]);
  const from = edit && !stale ? edit : kept ? { ...kept, rows: keptRows(kept.lines) } : null;
  const change = (to: (rows: KeptRow[]) => KeptRow[]) => { if (from) setEdit({ of: from.of, lines: from.lines, rows: to(from.rows) }); };
  /** After a line went or came, the keyboard is on the line in its place. */
  const next = useRef<number | null>(null), reach = (i: number) => { next.current = i; };
  useEffect(() => {
    if (next.current === null) return;
    const inputs = list.current?.querySelectorAll("input"), to = inputs?.[Math.max(0, next.current)] ?? list.current?.querySelector("button");
    next.current = null;
    to?.focus({ preventScroll: true });
  }, [edit]);
  const wanted = from ? keptEdit(from.lines, from.rows) : null, keeping = sent.some((s) => "keep" in s.what), compacting = sent.some((s) => "compact" in s.what);

  // ---- helpers
  const cards = film?.shapes ?? {}, onBoard = (card: string | undefined): card is string => !!card && Object.hasOwn(cards, card) && !!host.bounds(cards[card]);
  const told = now?.helpers ?? [], known = new Set(told.map((h) => h.id));
  const all: RunHelper[] = [...told, ...sent.flatMap((s) => ("helper" in s.what && !known.has(s.id) ? [{ id: s.id, card: s.what.helper.card, title: s.what.helper.title, state: "waiting" as const }] : []))]
    .filter((h) => !gone.includes(h.id));
  const hueOf = (id: string): number => {
    const had = hues.current.get(id);
    if (had !== undefined) return had;
    const used = new Set(all.filter((h) => busy(h) && !h.own).map((h) => hues.current.get(h.id))), free = HELPERS.findIndex((_, i) => !used.has(i)), hue = free < 0 ? hues.current.size % HELPERS.length : free;
    hues.current.set(id, hue);
    return hue;
  };
  const out = new Set(all.filter((h) => busy(h) && !h.own).map((h) => hueOf(h.id))), shellOf = (h: RunHelper): string => (h.own ? OWN : HELPERS[hueOf(h.id)]);
  const atOnce = going ? now?.atOnce : undefined, wish = sent.flatMap((s) => ("atOnce" in s.what ? [s.what.atOnce] : [])).at(-1) ?? atOnce ?? AT_ONCE.min;
  const put = (hue: number, card: string) => {
    const title = live.current.title(cards[card])?.trim().slice(0, 200) || card, text = errand.trim();
    setArm(null); setErrand("");
    void ask({ helper: { card, title, ...(text ? { text } : {}) } }, hue);
  };
  const pickedCard = host.picked ? Object.keys(cards).find((k) => cards[k] === host.picked) : undefined;
  const take = (hue: number) => { if (pickedCard) { put(hue, pickedCard); return; } setTray(""); setArm(hue); live.current.tell("Press the card it should look into."); };
  const unarm = () => { setArm(null); live.current.leave(); };
  useEffect(() => { if (arm !== null) aim.current?.querySelector("button")?.focus({ preventScroll: true }); }, [arm]);
  const dragged = useRef(false);
  const lift = (e: JSX.TargetedPointerEvent<HTMLButtonElement>, hue: number) => {
    dragged.current = false;
    if (e.button !== 0) return;
    const el = e.currentTarget, view = el.ownerDocument.defaultView, x0 = e.clientX, y0 = e.clientY;
    if (!view) return;
    try { el.setPointerCapture(e.pointerId); } catch { /* the pointer is gone already */ }
    // The pill lies over the board: let go on it, a robot goes back.
    const pill = el.closest(".board-dock"), inPill = (m: PointerEvent): boolean => { const r = pill?.getBoundingClientRect(); return !!r && m.clientX >= r.left && m.clientX <= r.right && m.clientY >= r.top && m.clientY <= r.bottom; };
    const move = (m: PointerEvent) => {
      if (!dragged.current && Math.hypot(m.clientX - x0, m.clientY - y0) < DRAG) return;
      dragged.current = true;
      setDrag({ hue, x: m.clientX, y: m.clientY });
      live.current.over(inPill(m) ? null : live.current.cardAt(m));
    };
    drop.current = () => { view.removeEventListener("pointermove", move); view.removeEventListener("pointerup", up); view.removeEventListener("pointercancel", up); drop.current = () => {}; setDrag(null); live.current.over(null); };
    const up = (u: PointerEvent) => {
      drop.current();
      if (!dragged.current || u.type === "pointercancel" || inPill(u)) return;
      const card = live.current.cardAt(u);
      if (card) putNow.current(hue, card); else live.current.tell("Let it go on a card.");
    };
    view.addEventListener("pointermove", move); view.addEventListener("pointerup", up); view.addEventListener("pointercancel", up);
  };
  const putNow = useRef(put);
  putNow.current = put;
  const away = (h: RunHelper) => { setOpen(null); if (busy(h) && going) void ask({ away: h.id }); setGone((g) => [...g, h.id]); live.current.leave(); };

  const swap = (t: "memory" | "helpers" | "stops") => { setArm(null); setTray((was) => (was === t ? "" : t)); };
  const shut = (e: KeyboardEvent) => {
    ownKeys(e);
    if (e.key !== "Escape" || e.isComposing || !tray) return;
    e.preventDefault(); e.stopPropagation();
    buttons[tray].current?.querySelector("button")?.focus({ preventScroll: true });
    setTray("");
  };
  const loose = all.filter((h) => !onBoard(h.card));

  const stops = useStops({ ...host, open: tray === "stops", ask: (what) => void ask(what), sent: sent.map((s) => s.what) });
  const tools = !((going && (memory || atOnce !== undefined)) || stops.can) ? null : <>
    {memory && <span ref={buttons.memory}><IconButton icon="layers" label={`Memory, ${Math.round(memory.full)}% in use`} expanded={tray === "memory"} onClick={() => swap("memory")} /></span>}
    {atOnce !== undefined && <span ref={buttons.helpers}><IconButton icon="users" label="Helpers" expanded={tray === "helpers"} onClick={() => swap("helpers")} /></span>}
    {stops.can && <span ref={buttons.stops}><IconButton icon="flag" label="Where it stops and asks you" expanded={tray === "stops"} onClick={() => swap("stops")} /></span>}
  </>;
  const body = tray === "memory" && memory ? <section class="tune-tray" aria-label="Memory" onKeyDown={shut}>
    <div class="tune-row"><b>Memory</b><span>{Math.round(memory.full)}% in use</span>
      <button type="button" class="dock-mode" disabled={compacting} onClick={() => void ask({ compact: true })}>{compacting ? "Compacts at the next step" : "Compact now"}</button></div>
    <div class="tune-bar" onPointerDown={pull}>
      <div ref={bar} class="tune-line"><i style={{ width: `${memory.full}%` }} /></div>
      <span ref={knob} class="tune-knob" role="slider" tabIndex={0} aria-label="Compact when it reaches" aria-valuemin={MARK.min} aria-valuemax={MARK.max} aria-valuenow={at} aria-valuetext={`${at} percent. ${Math.round(memory.full)} percent is in use.`} style={{ left: `${at}%` }} onKeyDown={keyed} />
    </div>
    <p class="tune-fine">{at <= memory.full ? `Compacts at ${at}%. It holds more than that now, so it compacts each time it has grown by a tenth.` : `Compacts at ${at}%.`}
      {mark === null && !memory.usual && <button type="button" class="dock-mode" onClick={() => { clearTimeout(rest.current); knob.current?.focus({ preventScroll: true }); setMark(MARK.usual); void ask({ compactAt: null }); }}>Use Mini's own, {MARK.usual}%</button>}</p>
    {from && <form ref={list} class="tune-kept" onSubmit={(e) => { e.preventDefault(); if (wanted && !keeping) void ask({ keep: { of: from.of, ...wanted } }); }}>
      <b>What it keeps</b>
      <ul>{from.rows.map((r, i) => <li key={r.key}>
        <input value={r.text} maxLength={400} aria-label={r.line === undefined ? "New line" : `Kept line ${i + 1}`} placeholder="Something it must not forget" autocomplete="off" onInput={(e) => { const text = e.currentTarget.value; change((rows) => rows.map((x) => (x.key === r.key ? { ...x, text } : x))); }} />
        <IconButton icon="x" label={r.line === undefined ? "Take out the new line" : `Take out line ${i + 1}`} onClick={() => { reach(i + 1 < from.rows.length ? i : i - 1); change((rows) => rows.filter((x) => x.key !== r.key)); }} />
      </li>)}</ul>
      <div class="tune-row">
        <button type="button" class="dock-mode" onClick={() => { const key = `n${++n.current}`; reach(from.rows.length); change((rows) => [...rows, { key, was: "", text: "" }]); }}><Icon name="plus" size={14} />Add a line</button><span />
        {wanted && <button type="submit" class="dock-mode" data-strong="" disabled={keeping}>{keeping ? "Takes it at the next step" : "Keep these"}</button>}
      </div>
    </form>}
  </section> : tray === "helpers" && atOnce !== undefined ? <section class="tune-tray" aria-label="Helpers" onKeyDown={shut}>
    <div class="tune-row"><b>Helpers</b><span>{pickedCard ? `Press one for ${host.title(cards[pickedCard]) ?? "this card"}` : "Drag one onto a card"}</span></div>
    <div class="tune-robots">
      {HELPERS.map((shell, i) => <button key={shell} type="button" class="tune-robot" disabled={out.has(i)} aria-label={out.has(i) ? `${NAMES[i]} helper, at work` : `${NAMES[i]} helper`} onPointerDown={(e) => lift(e, i)} onClick={() => { if (dragged.current) { dragged.current = false; return; } take(i); }}>
        <img src={url("work", shell)} alt="" width={36} height={36} draggable={false} /></button>)}
      <span class="tune-once" role="group" aria-label="How many work at once">At once
        <IconButton icon="minus" label="Fewer at once" disabled={wish <= AT_ONCE.min} onClick={() => void ask({ atOnce: wish - 1 })} /><b aria-live="polite">{wish}</b>
        <IconButton icon="plus" label="More at once" disabled={wish >= AT_ONCE.max} onClick={() => void ask({ atOnce: wish + 1 })} /></span>
    </div>
    <input class="tune-errand" value={errand} maxLength={1000} aria-label="What the helper should find out" placeholder="What should it find out? It checks the card if you leave this empty." autocomplete="off" onInput={(e) => setErrand(e.currentTarget.value)} />
    {loose.length > 0 && <ul class="tune-loose">{loose.map((h) => <li key={h.id}><img src={url(MOOD[h.state], shellOf(h))} alt="" width={22} height={22} /><p><b>{h.title}</b> {helperSays(h, host.paused)}</p>
      <IconButton icon="x" label={busy(h) ? `Send away the helper on ${h.title}` : `Clear the helper on ${h.title}`} onClick={() => away(h)} /></li>)}</ul>}
  </section> : tray === "stops" && stops.can ? <section class="tune-tray" aria-label="Where it stops and asks you" onKeyDown={shut}>{stops.body}</section> : null;

  const place = (r: { x: number; y: number }): JSX.CSSProperties => ({ left: `${(r.x - host.vp.x) * host.vp.zoom}px`, top: `${(r.y - host.vp.y) * host.vp.zoom}px` });
  /** A robot grows with its card, and stays big enough to press on a board that is seen whole. Its words are always at reading size. */
  const z = Math.max(0.65, Math.min(1.25, host.vp.zoom));
  const stack = new Map<string, number>();
  const layer = <>
    {stops.layer}
    {all.map((h) => {
      if (!onBoard(h.card)) return null;
      const b = host.bounds(cards[h.card]) as Rect, k = stack.get(h.card) ?? 0, says = helperSays(h, host.paused);
      stack.set(h.card, k + 1);
      return (
        <div key={h.id} class="tune-helper" data-state={h.state} {...(open === h.id ? { "data-open": "" } : {})} style={{ ...place({ x: b.x + b.w, y: b.y }), translate: `${(-34 - k * 46) * z}px ${-30 * z}px`, scale: String(z) }}
          onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => { ownKeys(e); if (e.key === "Escape") { e.preventDefault(); setOpen(null); live.current.leave(); } }} onFocusOut={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen((o) => (o === h.id ? null : o)); }}>
          <button type="button" aria-label={`Helper on ${h.title}: ${says}`} aria-expanded={open === h.id} onClick={() => { if (h.state === "asking") live.current.see(h.id); setOpen((o) => (o === h.id ? null : h.id)); }}><img src={url(MOOD[h.state], shellOf(h))} alt="" width={48} height={48} draggable={false} /></button>
          {/* A new word shows by itself for a while (tune.css); after that it is there when you reach for the robot. */}
          <div key={`${h.state}:${h.state === "working" ? "" : says}`} class="tune-says" style={{ scale: String(1 / z) }}><p>{says}</p><button type="button" onClick={() => away(h)}>{busy(h) ? "Send it away" : "Clear"}</button></div>
        </div>
      );
    })}
    <p class="sr-only tune-news" role="status">{all.filter((h) => h.state === "done" || h.state === "failed").slice(-1).map((h) => `Helper on ${h.title}: ${helperSays(h, host.paused)}`)[0] ?? ""}</p>
    {arm !== null && <div ref={aim} class="tune-aim" role="group" aria-label="Which card should the helper look into?" onPointerDown={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) unarm(); }} onKeyDown={(e) => { ownKeys(e); if (e.key === "Escape") { e.preventDefault(); unarm(); } }}>
      {Object.keys(cards).map((card) => { const b = host.bounds(cards[card]); return b && <button key={card} type="button" aria-label={`Put it on ${host.title(cards[card]) ?? card}`} style={{ ...place(b), width: `${b.w * host.vp.zoom}px`, height: `${b.h * host.vp.zoom}px` }} onClick={() => { put(arm, card); live.current.leave(); }} />; })}
    </div>}
    {drag && <img class="tune-held" src={url("work", HELPERS[drag.hue])} alt="" width={48} height={48} style={{ left: `${drag.x}px`, top: `${drag.y}px` }} />}
  </>;
  return { memory: memory ? { full: memory.full, mark: at } : null, tools, tray: body, layer, folded: () => { if (!drag) setTray(""); }, aiming: arm !== null, face: (id) => { const h = all.find((x) => x.id === id); return url("ask", h ? shellOf(h) : OWN); } };
}

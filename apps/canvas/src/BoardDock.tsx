// The agent on the Canvas, as one small pill at the foot of the board. It is a face while nothing is said, a line of words while it
// speaks, and it opens where it stands when the person reaches for it (hover, keyboard focus, a press, a picked card): the words, a box to
// type in, and under a film its bar. The same on a board an agent explains (useFilm.tsx) and on any other board (useBoardAsk.tsx). A dotted
// light runs along its foot while it thinks.
import { faceSvg, type Mood } from "@mini/boardkit";
import { Icon, IconButton, reducedMotion } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import "./boardDock.css";

export interface Saying { /** A new key is a new thought: its words come in one after the other. */ key: string; text: string; kind: "say" | "busy"; source?: { name: string; url?: string } }
export interface DockFilm {
  scenes: readonly { id: string; name: string; ms: number; first: boolean }[];
  at: number; playing: boolean; /** Its time runs now: not while the person types. */ moving: boolean; ended: boolean; reading: boolean;
  toggle(): void; go(at: number): void; read(on: boolean): void;
}
export interface DockProps {
  saying: Saying | null;
  /** What the person is talking about: a card they picked. */
  about: { title: string; clear(): void } | null;
  placeholder: string;
  /** One thing worth saying, ready to press. */
  offer: { label: string; run(): void } | null;
  /** Absent: this board can be watched but not talked to, and `closed` says why. */
  send?: (text: string) => void;
  closed?: string;
  onTyping(on: boolean): void;
  film?: DockFilm;
  /** A picked card opens it. Not on a board people write on: there, picking things is most of what they do. */
  opensOnPick?: boolean;
  /** Not met before: it opens once by itself, to show what it holds, and then says so. */
  met?: () => void;
  /** How the agent is: it shows on its face. */
  mood?: Mood;
  /** More of the agent's own controls, in the same quiet row. */
  tools?: ComponentChildren;
  /** Percent of its memory in use, and at which it compacts: the ring round its face. Without it the ring is the film's. */
  memory?: { full: number; mark: number } | null;
  /** What one of its controls opened, under the row. */
  tray?: ComponentChildren;
  /** It folded: a tray goes with it. */
  onFold?(): void;
  hide(): void;
  /** How tall it is at rest, so that the view keeps clear of its words. The open box lies over the board: it is there only while the person is. */
  onSize(height: number): void;
}

/** The board's own keys stay out of the dock and the article; shortcuts with Cmd or Ctrl still reach Mini and the board. */
export const ownKeys = (e: KeyboardEvent): void => { if (!e.metaKey && !e.ctrlKey) e.stopPropagation(); };

const STEP = 5;
/** The dotted light: columns of dots that rise with `amp` (0 still, 1 lively). */
export function paintLight(c: CanvasRenderingContext2D, w: number, h: number, t: number, amp: number): void {
  c.clearRect(0, 0, w, h);
  const n = Math.floor(w / STEP), rows = Math.floor(h / STEP);
  for (let i = 0; i < n; i++) {
    const u = i / n, k = u < 0.5 ? u * 2 : u * 2 - 1;
    const wave = (0.5 + 0.5 * Math.sin(u * 9 + t * 2.1)) * (0.5 + 0.5 * Math.sin(u * 23 - t * 3.3)) * (0.6 + 0.4 * Math.sin(u * 51 + t * 5)), up = 1 + wave * amp * rows * 1.5;
    // Orange through pink to blue, as the light that opened the pane.
    const rgb = u < 0.5 ? [255, 82 + k * 74, 48 + k * 148] : [255 - k * 218, 156 - k * 57, 196 + k * 59];
    for (let j = 0; j < Math.min(rows, up); j++) {
      c.fillStyle = `rgba(${rgb.map(Math.round).join(",")},${((1 - j / rows) * (0.35 + amp * 0.65)).toFixed(3)})`; // style-ok: the opening light's own colours, in both themes
      c.beginPath(); c.arc(i * STEP + STEP / 2, h - j * STEP - STEP / 2, 1.5, 0, 7); c.fill();
    }
  }
}

function Light({ lively }: { lively: number }) {
  const ref = useRef<HTMLCanvasElement>(null), amp = useRef(0.1);
  useEffect(() => {
    const el = ref.current, cx = el?.getContext?.("2d");
    if (!el || !cx) return;
    const calm = reducedMotion(), raf = globalThis.requestAnimationFrame;
    let frame = 0;
    const paint = (now: number): void => {
      const w = el.clientWidth, h = el.clientHeight, r = Math.min(2, globalThis.devicePixelRatio || 1);
      if (!w || !h) return;
      if (el.width !== Math.round(w * r)) { el.width = Math.round(w * r); el.height = Math.round(h * r); }
      cx.setTransform(r, 0, 0, r, 0, 0);
      amp.current = calm ? lively : amp.current + (lively - amp.current) * 0.07;
      paintLight(cx, w, h, calm ? 0 : now / 1000, amp.current);
      // At rest it settles and stops: nothing is drawn while nothing happens.
      if (!calm && raf && (lively > 0.2 || Math.abs(amp.current - lively) > 0.01)) frame = raf(paint);
    };
    if (raf) frame = raf(paint); else paint(0);
    return () => globalThis.cancelAnimationFrame?.(frame);
  }, [lively]);
  return <div class="dock-light" aria-hidden="true"><canvas ref={ref} /></div>;
}

const face = (mood: Mood): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(faceSvg(mood))}`;

/** The pointer rests this long before the pill opens, so one passing over it opens nothing. */
export const PILL_OPEN_MS = 120;
/** And it stays this long after the pointer has left. */
export const PILL_CLOSE_MS = 380;
/** The first time: how long until it shows what it holds, and for how long. */
export const PILL_HELLO_MS = 2400;
/** Two lines of words. The view keeps this much clear, so that it does not shift with every sentence. */
const PILL_WORDS = 66;
/** How wide it opens, and how much of that the face takes. */
const PILL_MAX = 560, PILL_FACE = 44;
/** How long words that nothing follows stay before it shrinks to the face. */
export const pillStays = (text: string): number => 2600 + text.length * 62;

/** One surface in three sizes. `still`: the face. `say`: the face and a line of words. `open`: the words, the box and the film's bar. */
export type PillState = "still" | "say" | "open";

/** Keyboard focus, or the caret in the box. A button that was only clicked does not hold it open. */
function holds(root: HTMLElement): boolean {
  const el = root.ownerDocument.activeElement;
  if (!el || !root.contains(el)) return false;
  if (el.tagName === "INPUT") return true;
  try { return el.matches(":focus-visible"); } catch { return true; }
}

export function BoardDock(p: DockProps) {
  const root = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null), words = useRef<HTMLDivElement>(null), knob = useRef<HTMLButtonElement>(null), inner = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState("");
  const [over, setOver] = useState(false);
  const [held, setHeld] = useState(false);
  /** Opened by a press or a picked card, until the person goes elsewhere. */
  const [called, setCalled] = useState(false);
  /** Folded on purpose (sent, or Escape), though the pointer or the caret is still here: until either moves. */
  const [folded, setFolded] = useState(false);
  const [fresh, setFresh] = useState(true);
  const [size, setSize] = useState({ w: 0, h: 0, full: PILL_MAX, more: 0 });
  const { saying, film } = p, busy = saying?.kind === "busy";
  // Words nothing follows are read once, and then it is out of the way. A film's own words stay as long as their scene.
  useEffect(() => {
    if (!saying) { setFresh(false); return; }
    setFresh(true);
    if (saying.kind === "busy") return;
    const t = setTimeout(() => setFresh(false), pillStays(saying.text));
    return () => clearTimeout(t);
  }, [saying?.key, saying?.text, saying?.kind]);
  const state: PillState = !folded && (over || held || called || draft !== "") ? "open" : saying && (busy || fresh || (film?.playing && !film.reading)) ? "say" : "still";

  const foldTold = useRef(p.onFold);
  foldTold.current = p.onFold;
  useEffect(() => { if (state !== "open") foldTold.current?.(); }, [state]);

  /** A finger has no hover: a tap opens it, and does not raise the keyboard. */
  const touch = useRef(false), opened = useRef(false);
  const typing = useRef(p.onTyping);
  typing.current = p.onTyping;
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const later = (ms: number, run: () => void) => { clearTimeout(timer.current); timer.current = setTimeout(run, ms); };
  useEffect(() => () => clearTimeout(timer.current), []);
  // A card was picked: this is about it now.
  const about = p.opensOnPick ? p.about?.title : undefined;
  useEffect(() => { if (about) { setFolded(false); setCalled(true); } else setCalled(false); }, [about]);
  const met = useRef(p.met);
  met.current = p.met;
  const stranger = !!p.met && !!saying, hello = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    if (!stranger) return;
    hello.current = setTimeout(() => { setCalled(true); hello.current = setTimeout(() => { setCalled(false); met.current?.(); }, PILL_HELLO_MS); }, PILL_HELLO_MS);
    return () => clearTimeout(hello.current);
  }, [stranger]);
  /** The person found it by themselves: nothing left to show them. */
  const greeted = () => { if (!met.current) return; clearTimeout(hello.current); met.current(); };
  // A press anywhere else folds it; what was typed stays.
  useEffect(() => {
    if (state !== "open") return;
    const doc = root.current?.ownerDocument;
    const away = (e: Event) => { if (root.current?.contains(e.target as Node)) return; setOver(false); setHeld(false); setCalled(false); setFolded(true); typing.current(false); input.current?.blur(); };
    doc?.addEventListener("pointerdown", away, true);
    return () => doc?.removeEventListener("pointerdown", away, true);
  }, [state]);

  // The words decide how wide and how tall it is. They are laid out at the open width in every state, so nothing re-flows as it grows.
  const tell = useRef(p.onSize);
  tell.current = p.onSize;
  useLayoutEffect(() => {
    const el = root.current, stage = el?.parentElement;
    if (!el || !stage) return;
    const measure = () => {
      const full = Math.min(PILL_MAX, Math.max(240, (stage.clientWidth || PILL_MAX + 24) - 24)), w = words.current?.offsetWidth ?? 0, h = words.current?.offsetHeight ?? 0, more = inner.current?.scrollHeight ?? 0;
      setSize((s) => (s.w === w && s.h === h && s.full === full && s.more === more ? s : { w, h, full, more }));
      // Words longer than their box take a Tab stop, so that the arrow keys can scroll them.
      const said = words.current;
      if (said) for (const [name, value] of [["tabindex", "0"], ["role", "group"], ["aria-label", "What it said"]] as const) if (said.scrollHeight > said.clientHeight + 1) said.setAttribute(name, value); else said.removeAttribute(name);
    };
    measure();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    ro?.observe(stage);
    if (words.current) ro?.observe(words.current);
    if (inner.current) ro?.observe(inner.current);
    return () => ro?.disconnect();
  }, [saying?.key, saying?.text, !!p.tray]);
  // The view keeps clear of the words, not of the open box: that one is there only while the person is.
  const rest = Math.max(PILL_FACE, saying ? size.h : 0);
  useLayoutEffect(() => tell.current(Math.max(PILL_WORDS, rest)), [rest]);
  // What else stands at the foot of the board (a picked card's tools, a message) stands above it, open or not.
  const tall = rest + (state === "open" ? size.more : 0);
  useLayoutEffect(() => {
    const app = root.current?.closest<HTMLElement>(".canvas-app");
    app?.style.setProperty("--dock-h", `${tall + 16}px`);
    return () => { app?.style.removeProperty("--dock-h"); };
  }, [tall]);

  // A draft goes with the box: nothing waits for it any more.
  useEffect(() => () => typing.current(false), []);
  /** Out of the way, so that what was asked for can be seen. The caret stays where it is, and the next key brings the box back. */
  const fold = () => { setFolded(true); setCalled(false); };
  /** After a tap on the film's own controls the finger is gone, and what it asked for is behind the box. */
  const tapped = () => { if (touch.current) fold(); };
  /** What was pressed may be gone the next moment (Send, Undo, a card's name). The caret goes back to the box, so that focus is never lost. */
  const back = () => { if (!touch.current) input.current?.focus({ preventScroll: true }); };
  const submit = () => {
    const text = draft.trim();
    if (!text || !p.send) return;
    setDraft(""); p.onTyping(false); back(); fold(); p.send(text);
  };
  const width = state === "open" ? size.full : state === "say" ? Math.min(size.full, PILL_FACE + (size.w || size.full - PILL_FACE)) : PILL_FACE;
  const total = film?.scenes.reduce((n, s) => n + s.ms, 0) ?? 0, past = film ? film.scenes.slice(0, film.ended ? undefined : film.at).reduce((n, s) => n + s.ms, 0) : 0;
  return (
    <section ref={root} class="board-dock" data-state={state} aria-label="Talk to the board" data-mini-region="board-dock" data-mini-region-label="Talk to the board"
      style={{ width: `${width}px`, "--full": `${size.full}px` } as never}
      onPointerDown={(e) => { e.stopPropagation(); touch.current = e.pointerType === "touch"; greeted(); if (touch.current && state !== "open") { setFolded(false); setCalled(true); opened.current = true; } else opened.current = false; }} onWheel={(e) => e.stopPropagation()}
      onPointerEnter={(e) => { if (e.pointerType !== "touch") later(state === "open" ? 0 : PILL_OPEN_MS, () => { setOver(true); setFolded(false); }); }}
      onPointerLeave={(e) => { if (e.pointerType !== "touch") later(PILL_CLOSE_MS, () => { setOver(false); setCalled(false); setFolded((f) => f && held); }); }}
      onFocusIn={() => { const on = !!root.current && holds(root.current); setHeld(on); if (on) { setFolded(false); greeted(); if (draft.trim()) p.onTyping(true); } }}
      onFocusOut={(e) => { if (!root.current?.contains(e.relatedTarget as Node | null)) { setHeld(false); setCalled(false); } }}
      onKeyDown={(e) => { ownKeys(e); if (e.isComposing) return; if (e.key === "Escape" && state === "open") {
        e.preventDefault(); setDraft(""); p.onTyping(false);
        // Nothing keeps focus that cannot be seen: the box waits for the next key, and any other control hands it to the face.
        if (e.target !== input.current) knob.current?.focus({ preventScroll: true });
        fold(); setHeld(false);
      } else if (folded && e.key !== "Escape" && e.key !== "Enter" && e.key !== "Tab" && e.key !== "Shift") { setFolded(false); setHeld(true); } }}>
      {/* Always here and never replaced, so that a screen reader hears each sentence once. */}
      <p class="sr-only" role="status">{saying?.text ?? ""}</p>
      <div class="dock-top">
        <button ref={knob} type="button" class="dock-face" aria-label={p.send ? "Talk to the board" : "About this board"} aria-expanded={state === "open"} onClick={(e) => {
          // Pressed while open, it folds: with a finger there is no other way that leaves the film running. The tap that opened it is not that press.
          if (state === "open" && touch.current && !opened.current) { setCalled(false); setHeld(false); fold(); typing.current(false); return; }
          setFolded(false); setCalled(true);
          if (!touch.current || e.detail === 0) input.current?.focus({ preventScroll: true });
        }}>
          {p.memory ? <svg class="dock-ring" data-memory="" viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="20.5" /><circle data-past="" cx="22" cy="22" r="20.5" pathLength={1} style={{ strokeDasharray: `${(p.memory.full / 100).toFixed(3)} 1` }} /><line x1="39.500" y1="22" x2="42.500" y2="22" style={{ rotate: `${p.memory.mark * 3.6}deg` }} /></svg>
            : film && total > 0 && <svg class="dock-ring" viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="20.5" /><circle data-past="" cx="22" cy="22" r="20.5" pathLength={1} style={{ strokeDasharray: `${(past / total).toFixed(3)} 1` }} /></svg>}
          <img src={face(p.mood && p.mood !== "work" ? p.mood : film?.ended ? "done" : "work")} alt="" width={27} height={27} />
        </button>
        <div class="dock-say" style={{ height: `${state === "still" ? PILL_FACE : rest}px` }}>
          {saying && (
            <div ref={words} key={saying.key} class="dock-bubble" data-kind={saying.kind}>
              {busy
                ? <>{saying.text}<span class="dock-dots" aria-hidden="true"><i /><i /><i /></span></>
                : <>
                  <span aria-hidden="true">{saying.text.split(" ").map((w, i) => <span key={i} class="dock-word" style={{ "--i": Math.min(i, 60) } as never}>{w} </span>)}</span>
                  {saying.source && (saying.source.url
                    ? <a href={saying.source.url} target="_blank" rel="noopener noreferrer">{saying.source.name}</a>
                    : <span class="dock-source">{saying.source.name}</span>)}
                </>}
            </div>
          )}
        </div>
      </div>
      <div class="dock-more"><div ref={inner}>
        {p.send ? (
          <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
            {p.about && <button type="button" class="dock-about" aria-label={`Stop talking about ${p.about.title}`} onClick={() => { p.about?.clear(); back(); }}><span>{p.about.title}</span><Icon name="x" size={12} /></button>}
            <input ref={input} value={draft} maxLength={1000} aria-label={p.about ? `Say something about ${p.about.title}` : "Say something to the board"} placeholder={p.placeholder} autocomplete="off"
              onInput={(e) => { setFolded(false); setDraft(e.currentTarget.value); p.onTyping(e.currentTarget.value.trim() !== ""); }}
              onBlur={() => { if (!draft.trim()) p.onTyping(false); }} />
            {p.offer && !draft && <button type="button" class="dock-offer" onClick={() => { p.offer?.run(); back(); fold(); }}><span>{p.offer.label}</span></button>}
            <button type="submit" class="dock-send" aria-label="Send" title="Send" disabled={!draft.trim()}><Icon name="send" size={16} /></button>
          </form>
        ) : <p class="dock-closed">{p.closed}</p>}
        <div class="dock-foot">
          {film && <>
            <IconButton icon={film.playing ? "pause" : "play"} label={film.playing ? "Pause" : film.ended ? "Play again" : "Play"} onClick={() => { film.toggle(); tapped(); }} disabled={film.reading} />
            <div class="dock-bar">
              {film.scenes.map((s, i) => (
                <button key={s.id} type="button" data-first={s.first ? "" : undefined} style={{ flexGrow: s.ms }} title={s.name} aria-label={`Go to: ${s.name}`} aria-current={i === film.at ? "step" : undefined} onClick={() => { film.go(i); tapped(); }}>
                  <i data-past={i < film.at || (i === film.at && film.ended) ? "" : undefined}
                    {...(i === film.at && !film.ended ? { key: `${s.id}:now`, "data-now": "", style: { animationDuration: `${s.ms}ms`, animationPlayState: film.moving ? "running" : "paused" } } : {})} />
                </button>
              ))}
            </div>
            <button type="button" class="dock-mode" aria-pressed={film.reading} onClick={() => film.read(!film.reading)}><Icon name={film.reading ? "play" : "book"} size={14} />{film.reading ? "Watch" : "Read"}</button>
          </>}
          {film && p.tools && <span class="dock-gap" aria-hidden="true" />}
          {p.tools}
          <IconButton icon="x" label="Hide this" onClick={p.hide} />
        </div>
        {p.tray}
      </div></div>
      {busy && <Light lively={1} />}
    </section>
  );
}

/** What is left of it once hidden: a small face in the corner, to bring it back. */
export function DockHidden({ label, show, mood = "work" }: { label: string; show(): void; mood?: Mood }) {
  return <button type="button" class="dock-back" aria-label={label} title={label} onClick={show}><img src={face(mood)} alt="" width={22} height={22} /></button>;
}

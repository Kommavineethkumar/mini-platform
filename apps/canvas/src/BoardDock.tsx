// The Canvas speaks, and you can talk to it: a thought bubble, a small box to type in, and under a film its bar. The same three on a
// board an agent explains (useFilm.tsx) and on any other board (useBoardAsk.tsx). A dotted light along the box moves while it speaks or
// thinks, and is still otherwise.
import { faceSvg } from "@mini/boardkit";
import { Icon, IconButton, reducedMotion } from "@mini/kit";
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
  hide(): void;
  /** How tall it is, so that the view keeps clear of it. */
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

const face = (mood: "work" | "done"): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(faceSvg(mood))}`;

export function BoardDock(p: DockProps) {
  const root = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState("");
  const [talking, setTalking] = useState(false);
  const { saying, film } = p, busy = saying?.kind === "busy";
  // The light is lively for about as long as the words take to come in.
  useEffect(() => {
    if (!saying || busy) { setTalking(false); return; }
    setTalking(true);
    const t = setTimeout(() => setTalking(false), Math.min(4200, saying.text.length * 32));
    return () => clearTimeout(t);
  }, [saying?.key, saying?.text, busy]);
  const size = useRef(p.onSize);
  size.current = p.onSize;
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    // Everything else at the foot of the board stands above it.
    const app = el.closest<HTMLElement>(".canvas-app");
    const tell = () => { size.current(el.offsetHeight); app?.style.setProperty("--dock-h", `${el.offsetHeight + 16}px`); };
    tell();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(tell) : null;
    ro?.observe(el);
    return () => { ro?.disconnect(); app?.style.removeProperty("--dock-h"); };
  }, []);
  // A draft goes with the box: nothing waits for it any more.
  const typing = useRef(p.onTyping);
  typing.current = p.onTyping;
  useEffect(() => () => typing.current(false), []);
  const submit = () => {
    const text = draft.trim();
    if (!text || !p.send) return;
    setDraft(""); p.onTyping(false); p.send(text);
  };
  return (
    <section ref={root} class="board-dock" aria-label="Talk to the board" data-mini-region="board-dock" data-mini-region-label="Talk to the board"
      onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}
      onKeyDown={ownKeys}>
      {saying && (
        <div class="dock-thought">
          <img class="dock-face" src={face(film?.ended ? "done" : "work")} alt="" width={44} height={44} />
          <div key={saying.key} class="dock-bubble" data-kind={saying.kind} role="status">
            {busy
              ? <>{saying.text}<span class="dock-dots" aria-hidden="true"><i /><i /><i /></span></>
              : <>
                <span class="sr-only">{saying.text}</span>
                <span aria-hidden="true">{saying.text.split(" ").map((w, i) => <span key={i} class="dock-word" style={{ "--i": Math.min(i, 60) } as never}>{w} </span>)}</span>
                {saying.source && (saying.source.url
                  ? <a href={saying.source.url} target="_blank" rel="noopener noreferrer">{saying.source.name}</a>
                  : <span class="dock-source">{saying.source.name}</span>)}
              </>}
          </div>
        </div>
      )}
      <div class="dock-box">
        {p.send ? (
          <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
            {p.about && <button type="button" class="dock-about" aria-label={`Stop talking about ${p.about.title}`} onClick={p.about.clear}>{p.about.title}<Icon name="x" size={12} /></button>}
            <input ref={input} value={draft} maxLength={1000} aria-label={p.about ? `Say something about ${p.about.title}` : "Say something to the board"} placeholder={p.placeholder} autocomplete="off"
              onInput={(e) => { setDraft(e.currentTarget.value); p.onTyping(e.currentTarget.value.trim() !== ""); }}
              onBlur={() => { if (!draft.trim()) p.onTyping(false); }}
              onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); setDraft(""); p.onTyping(false); e.currentTarget.blur(); } }} />
            {p.offer && !draft && <button type="button" class="dock-offer" onClick={p.offer.run}>{p.offer.label}</button>}
            <button type="submit" class="dock-send" aria-label="Send" disabled={!draft.trim()}><Icon name="send" size={16} /></button>
          </form>
        ) : <p class="dock-closed">{p.closed}</p>}
        <Light lively={busy ? 1 : talking ? 0.62 : 0.14} />
      </div>
      <div class="dock-foot">
        {film && <>
          <IconButton icon={film.playing ? "pause" : "play"} label={film.playing ? "Pause" : film.ended ? "Play again" : "Play"} onClick={film.toggle} disabled={film.reading} />
          <div class="dock-bar">
            {film.scenes.map((s, i) => (
              <button key={s.id} type="button" data-first={s.first ? "" : undefined} style={{ flexGrow: s.ms }} aria-label={`Go to: ${s.name}`} aria-current={i === film.at ? "step" : undefined} onClick={() => film.go(i)}>
                <i data-past={i < film.at || (i === film.at && film.ended) ? "" : undefined}
                  {...(i === film.at && !film.ended ? { key: `${s.id}:now`, "data-now": "", style: { animationDuration: `${s.ms}ms`, animationPlayState: film.moving ? "running" : "paused" } } : {})} />
              </button>
            ))}
          </div>
          <button type="button" class="dock-mode" aria-pressed={film.reading} onClick={() => film.read(!film.reading)}><Icon name={film.reading ? "play" : "book"} size={14} />{film.reading ? "Watch" : "Read"}</button>
        </>}
        <IconButton icon="x" label="Hide this" onClick={p.hide} />
      </div>
    </section>
  );
}

/** What is left of it once hidden: the face, to bring it back. */
export function DockHidden({ label, show }: { label: string; show(): void }) {
  return <button type="button" class="dock-back" aria-label={label} title={label} onClick={show}><img src={face("work")} alt="" width={30} height={30} /></button>;
}

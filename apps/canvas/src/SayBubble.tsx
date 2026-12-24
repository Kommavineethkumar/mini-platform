// Cursor chat (Labs, cursorSay.ts): the bubble you type beside your own pointer, and the ones others on the board are
// typing beside theirs. Both live in the stage, over the board, and take no pointer: the board stays in reach under them.
import { isApplePlatform } from "@mini/kit";
import type { JSX } from "preact";
import { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from "preact/hooks";
import { isApplePlatform } from "@mini/kit";
import type { CollabPeer } from "@mini/types";
import { SAY_FADE_MS, SAY_LINGER_MS, SAY_MAX, cleanSay, liveSay } from "./cursorSay";

type Pt = { x: number; y: number };

/** In screen pixels: where a bubble sits from the tip of its pointer, below and right of the name tag. */
export const SAY_OFFSET: Pt = { x: 14, y: 34 };
const EDGE_GAP = 8;

/** Flip the local editor away from the edge before clamping it. This never moves the board pointer. */
function editorAxis(pointer: number, offset: number, size: number, span: number): number {
  const far = Math.max(0, span - size - EDGE_GAP);
  const preferred = pointer + offset;
  return Math.max(0, Math.min(far, preferred <= far ? preferred : pointer - size - EDGE_GAP));
}

/** One peer's bubble, at their pointer's place on the stage (`x`, `y`); nothing when they are not saying anything. */
export function PeerSay({ peer, x, y }: { peer: Pick<CollabPeer, "live" | "hue" | "id"> & { session?: string }; x: number; y: number }): JSX.Element | null {
  const say = liveSay(peer);
  if (!say) return null;
  // Keyed on `done`, so letting go starts the linger and fade afresh.
  return (
    <span key={`${peer.session ?? peer.id}:${say.done ? "done" : "typing"}`} class="say-bubble" data-peer-hue={peer.hue % 8} data-done={say.done ? "" : undefined}
      aria-hidden="true" style={{ transform: `translate(${x + SAY_OFFSET.x}px, ${y + SAY_OFFSET.y}px)`, ...(say.done ? { animationDelay: `${SAY_LINGER_MS}ms`, animationDuration: `${SAY_FADE_MS}ms` } : {}) }}>
      {say.text}
    </span>
  );
}

/** What the board asks of the composer: open it at the pointer. False when it cannot open (no board, the switch off). */
export interface SayHandle { open(): boolean }

export interface SayComposerProps {
  handle: { current: SayHandle | null };
  canvasRef: { readonly current: HTMLCanvasElement | null };
  /** My hue, so my bubble wears the colour others see it in. */
  hue: number;
  /** The words so far, `done` once let go; null takes the bubble down. */
  send(say: { text: string; done: boolean } | null): void;
  /** Mod+Enter: keep the words as a sticky note at this point on the stage. False when the board cannot be changed. */
  keep(text: string, at: Pt): boolean;
}

/** Your own bubble: a one-line field that rides beside your pointer while you type, then lingers and fades once sent. */
export function SayComposer({ handle, canvasRef, hue, send, keep }: SayComposerProps): JSX.Element | null {
  const disclosure = useId();
  const instructions = useId();
  const [say, setSay] = useState<{ text: string; done: boolean } | null>(null);
  const [at, setAt] = useState<Pt | null>(null);
  const atNow = useRef(at);
  atNow.current = at;
  const field = useRef<HTMLInputElement>(null), cue = useRef<HTMLElement>(null);
  const editing = !!say && !say.done;
  const keepInView = () => {
    const board = canvasRef.current, anchor = atNow.current, input = field.current, label = cue.current;
    if (!board?.clientWidth || !board.clientHeight || !anchor || !input || !label) return;
    const x = editorAxis(anchor.x, SAY_OFFSET.x, Math.max(input.offsetWidth, label.offsetWidth), board.clientWidth);
    const y = editorAxis(anchor.y, SAY_OFFSET.y, input.offsetHeight, board.clientHeight);
    input.style.transform = `translate(${x}px, ${y}px)`;
    label.style.transform = `translate(${x}px, max(0px, calc(${y}px - 100% - var(--sp-1))))`;
  };
  useLayoutEffect(keepInView);
  useEffect(() => {
    const board = canvasRef.current, input = field.current, label = cue.current;
    if (!editing || !board || !input || !label || typeof ResizeObserver !== "function") return;
    const resize = new ResizeObserver(keepInView);
    for (const item of [board, input, label]) resize.observe(item);
    return () => resize.disconnect();
  }, [editing, canvasRef]);
  const pointer = useRef<Pt | null>(null), shown = useRef(false), typing = useRef(false), linger = useRef<ReturnType<typeof setTimeout> | null>(null);
  shown.current = say !== null;
  const sendRef = useRef(send);
  sendRef.current = send;
  const stopLinger = () => { if (linger.current !== null) { clearTimeout(linger.current); linger.current = null; } };
  const close = () => { typing.current = false; stopLinger(); setSay(null); sendRef.current(null); };
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const move = (e: PointerEvent) => {
      const b = el.getBoundingClientRect(), p = { x: e.clientX - b.left, y: e.clientY - b.top };
      pointer.current = p;
      if (shown.current) setAt(p);
    };
    el.addEventListener("pointermove", move);
    return () => el.removeEventListener("pointermove", move);
  }, [canvasRef.current]);
  useEffect(() => () => { stopLinger(); sendRef.current(null); }, []);
  useImperativeHandle(handle, () => ({
    open() {
      const el = canvasRef.current;
      if (!el) return false;
      stopLinger();
      setAt(pointer.current ?? { x: el.clientWidth / 2, y: el.clientHeight / 2 });
      setSay({ text: "", done: false });
      typing.current = true;
      return true;
    },
  }), []);
  if (!say || !at) return null;
  const style = { transform: `translate(${at.x + SAY_OFFSET.x}px, ${at.y + SAY_OFFSET.y}px)` };
  if (say.done) {
    return <span key="done" class="say-bubble" data-peer-hue={hue % 8} data-done="" aria-hidden="true" style={{ ...style, animationDelay: `${SAY_LINGER_MS}ms`, animationDuration: `${SAY_FADE_MS}ms` }}>{say.text}</span>;
  }
  const letGo = () => {
    const text = say.text.trim();
    if (!text) { close(); return; }
    typing.current = false;
    setSay({ text, done: true });
    sendRef.current({ text, done: true });
    stopLinger();
    linger.current = setTimeout(() => { linger.current = null; setSay(null); sendRef.current(null); }, SAY_LINGER_MS + SAY_FADE_MS);
    canvasRef.current?.focus();
  };
  const cueStyle = { transform: `translate(${at.x + SAY_OFFSET.x}px, calc(${at.y + SAY_OFFSET.y}px - 100% - var(--sp-1)))`, fontSize: "var(--fs-meta)" };
  return (
    <>
      <small ref={cue} id={disclosure} class="say-bubble say-draft-cue" data-peer-hue={hue % 8} style={cueStyle}>Shared as you type</small>
      <span id={instructions} class="sr-only">Escape hides the bubble but does not take back words already seen. {isApplePlatform() ? "Ctrl+Enter or Command+Enter" : "Ctrl+Enter"} tries to keep a sticky note.</span>
      <input key="typing" class="say-bubble say-input" data-peer-hue={hue % 8} style={style} aria-label="Say something to the board" aria-describedby={`${disclosure} ${instructions}`} placeholder="Say something…"
        maxLength={SAY_MAX} value={say.text} autoComplete="off" spellcheck={false} ref={(el) => {
          field.current = el;
          if (el && el.ownerDocument.activeElement !== el) el.focus({ preventScroll: true });
        }}
        onInput={(e) => { const text = cleanSay(e.currentTarget.value); setSay({ text, done: false }); sendRef.current(text.trim() ? { text, done: false } : null); }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") { e.preventDefault(); close(); canvasRef.current?.focus(); return; }
          if (e.key !== "Enter" || e.isComposing) return;
          e.preventDefault();
          const text = say.text.trim();
          if ((e.metaKey || e.ctrlKey) && text && keep(text, at)) { close(); canvasRef.current?.focus(); return; }
          letGo();
        }}
        onBlur={() => { if (typing.current) close(); }} />
    </>
  );
}

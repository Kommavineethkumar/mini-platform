// Since you last looked (boardSince.ts): the quiet line in the board's notice place, with Show me and a Dismiss, and the stepper
// that takes its place while the person is taken through what changed. The board itself is moved and outlined by useBoardSince.tsx.
import { useEffect, useId, useRef } from "preact/hooks";
import { frameHidden, Icon, IconButton, linkButtonClass, onFrameHidden } from "@mini/kit";
import "./boardSince.css";

/** On screen for this long, with Canvas shown, and the line was seen. */
export const LINE_SEEN_MS = 1500;

export function SinceLine({ text, onSeen, onShow, onDismiss }: { text: string; onSeen(): void; onShow(): void; onDismiss(): void }) {
  const id = useId(), seen = useRef(onSeen);
  seen.current = onSeen;
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const arm = () => { clearTimeout(t); if (!frameHidden()) t = setTimeout(() => seen.current(), LINE_SEEN_MS); };
    arm();
    const off = onFrameHidden(arm);
    return () => { clearTimeout(t); off(); };
  }, []);
  return (
    <div role="status" class="mini-toast board-since" data-mini-region="board-since" data-mini-region-label="Since you last looked">
      <span class="ti"><Icon name="users" size={15} /></span>
      <span class="tt"><span id={id}>{text}</span><span aria-hidden="true"> · </span>
        <button type="button" class={linkButtonClass("accent", "inline", "hover")} aria-describedby={id} onClick={onShow}>Show me</button>
      </span>
      <button type="button" class="ib tx" aria-label="Dismiss" title="Dismiss" onClick={onDismiss}><Icon name="x" size={13} /></button>
    </div>
  );
}

export interface SinceStop { title: string; words: string; read?: (() => void) | undefined }

/** One place of several: what is there, and the ways on, back and out. */
export function SinceSteps({ stop, at, of, onGo, onEnd }: { stop: SinceStop; at: number; of: number; onGo(at: number): void; onEnd(): void }) {
  const box = useRef<HTMLDivElement>(null);
  // Show me went away as it was pressed: the keyboard goes on with Next, or with Done when there is one place only.
  useEffect(() => { box.current?.querySelector<HTMLButtonElement>(of > 1 ? '[aria-label="Next place"]' : "[data-done]")?.focus({ preventScroll: true }); }, []);
  // At either end the button that was pressed has nowhere further to go: the keyboard moves to Done, never to nothing.
  useEffect(() => {
    const doc = box.current?.ownerDocument, on = doc?.activeElement;
    if (doc && (on === doc.body || (on instanceof HTMLButtonElement && on.disabled && box.current?.contains(on)))) box.current?.querySelector<HTMLButtonElement>("[data-done]")?.focus({ preventScroll: true });
  }, [at]);
  return (
    <div ref={box} role="group" aria-label="What changed since you last looked" class="mini-toast board-since board-since-steps" data-mini-region="board-since" data-mini-region-label="What changed since you last looked">
      <span class="tt"><strong class="ell">{stop.title}</strong><span class="ts">{stop.words}</span></span>
      {stop.read && <button type="button" class={linkButtonClass("accent", "inline", "hover")} onClick={stop.read}>Read</button>}
      {of > 1 && <span class="board-since-go">
        <IconButton icon="left" label="Previous place" disabled={at === 0} onClick={() => onGo(at - 1)} />
        <span class="num" role="status">{at + 1} of {of}</span>
        <IconButton icon="right" label="Next place" disabled={at === of - 1} onClick={() => onGo(at + 1)} />
      </span>}
      <button type="button" class={linkButtonClass("accent", "inline", "hover")} data-done="" onClick={onEnd}>Done</button>
    </div>
  );
}

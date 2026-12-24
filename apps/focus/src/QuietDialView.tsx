// A calmer timer (Labs): the face of a dial that shows less, and the choice of what it shows.
import { LinkButton, MenuItem, Popover } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { dialWords, FACE_KEY, FACES, parseFace, spokenLeft, type Face, type QuietFace } from "./quietDial";
import { useKept, type KeptKey } from "./useKept";

const KEPT: KeptKey<Face> = { key: FACE_KEY, parse: parseFace, pack: (f) => (f === "full" ? undefined : f) };
/** How long a press keeps the exact time in view, for a screen with no pointer to rest on it. */
const PEEK_MS = 5000;

/** The choice for the workspace in front: undefined while the lab is off. */
export function useTimerFace(on: boolean, workspace: string | undefined) {
  const kept = useKept(on, workspace, KEPT);
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [on, workspace]);
  return on ? {
    face: kept.value ?? "full",
    failed,
    choose: (f: Face) => { setFailed(false); void kept.change(() => f).then((ok) => { if (!ok) setFailed(true); }); },
  } : undefined;
}
export type TimerFace = NonNullable<ReturnType<typeof useTimerFace>>;

/** Whether the exact time is asked for: the pointer rests on the dial, the keyboard is on it, or it was just pressed. */
export function usePeek(active: boolean) {
  const [hover, setHover] = useState(false), [focus, setFocus] = useState(false), [pressed, setPressed] = useState(0);
  // The dial that was pointed at has gone, and no leave comes from it.
  useEffect(() => { if (!active) { setHover(false); setFocus(false); setPressed(0); } }, [active]);
  useEffect(() => {
    if (!pressed) return;
    const t = setTimeout(() => setPressed(0), PEEK_MS);
    return () => clearTimeout(t);
  }, [pressed]);
  return {
    peeking: hover || focus || pressed > 0,
    on: {
      onPointerEnter: (e: PointerEvent) => { if (e.pointerType !== "touch") setHover(true); },
      onPointerLeave: () => setHover(false),
      onFocus: (e: FocusEvent) => setFocus((e.currentTarget as HTMLElement).matches(":focus-visible")),
      onBlur: () => { setFocus(false); setPressed(0); },
      onClick: () => setPressed((n) => n + 1),
    },
  };
}
export type Peek = ReturnType<typeof usePeek>;

/** What sits inside the ring. `seconds` is what the dial draws, `exact` the time in full while it is asked for. */
export function QuietFaceView(props: { face: QuietFace; seconds: number; paused: boolean; exact: string | undefined; peek: Peek["on"] }) {
  const { number, words } = dialWords(props.face, props.seconds, props.paused);
  return <button type="button" class="dial-face dial-peek" {...props.peek}>
    {/* The spoken words change by the minute, so a screen reader resting here is not told every second. */}
    <span class="sr-only">{spokenLeft(props.seconds, props.paused)}. Show the exact time</span>
    {(props.exact ?? number) !== "" && <span class="time" aria-hidden="true">{props.exact ?? number}</span>}
    {(props.exact !== undefined || words !== "") && <span class="dial-caption dial-words" aria-hidden="true">{props.exact !== undefined && !props.paused ? "Remaining" : words}</span>}
  </button>;
}

const MENU_WIDTH = 260;

/** A small menu under the dial that says what it shows now. */
export function FaceChoice({ timer }: { timer: TimerFace }) {
  const [at, setAt] = useState<{ x: number; y: number }>();
  const box = useRef<HTMLSpanElement>(null);
  const name = FACES.find((f) => f.face === timer.face)?.name;
  return <>
    <span class="face-choice" ref={box}><LinkButton tone="muted" trailingIcon="down" haspopup="menu" expanded={!!at} label={`Timer shows: ${name}`} onClick={(e) => {
      const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setAt(at ? undefined : { x: Math.max(8, b.left + b.width / 2 - MENU_WIDTH / 2), y: b.bottom + 4 });
    }}>{name}</LinkButton></span>
    {at && <Popover x={at.x} y={at.y} width={MENU_WIDTH} label="What the timer shows" onClose={() => setAt(undefined)}>
      {FACES.map((f) => <MenuItem key={f.face} check={f.face === timer.face} sub={f.says} onClick={() => {
        setAt(undefined); timer.choose(f.face);
        box.current?.querySelector("button")?.focus();
      }}>{f.name}</MenuItem>)}
    </Popover>}
    {timer.failed && <p class="lab-line" role="alert">Your choice could not be saved on this device.</p>}
  </>;
}

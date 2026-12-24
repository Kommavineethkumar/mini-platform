// Read aloud (Labs: the Reader's `labsReadAloud`), as the view holds it: whether a PDF is being read, from where, and the
// passage being spoken. What speaks, the bar and the marks are fetched the first time it starts (ReadAloud.tsx). Reading lasts
// as long as that component is mounted and not a moment longer: another PDF, a closed one, a presentation, the switch turned
// off or the view going away all take it out of the page, and it goes silent as it leaves. Off, this holds a few empty values.
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { lazyPanel } from "../lazyPanel";
import type { DocState, ReaderSession } from "../session";
import type { DrawnPage } from "../view/PageView";
import { engineOf, NO_TEXT, NO_VOICE, NO_WORDS, speechHere } from "./engine";
import type { Passage } from "./passages";
import { selectionSpot, type Spot } from "./spot";

const SpokenOnPage = lazyPanel(() => import("./ReadAloud").then((m) => m.SpokenOnPage));
const SpokenInFlow = lazyPanel(() => import("./ReadAloud").then((m) => m.SpokenInFlow));
export const ReadAloud = lazyPanel(() => import("./ReadAloud").then((m) => m.ReadAloud));

/** One reading, from the press that started it. */
export interface Run { key: number; generation: number; page: number; spot: Spot | null }

export interface AloudApi {
  on: boolean;
  run: Run | null;
  /** The passage being spoken, or paused on. */
  at: Passage | null;
  show(at: Passage | null): void;
  /** Start from the page being read, or from the selection. Pressed again, it starts afresh from there. */
  start(selection: boolean): void;
  stop(): void;
  /** The voice is reading and the page follows it: page turns are not announced over it. */
  quiet: { current: boolean };
  /** Told by the marks each time they are drawn. */
  placed: { current: (() => void) | null };
  /** What lies over a drawn page, with the passage being spoken marked when it is on it. */
  over(base: ((d: DrawnPage) => ComponentChildren) | undefined): ((d: DrawnPage) => ComponentChildren) | undefined;
  /** The same mark in the reading view. */
  inFlow: ComponentChildren;
}

export function useReadAloud({ on, session, s, stage, covered }: {
  on: boolean; session: ReaderSession; s: DocState; stage: { current: HTMLElement | null };
  /** The pages are given over to something with no room for the bar: reading stops. */
  covered: boolean;
}): AloudApi {
  const [asked, setAsked] = useState<Run | null>(null);
  const [at, show] = useState<Passage | null>(null);
  const quiet = useRef(false), placed = useRef<(() => void) | null>(null), count = useRef(0);
  const run = asked && on && !covered && s.status === "ready" && asked.generation === s.generation ? asked : null;
  const stop = useCallback(() => { quiet.current = false; setAsked(null); show(null); }, []);
  // For good: it does not begin again by itself when the PDF comes back or the switch is turned on.
  const gone = asked !== null && !run;
  useEffect(() => { if (gone) stop(); }, [gone]);
  const start = useCallback((selection: boolean) => {
    const st = session.state;
    if (st.status !== "ready") return;
    const spot = selection ? selectionSpot(stage.current) : null;
    show(null);
    setAsked({ key: ++count.current, generation: st.generation, page: spot?.page ?? st.page, spot });
  }, []);
  const now = run ? at : null, page = now ? (s.model ?? s.preview)?.pages[now.page - 1] : undefined;
  const mark = () => placed.current?.();
  return {
    on, run, at: now, show, start, stop, quiet, placed,
    over: (base) => (now ? (d) => <>{base?.(d)}{d.page === now.page && <SpokenOnPage drawn={d} page={page} at={now} onPlaced={mark} />}</> : base),
    inFlow: now && <SpokenInFlow stage={stage} page={page} at={now} onPlaced={mark} />,
  };
}

/** More › Read aloud. Where it cannot work the row says why, and a press says what can be done about it. */
export function AloudRow({ s, selection, onStart, onProblem }: { s: DocState; selection: boolean; onStart(): void; onProblem(text: string): void }) {
  const [engine] = useState(() => engineOf(window));
  const [voices, setVoices] = useState(() => speechHere(engine));
  useEffect(() => {
    const synth = engine?.synth, look = () => setVoices(speechHere(engine));
    synth?.addEventListener?.("voiceschanged", look);
    return () => synth?.removeEventListener?.("voiceschanged", look);
  }, [engine]);
  const words = !(s.textless && !s.preview);
  const [why, more] = voices === "no" ? ["No voice on this computer", NO_VOICE] : words ? ["", ""] : s.textFailed ? ["No text could be read", NO_TEXT] : ["No words in this PDF", NO_WORDS];
  if (why) return <button type="button" role="menuitem" class="aloud-none" aria-disabled="true" onClick={() => onProblem(more)}><Icon name="speaker" size={14} /><span>Read aloud<small>{why}</small></span></button>;
  return <button type="button" role="menuitem" onClick={onStart}><Icon name="speaker" size={14} />{selection ? "Read aloud from the selection" : "Read aloud"}</button>;
}

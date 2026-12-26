// Speaking into a box in Voice's own view, over the same session as any talk: it has the microphone, the chosen speech model and the
// words Voice was taught. What was said comes back here as words (core/ownCalls.ts `dictate`) and goes nowhere else.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { errorCard } from "../core/errors";
import type { DictateResult } from "../core/ownCalls";
import { readMade, type Made } from "../words/made";
import type { VoiceView } from "./useVoice";

export type Speech = Pick<VoiceView, "state" | "call"> & {
  /** Who gets the recording to write it down, or "" when it stays on this computer. Asked for each time a box to speak into appears. */
  sentTo?(): Promise<string>;
  /** The box went away while the session `n` still listened or wrote: its words go to `onWords` when they come (useLateWords). */
  late?(n: number, onWords: (words: string) => void): void;
};
const wordsIn = (r: unknown): string => { const { text } = (r ?? {}) as { text?: unknown }; return typeof text === "string" ? text : ""; };

/** Looks after what somebody was still saying when the box they said it into was closed. For as long as Voice's view is open. */
export function useLateWords({ state: s, call }: Pick<VoiceView, "state" | "call">): Speech {
  const wait = useRef<{ n: number; onWords: (words: string) => void } | null>(null);
  const look = () => {
    const w = wait.current;
    if (!w || s.n < w.n || (s.n === w.n && s.phase !== "off" && s.phase !== "error")) return;
    wait.current = null;
    if (s.n === w.n && s.phase === "error") { mini.ui.toast("Voice could not write down the last thing you said."); void call("end"); return; }
    void call("dictated", { n: w.n }).then((r) => { const words = wordsIn(r); if (words) w.onWords(words); });
  };
  useEffect(look, [s.n, s.phase]);
  return {
    state: s, call,
    late(n, onWords) {
      // Before it listens nothing was said yet, and one that is writing already is let finish.
      if (s.n !== n || s.phase === "starting") { void call("end"); return; }
      wait.current = { n, onWords };
      if (s.phase === "listening") void call("done");
    },
  };
}
export interface Dictation {
  phase: "off" | "listening" | "working";
  /** The words so far, where the speech model gives them while they are said. */
  interim: string;
  /** Why it did not work, and whether what was said can be tried again. */
  problem: string;
  again: (() => void) | null;
  /** What to do about it, step by step, where there is something to do. */
  steps: readonly string[];
  start(): void;
  /** Done speaking: write it down. */
  done(): void;
}

/** `made`: the exact words, and what was changed in them for each place. `onLeft`: asked when the box goes while words are still coming: where they go then, or null to let go of them. */
export function useDictation({ state: s, call, late }: Speech, onWords: (words: string, made: Made | null) => void, onLeft: () => ((words: string) => void) | null = () => null): Dictation {
  /** The session that listens for this box, 0 for none. */
  const [n, setN] = useState(0);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState("");
  const now = useRef({ n, call, late, onWords, onLeft, failed: false, gone: false, left: null as ((words: string) => void) | null });
  now.current = { ...now.current, n, call, late, onWords, onLeft };
  useEffect(() => () => {
    const w = now.current;
    w.gone = true; w.left = w.onLeft();
    if (!w.n) return;
    if (w.left && w.late && !w.failed) w.late(w.n, w.left); else void w.call("end");
  }, []);
  const over = n > 0 && (s.n > n || (s.n === n && s.phase === "off"));
  useEffect(() => {
    if (!over) return;
    setN(0); now.current.n = 0;
    void call("dictated", { n }).then((r) => { const words = wordsIn(r), w = now.current; if (words) (w.gone ? w.left : w.onWords)?.(words, readMade((r as { made?: unknown }).made)); });
  }, [over]);
  // The session that listens is gone (Voice started again): nothing more comes from it.
  const known = useRef(false);
  useEffect(() => {
    if (n > 0 && s.n >= n) known.current = true;
    else if (n > 0 && known.current) { known.current = false; setN(0); setProblem("Voice stopped before it wrote this down. Try again, or type it."); }
    if (!n) known.current = false;
  }, [n, s.n]);
  const mine = n > 0 && s.n === n, failed = mine && s.phase === "error" ? s.error : null;
  now.current.failed = !!failed;
  return {
    phase: asking || (n > 0 && !mine) || (mine && s.phase === "starting") ? "working" : mine && s.phase === "listening" ? "listening" : mine && s.phase === "thinking" ? "working" : "off",
    interim: mine && s.phase === "listening" ? s.interim : "",
    problem: failed ? (failed.kind === "setup" ? "Voice needs a speech model to write down what you say. Choose one in Voice settings, or type it." : [errorCard(failed).title, errorCard(failed).text].join(". ").replace(/([.!?])\. /, "$1 ")) : problem,
    steps: failed?.steps ?? [],
    again: failed && failed.kind !== "setup" ? () => void call("retry") : null,
    start() {
      if (asking) return;
      setProblem(""); setAsking(true);
      void call("dictate").then((raw) => {
        const r = raw as DictateResult | null | undefined;
        setAsking(false);
        if (!r) setProblem("Voice did not answer. Try again, or type it.");
        else if ("reason" in r) setProblem("Voice is in the middle of something. Speak when it has finished, or type it.");
        else if (now.current.gone) void call("end");
        else setN(r.n);
      });
    },
    done: () => void call("done"),
  };
}

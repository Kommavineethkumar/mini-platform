// Speaking into a box in Voice's own view, over the same session as any talk: it has the microphone, the chosen speech model and the
// words Voice was taught. What was said comes back here as words (core/ownCalls.ts `dictate`) and goes nowhere else.
import { useEffect, useRef, useState } from "preact/hooks";
import { errorCard } from "../core/errors";
import type { DictateResult } from "../core/ownCalls";
import type { VoiceView } from "./useVoice";

export type Speech = Pick<VoiceView, "state" | "call">;
export interface Dictation {
  phase: "off" | "listening" | "working";
  /** The words so far, where the speech model gives them while they are said. */
  interim: string;
  /** Why it did not work, and whether what was said can be tried again. */
  problem: string;
  again: (() => void) | null;
  start(): void;
  /** Done speaking: write it down. */
  done(): void;
}

export function useDictation({ state: s, call }: Speech, onWords: (words: string) => void): Dictation {
  /** The session that listens for this box, 0 for none. */
  const [n, setN] = useState(0);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState("");
  const now = useRef({ n, call, onWords, gone: false });
  now.current = { ...now.current, n, call, onWords };
  useEffect(() => () => { now.current.gone = true; if (now.current.n) void now.current.call("end"); }, []);
  const over = n > 0 && (s.n > n || (s.n === n && s.phase === "off"));
  useEffect(() => {
    if (!over) return;
    setN(0); now.current.n = 0;
    void call("dictated", { n }).then((r) => { const words = (r as { text?: unknown } | undefined)?.text; if (typeof words === "string" && words && !now.current.gone) now.current.onWords(words); });
  }, [over]);
  // The session that listens is gone (Voice started again): nothing more comes from it.
  const known = useRef(false);
  useEffect(() => {
    if (n > 0 && s.n >= n) known.current = true;
    else if (n > 0 && known.current) { known.current = false; setN(0); setProblem("Voice stopped before it wrote this down. Try again, or type it."); }
    if (!n) known.current = false;
  }, [n, s.n]);
  const mine = n > 0 && s.n === n, failed = mine && s.phase === "error" ? s.error : null;
  return {
    phase: asking || (n > 0 && !mine) || (mine && s.phase === "starting") ? "working" : mine && s.phase === "listening" ? "listening" : mine && s.phase === "thinking" ? "working" : "off",
    interim: mine && s.phase === "listening" ? s.interim : "",
    problem: failed ? (failed.kind === "setup" ? "Voice needs a speech model to write down what you say. Choose one in Voice settings, or type it." : [errorCard(failed).title, errorCard(failed).text].join(". ").replace(/([.!?])\. /, "$1 ")) : problem,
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

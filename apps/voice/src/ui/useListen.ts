// Hearing what the team left, one after another, read by the voice that reads texts aloud (core/reading.ts). It goes on while the
// person looks elsewhere in Voice, and the session is told who has the voice, so a talk with Mini, Stop in the island or a text being
// read ends it (session/provider.ts `onReading`). The session gets an id, never the words.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { ToHear } from "../core/listenNew";
import { isReading, Reading } from "../core/reading";
import type { Host } from "../platform/host";
import type { Reader } from "./useReader";
import type { Speech } from "./useDictation";

interface Now {
  /** The message or handoff being read, or "". */
  at: string;
  /** The line of it that is read (`ToHear.parts`), and the sentence, as it is said. */
  part: string; line: string;
  paused: boolean;
  /** It goes through what is new, and how many come after this one. */
  all: boolean; left: number;
  /** The question of a handoff that was read last, for as long as that handoff is the last thing heard. */
  asked: { handoff: string; part: string } | null;
  /** What was new has been gone through. */
  over: boolean;
}
export interface Listen extends Now {
  /** Whether anything here can speak, as far as is known. */
  can: boolean;
  /** Somebody talks with Mini right now. */
  busy: boolean;
  /** Who reads, when that is a service the words are sent to. */
  sentTo: string;
  problem: string;
  play(keys: readonly string[], all?: boolean): void;
  /** Falls silent and keeps its place. */
  pause(): void;
  goOn(): void;
  /** Pauses for an answer to the question that was read, which is on the screen from here on. */
  answer(): void;
  next(): void;
  stop(): void;
}
const QUIET: Now = { at: "", part: "", line: "", paused: false, all: false, left: 0, asked: null, over: false };
/** `id`: what the session knows this stretch of reading by, a new one after each pause. */
interface Run { id: string; known: boolean; keys: string[]; all: boolean; reading: Reading | null }
const newId = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** `has`: whether it is there; `hear`: the words of it, asked for when its turn comes. `onHeard`: one was heard to its end. */
export function useListen(v: Speech, host: Host, reader: Pick<Reader, "voice" | "rate" | "hasVoice" | "sentTo">, has: (key: string) => boolean, hear: (key: string) => ToHear | undefined, onHeard: (key: string) => void): Listen {
  const [s, setS] = useState<Now>(QUIET), [problem, setProblem] = useState("");
  const run = useRef<Run | null>(null), now = useRef({ hear, onHeard, reader, call: v.call });
  now.current = { hear, onHeard, reader, call: v.call };
  const busy = v.state.phase !== "off" && v.state.phase !== "error";
  const change = (p: Partial<Now>) => setS((was) => ({ ...was, ...p }));

  /** The voice is free again. */
  const giveBack = (r: Run) => { void now.current.call("reading", { id: r.id, on: false }); r.id = newId(); r.known = false; };
  const stop = () => {
    const r = run.current;
    run.current = null;
    if (r) { r.reading?.dispose(); giveBack(r); }
    setS(QUIET);
  };
  /** `skip`: the person pressed Next, so what they left is not asked about. */
  const next = (r: Run, skip = false) => {
    r.reading?.dispose();
    // One that was taken back meanwhile is not read.
    let m: ToHear | undefined;
    while (!m && r.keys.length) m = now.current.hear(r.keys.shift() ?? "");
    if (!m) { run.current = null; giveBack(r); setS((was) => ({ ...QUIET, asked: skip ? null : was.asked, over: r.all })); return; }
    const it = m, { reader: from } = now.current;
    const reading = new Reading(it.sentences, { tts: host.platform.tts, now: host.platform.now, after: host.platform.after, voice: from.voice }, { rate: from.rate, lead: it.lead });
    r.reading = reading;
    setS({ ...QUIET, at: it.key, all: r.all, left: r.keys.length });
    let told = "";
    reading.subscribe(() => {
      const { phase, at, why } = reading.state;
      if (run.current !== r || r.reading !== reading) return;
      if (isReading(reading.state)) {
        const turn = `${r.id} ${at}`, mine = r.id, part = it.parts[at] ?? "";
        if (told === turn) return;
        told = turn;
        change({ part, line: it.sentences[at]?.text ?? "", paused: false, ...(part.startsWith("question~") ? { asked: { handoff: it.key, part } } : {}) });
        void now.current.call("reading", { id: mine, on: true }).then((x) => { if ((x as { ok?: boolean } | undefined)?.ok === false && run.current === r && r.id === mine) stop(); });
      } else if (phase === "done") { if (!it.cut) now.current.onHeard(it.key); next(r); }
      else if (phase === "failed") { stop(); setProblem(why === "voice" ? `${from.sentTo || "The voice"} could not read this. Try again, or choose another voice in Voice settings.` : "There was no sound. This device may have no voice installed."); }
      // By the person, or something else in Voice took the voice (a sample in Settings).
      else if (phase === "paused") { giveBack(r); change({ paused: true }); }
    });
    reading.play();
  };

  // Somebody began to talk, or the session gave the voice to something else. What is paused holds no voice, and waits.
  const { reading: speaks } = v.state;
  useEffect(() => {
    const r = run.current;
    if (!r) return;
    if (speaks === r.id) r.known = true;
    if ((busy && r.reading?.reading) || (r.known && speaks !== r.id)) stop();
  }, [speaks, busy]);
  // The one being read was taken back: on with the next. Nothing starts by itself while it is paused.
  const gone = s.at !== "" && !has(s.at);
  useEffect(() => { if (gone && run.current) { if (s.paused) stop(); else next(run.current); } }, [gone]);
  useEffect(() => {
    const off = mini.on("lifecycle", ({ state }) => { if (state === "discarding") stop(); });
    window.addEventListener("pagehide", stop);
    return () => { off(); window.removeEventListener("pagehide", stop); stop(); };
  }, []);

  return {
    ...s, busy, problem, stop, can: reader.hasVoice !== false, sentTo: reader.sentTo,
    play(keys, all = false) {
      stop(); setProblem("");
      if (busy || !keys.length) return;
      const r: Run = { id: newId(), known: false, keys: [...keys], all, reading: null };
      run.current = r;
      next(r);
    },
    pause: () => run.current?.reading?.pause(),
    answer() { run.current?.reading?.pause(); change({ asked: null }); },
    goOn: () => { if (!busy) run.current?.reading?.play(); },
    next: () => { if (run.current && !busy) next(run.current, true); },
  };
}

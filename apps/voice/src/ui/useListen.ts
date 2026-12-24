// Hearing messages from the team, one after another, read by the voice that reads texts aloud (core/reading.ts). It goes on while the
// person looks elsewhere in Voice, and the session is told who has the voice, so a talk with Mini, Stop in the island or a text being
// read ends it (session/provider.ts `onReading`).
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { readable } from "../core/readAloud";
import { isReading, Reading } from "../core/reading";
import { leadOf, type TeamMessage } from "../core/teamSay";
import type { Host } from "../platform/host";
import type { Reader } from "./useReader";
import type { Speech } from "./useDictation";

export interface Listen {
  /** The message being read, or "". */
  at: string;
  /** More than the one that is read were asked for. */
  all: boolean;
  /** Whether anything here can speak, as far as is known. */
  can: boolean;
  /** Somebody talks with Mini right now. */
  busy: boolean;
  /** Who reads, when that is a service the words are sent to. */
  sentTo: string;
  problem: string;
  play(keys: readonly string[]): void;
  stop(): void;
}
interface Run { id: string; keys: string[]; known: boolean; reading: Reading | null }

export function useListen(v: Speech, host: Host, reader: Pick<Reader, "voice" | "rate" | "hasVoice" | "sentTo">, list: readonly TeamMessage[], onHeard: (key: string) => void): Listen {
  const [at, setAt] = useState(""), [all, setAll] = useState(false), [problem, setProblem] = useState("");
  const run = useRef<Run | null>(null), now = useRef({ list, onHeard, reader, call: v.call });
  now.current = { list, onHeard, reader, call: v.call };
  const busy = v.state.phase !== "off" && v.state.phase !== "error";

  const stop = () => {
    const r = run.current;
    if (!r) return;
    run.current = null;
    r.reading?.dispose();
    void now.current.call("reading", { id: r.id, on: false });
    setAt(""); setAll(false);
  };
  const next = (r: Run) => {
    // One that was taken back meanwhile is not read.
    let m: TeamMessage | undefined;
    while (!m && r.keys.length) { const key = r.keys.shift(); m = now.current.list.find((x) => x.key === key); }
    if (!m) { stop(); return; }
    const { key } = m, { reader: from } = now.current;
    const reading = new Reading(readable("", m.text).sentences, { tts: host.platform.tts, now: host.platform.now, after: host.platform.after, voice: from.voice }, { rate: from.rate, lead: leadOf(m) });
    r.reading = reading;
    setAt(key);
    let told = -1;
    reading.subscribe(() => {
      const s = reading.state;
      if (run.current !== r || r.reading !== reading) return;
      if (isReading(s)) {
        if (told === s.at) return;
        told = s.at;
        void now.current.call("reading", { id: r.id, on: true }).then((x) => { if ((x as { ok?: boolean } | undefined)?.ok === false && run.current === r) stop(); });
      } else if (s.phase === "done") { now.current.onHeard(key); next(r); }
      else if (s.phase === "failed") { setProblem(s.why === "voice" ? `${from.sentTo || "The voice"} could not read this. Try again, or choose another voice in Voice settings.` : "There was no sound. This device may have no voice installed."); stop(); }
      else if (s.phase === "paused") stop();
    });
    reading.play();
  };

  // Somebody began to talk, or the session gave the voice to something else.
  const { reading: has } = v.state;
  useEffect(() => {
    const r = run.current;
    if (!r) return;
    if (has === r.id) r.known = true;
    if (busy || (r.known && has !== r.id)) stop();
  }, [has, busy]);
  // The one being read was taken back, or this is another workspace.
  const gone = at !== "" && !list.some((m) => m.key === at);
  useEffect(() => { if (gone) stop(); }, [gone]);
  useEffect(() => {
    const off = mini.on("lifecycle", ({ state }) => { if (state === "discarding") stop(); });
    window.addEventListener("pagehide", stop);
    return () => { off(); window.removeEventListener("pagehide", stop); stop(); };
  }, []);

  return {
    at, all, busy, problem, stop, can: reader.hasVoice !== false, sentTo: reader.sentTo,
    play(keys) {
      stop(); setProblem("");
      if (busy || !keys.length) return;
      const r: Run = { id: `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, keys: [...keys], known: false, reading: null };
      run.current = r;
      setAll(keys.length > 1);
      next(r);
    },
  };
}

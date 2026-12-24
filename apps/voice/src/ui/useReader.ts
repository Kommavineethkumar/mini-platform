// What Voice's own view knows about reading aloud, held by Main so a text goes on being read while the person looks at Talk or the
// settings. The voice is the one spoken replies use (platform/host.ts), and the session view is told when it is taken, so a talk with
// Mini, `voice.stop.v1` or another view of Voice stops the reading (session/provider.ts, `reading`).
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { chooseSpeaker, nameOf, ON_DEVICE, type Speaker } from "../core/providers";
import { nameFor, readable, type Readable, type ToRead } from "../core/readAloud";
import { isReading, Reading, type ReadingState } from "../core/reading";
import { Kept, readId, type KeptPlace } from "../core/readKept";
import type { VoiceSettings } from "../core/types";
import type { Host } from "../platform/host";
import type { VoiceView } from "./useVoice";

/** The steps of the speed control. The settings' own speaking rate is where a text starts. */
export const READ_RATES = [0.8, 1, 1.2, 1.5, 2] as const;
/** While it reads, the place is written this often at most. Pause, stop and leaving write it too. */
const KEEP_EVERY_MS = 10_000;

export interface OpenText {
  id: string;
  what: ToRead;
  name: string;
  doc: Readable;
  reading: Reading;
}
export interface Reader {
  /** The text on screen, or null: the start screen. */
  text: OpenText | null;
  state: ReadingState | null;
  rate: number;
  /** Texts to go on with, newest first, without the one on screen. */
  kept: readonly KeptPlace[];
  /** Somebody talks with Mini right now, so nothing is read. */
  busy: boolean;
  /** What is typed or pasted on the start screen, kept while the person looks elsewhere in Voice. */
  draft: string;
  setDraft(t: string): void;
  /** Who reads, when that is a service the words are sent to. */
  sentTo: string;
  open(what: ToRead, o?: { play?: boolean; at?: number }): void;
  openKept(p: KeptPlace): Promise<boolean>;
  forget(p: KeptPlace): void;
  close(): void;
  setRate(r: number): void;
}

/** The nearest step at or under what Settings says, so "1.2" stays 1.2 and an odd value is not a missing option. */
export const rateFrom = (rate: number): number => READ_RATES.reduce<number>((best, r) => (Math.abs(r - rate) < Math.abs(best - rate) ? r : best), 1);
const newId = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export function useReader(v: Pick<VoiceView, "state" | "call">, host: Host, cfg: VoiceSettings): Reader {
  const [text, setText] = useState<OpenText | null>(null);
  const [state, setState] = useState<ReadingState | null>(null);
  const [draft, setDraft] = useState("");
  const [rate, setRateState] = useState(() => rateFrom(cfg.rate));
  const [places, setPlaces] = useState<KeptPlace[]>([]);
  const [speakers, setSpeakers] = useState<Speaker[]>([]);
  const kept = useMemo(() => new Kept(mini.kv, () => Date.now()), []);
  const now = useRef({ cfg, speakers, text, rate, call: v.call });
  now.current = { cfg, speakers, text, rate, call: v.call };
  /** The id the session knows the current stretch of reading by, and whether it has said it back. */
  const turn = useRef({ id: "", heard: false });
  const busy = v.state.phase !== "off" && v.state.phase !== "error";
  const busyNow = useRef(busy);
  busyNow.current = busy;

  const speaker = chooseSpeaker(cfg, speakers, host.browserVoice);
  const chosen = speaker.engine === "server" ? speakers.find((s) => s.id === speaker.provider) : undefined;
  const sentTo = chosen && chosen.kind !== ON_DEVICE ? nameOf(chosen) : "";

  const loadPlaces = () => void kept.list().then(setPlaces);
  useEffect(() => { loadPlaces(); void host.speech().then((c) => setSpeakers(c.speakers), () => { /* the device's own voice is left */ }); }, []);

  const savePlace = (t: OpenText) => kept.keep(t.what, t.name, t.reading.state.at, t.doc.sentences.length);
  /** Take a text off the screen. Pausing first keeps its place and gives the voice back (`follow`). */
  const drop = (t: OpenText | null) => { t?.reading.pause(); t?.reading.dispose(); };

  const open: Reader["open"] = (what, o = {}) => {
    const doc = readable(what.title, what.text), name = nameFor(what, doc);
    if (!doc.sentences.length && !doc.blocks.length) return;
    const id = readId(what), was = now.current.text;
    // The same text again while it is open here: what is on screen goes on.
    if (was?.id === id) { if (o.play && !was.reading.reading && !busyNow.current) was.reading.play(); return; }
    drop(was);
    const place = places.find((p) => p.id === id);
    const reading = new Reading(doc.sentences, {
      tts: host.platform.tts, now: host.platform.now, after: host.platform.after,
      voice: () => {
        const { cfg: c, speakers: list } = now.current, s = chooseSpeaker(c, list, host.browserVoice);
        return { voice: c.voice, ...(c.language ? { lang: c.language } : {}), ...(s.provider ? { provider: s.provider } : {}) };
      },
    }, { at: o.at ?? place?.at ?? 0, rate: now.current.rate });
    const next: OpenText = { id, what, name, doc, reading };
    now.current.text = next;
    follow(next);
    setText(next); setState(reading.state);
    if (o.play && !busyNow.current) reading.play();
  };

  /** What the rest of Voice has to know as the reading moves: who has the voice, and the place to go on from. */
  const follow = (t: OpenText) => {
    let was = false, kepAt = 0, told = -1;
    t.reading.subscribe(() => {
      const s = t.reading.state, on = isReading(s);
      setState(s);
      const { call } = now.current;
      if (on) {
        if (!was) { turn.current = { id: newId(), heard: false }; kepAt = 0; told = -1; }
        const mine = turn.current.id;
        if (told !== s.at) void call("reading", { id: mine, on: true, at: s.at, of: t.doc.sentences.length }).then((r) => {
          if ((r as { ok?: boolean } | undefined)?.ok === false && turn.current.id === mine) t.reading.pause("talking");
        });
        told = s.at;
      } else if (was && turn.current.id) {
        void call("reading", { id: turn.current.id, on: false });
        turn.current = { id: "", heard: false };
      }
      was = on;
      if (s.phase === "done") void kept.drop(t.id).then(loadPlaces);
      else if (s.phase === "paused" || (on && Date.now() - kepAt >= KEEP_EVERY_MS)) { kepAt = Date.now(); void savePlace(t).then(on ? undefined : loadPlaces); }
    });
  };

  // The session took the voice back, or a talk began.
  const seen = v.state.reading;
  useEffect(() => {
    if (busy) { now.current.text?.reading.pause("talking"); return; }
    const mine = turn.current;
    if (!mine.id) return;
    if (seen === mine.id) mine.heard = true;
    else if (mine.heard) now.current.text?.reading.pause("stopped");
  }, [seen, busy]);

  // Leaving: nothing goes on talking, and the place is kept while there still is a page to keep it from.
  useEffect(() => {
    const leave = () => { const t = now.current.text; if (t?.reading.reading) t.reading.pause("stopped"); };
    const off = mini.on("lifecycle", ({ state: s }) => { if (s === "discarding") leave(); });
    window.addEventListener("pagehide", leave);
    return () => { off(); window.removeEventListener("pagehide", leave); drop(now.current.text); };
  }, []);

  return {
    text, state, rate, busy, sentTo, draft, setDraft, open,
    kept: text ? places.filter((p) => p.id !== text.id) : places,
    async openKept(p) {
      const what = await kept.open(p);
      if (!what) { await kept.drop(p.id); loadPlaces(); return false; }
      open(what, { at: p.at, play: true });
      return true;
    },
    forget(p) { setPlaces((l) => l.filter((x) => x.id !== p.id)); void kept.drop(p.id); },
    close() {
      drop(now.current.text);
      now.current.text = null;
      setText(null); setState(null); loadPlaces();
    },
    setRate(r) { setRateState(r); now.current.text?.reading.setRate(r); },
  };
}

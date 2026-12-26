// What Voice's own view knows about reading aloud, held by Main so a text goes on being read while the person looks at Talk or the
// settings. The voice is the one spoken replies use (platform/host.ts), and the session view is told when it is taken, so a talk with
// Mini, `voice.stop.v1` or another view of Voice stops the reading (session/provider.ts, `reading`).
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { chooseSpeaker, nameOf, ON_DEVICE, type Speaker } from "../core/providers";
import { minutesLeft, nameFor, readable, type Readable, type ToRead } from "../core/readAloud";
import { isReading, Reading, type ReadingDeps, type ReadingState } from "../core/reading";
import { Kept, movedTo, NEXT_MAX, readId, type KeptPlace, type NextUp } from "../core/readKept";
import type { VoiceSettings } from "../core/types";
import type { Host } from "../platform/host";
import type { VoiceView } from "./useVoice";

/** The steps of the speed control. The settings' own speaking rate is where a text starts. */
export const READ_RATES = [0.8, 1, 1.2, 1.5, 2] as const;
/** While it reads, the place is written this often at most. Pause, stop and leaving write it too. */
const KEEP_EVERY_MS = 10_000;
/** The speed picked under a text, for the next ones too. Outside `voice.read.`, whose keys go after three days. */
export const READ_RATE_KEY = "voice.readRate";
/** The breath between a text that ended and the one up next. */
export const NEXT_AFTER_MS = 1200;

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
  /** What is read after this one, in order. */
  next: readonly NextUp[];
  /** The one before ended and this one is about to start by itself. */
  coming: boolean;
  /** What became of the text that arrived last while another one is open. `id`: it is in the list, and can be read now instead. */
  note: { said: string; id: string } | null;
  /** Put a text at the end of what is up next. */
  add(what: ToRead): Promise<void>;
  /** Read one of them now. The open text keeps its place. */
  readNow(id: string): Promise<void>;
  moveNext(id: string, to: number): void;
  /** Whether a drop is still to come: the order is shown, and kept once it is settled. */
  showOrder(id: string, to: number): void;
  removeNext(id: string): void;
  /** The text just taken off one of the two lists, while it can still be put back. */
  gone: { title: string; list: "kept" | "next" } | null;
  putBack(): Promise<void>;
  /** Play or Pause, also while the next one is about to start. */
  toggle(): void;
  /** Somebody talks with Mini right now, so nothing is read. */
  busy: boolean;
  /** What is typed or pasted on the start screen, kept while the person looks elsewhere in Voice. */
  draft: string;
  setDraft(t: string): void;
  /** Whether anything here can speak: this device, or a provider. Null until Voice has looked. */
  hasVoice: boolean | null;
  /** Look again: a voice may have been added in Settings meanwhile. */
  lookForVoice(): void;
  /** The voice to read with, as Settings has it now. */
  voice(): ReturnType<ReadingDeps["voice"]>;
  /** Who reads, when that is a service the words are sent to. */
  sentTo: string;
  open(what: ToRead, o?: { play?: boolean; at?: number }): void;
  /**
   * A text another app sent. One that is being read, or waits for its Play, is not taken away for it: the new one is up next. `restored`: it is what this pane was opened with, which Mini hands over again each time it starts; one
   * that was finished or closed here is left alone then. `play`: the person pressed "Read … aloud" in the app that sent it, so it starts by
   * itself, or waits its turn while another one is read. Says whether it opened.
   */
  arrive(what: ToRead, restored: boolean, play?: boolean): Promise<boolean>;
  openKept(p: KeptPlace): Promise<boolean>;
  /**
   * The way back from something kept while listening: the text at that sentence, waiting for Play, or "lost" when it is no longer kept here.
   * `first`: it is what this pane was opened with, which Mini hands over again each time it starts. One followed here already goes on where
   * the person was, and is "before" when they closed it, read it to its end or were told that it is lost.
   */
  openAt(id: string, at: number, first?: boolean): Promise<"open" | "lost" | "before">;
  /** Keep the place in the open text now, so that a way back to it works. */
  keepPlace(): void;
  forget(p: KeptPlace): void;
  close(): void;
  setRate(r: number): void;
}

/** The nearest step at or under what Settings says, so "1.2" stays 1.2 and an odd value is not a missing option. */
export const rateFrom = (rate: number): number => READ_RATES.reduce<number>((best, r) => (Math.abs(r - rate) < Math.abs(best - rate) ? r : best), 1);
const pane = () => mini.view?.instance ?? "";
const newId = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export function useReader(v: Pick<VoiceView, "state" | "call">, host: Host, cfg: VoiceSettings): Reader {
  const [text, setText] = useState<OpenText | null>(null);
  const [state, setState] = useState<ReadingState | null>(null);
  const [draft, setDraft] = useState("");
  const [rate, setRateState] = useState(() => rateFrom(cfg.rate));
  const [places, setPlaces] = useState<KeptPlace[]>([]);
  const [speakers, setSpeakers] = useState<Speaker[]>([]);
  const [looked, setLooked] = useState(false);
  const [next, setNext] = useState<NextUp[]>([]);
  const [note, setNote] = useState<Reader["note"]>(null);
  const [coming, setComing] = useState(false);
  const [gone, setGone] = useState<{ title: string; list: "kept" | "next"; back: () => Promise<unknown> } | null>(null);
  const kept = useMemo(() => new Kept(mini.kv, () => Date.now()), []);
  const now = useRef({ cfg, speakers, text, rate, call: v.call, next });
  now.current = { ...now.current, cfg, speakers, text, rate, call: v.call };
  /** The id the session knows the current stretch of reading by, and whether it has said it back. */
  const turn = useRef({ id: "", heard: false });
  /** Stops the next text from starting by itself; null when none is about to. */
  const wait = useRef<(() => void) | null>(null);
  const busy = v.state.phase !== "off" && v.state.phase !== "error";
  const busyNow = useRef(busy);
  busyNow.current = busy;

  /** The text to start as soon as it is known what can speak here. */
  const [starts, setStarts] = useState("");

  const speaker = chooseSpeaker(cfg, speakers, host.browserVoice);
  const hasVoice = speaker.engine !== "none" ? !!host.platform.tts : looked ? false : null;
  const chosen = speaker.engine === "server" ? speakers.find((s) => s.id === speaker.provider) : undefined;
  const sentTo = chosen && chosen.kind !== ON_DEVICE ? nameOf(chosen) : "";

  const voice = () => {
    const { cfg: c, speakers: list } = now.current, s = chooseSpeaker(c, list, host.browserVoice);
    return { voice: c.voice, ...(c.language ? { lang: c.language } : {}), ...(s.provider ? { provider: s.provider } : {}) };
  };
  const lookForVoice = () => void host.speech().then((c) => setSpeakers(c.speakers), () => { /* the device's own voice is left */ }).then(() => setLooked(true));
  const loadPlaces = () => kept.list().then((l) => { setPlaces(l); return l; });
  const showNext = (l: NextUp[]) => { now.current.next = l; setNext(l); return l; };
  const loadNext = () => kept.next().then(showNext);
  useEffect(() => { void loadPlaces(); void loadNext(); lookForVoice(); }, []);
  // The speed picked last time, unless one was picked meanwhile.
  const picked = useRef(false);
  const speedTo = (r: number) => { now.current.rate = r; setRateState(r); now.current.text?.reading.setRate(r); };
  useEffect(() => { void mini.kv.get<number>(READ_RATE_KEY).then((r) => { if (!picked.current && READ_RATES.some((x) => x === r)) speedTo(Number(r)); }, () => { /* the speed in Settings stands */ }); }, []);

  const savePlace = (t: OpenText) => kept.keep(t.what, t.name, t.reading.state.at, t.doc.sentences.length);
  /** Take a text off the screen. Pausing first keeps its place and gives the voice back (`follow`). */
  const drop = (t: OpenText | null) => { t?.reading.pause(); t?.reading.dispose(); };

  /** The stretch of reading the session knows of is over: it gives the voice back. */
  const endTurn = () => {
    const { id } = turn.current;
    turn.current = { id: "", heard: false };
    if (id) void now.current.call("reading", { id, on: false });
  };
  /** The next one does not start by itself any more. */
  const stay = () => {
    if (!wait.current) return;
    wait.current(); wait.current = null;
    setComing(false);
    endTurn();
  };

  const open = (what: ToRead, o: { play?: boolean; at?: number; /** It follows another by itself. */ follows?: boolean } = {}) => {
    const doc = readable(what.title, what.text), name = nameFor(what, doc);
    if (!doc.sentences.length && !doc.blocks.length) return;
    const id = readId(what), was = now.current.text;
    // The same text again while it is open here: what is on screen goes on.
    if (was?.id === id) { if (o.play && !was.reading.reading && !busyNow.current) was.reading.play(); return; }
    if (!o.follows) stay();
    drop(was);
    setNote(null); setGone(null);
    const place = places.find((p) => p.id === id), at = o.at ?? place?.at ?? 0;
    const reading = new Reading(doc.sentences, {
      tts: host.platform.tts, now: host.platform.now, after: host.platform.after,
      voice,
    }, { at, rate: now.current.rate, ...(o.follows ? { lead: what.title && at === 0 ? "Next: " : `Next: ${name}. ` } : {}) });
    const opened: OpenText = { id, what, name, doc, reading };
    now.current.text = opened;
    follow(opened);
    setText(opened); setState(reading.state);
    if (o.play && !busyNow.current) reading.play();
  };

  /** Take one that waits off the list and open it. Its place is kept from here on, as that of any text that is read. */
  const readNow = async (id: string, follows = false): Promise<boolean> => {
    const row = now.current.next.find((x) => x.id === id);
    if (!row) return false;
    const was = now.current.text;
    const what = await kept.take(row), at = (await loadPlaces()).find((p) => p.id === id)?.at;
    // Somebody opened another text while this one was fetched: it goes back to where it waited.
    if (follows && what && now.current.text !== was) { await kept.add(what, row.title, row.min); await kept.move(id, 0); void loadNext(); return true; }
    void loadNext();
    if (!what) return false;
    open(what, { follows, play: !follows, ...(at === undefined ? {} : { at }) });
    const t = now.current.text;
    if (t?.id === id) await savePlace(t).then(loadPlaces);
    return true;
  };
  /** The text ended: after a breath the next one is read, and says what it is. */
  const goOn = async () => {
    let off = false;
    wait.current = () => { off = true; };
    setComing(true);
    for (const row of [...now.current.next]) if (await readNow(row.id, true)) break;
    const t = now.current.text;
    if (off) return;
    if (t?.reading.state.phase !== "ready") { stay(); return; }
    const cancel = host.platform.after(NEXT_AFTER_MS, () => { wait.current = null; setComing(false); if (now.current.text === t) t.reading.play(); });
    wait.current = () => { off = true; cancel(); };
  };

  /** What the rest of Voice has to know as the reading moves: who has the voice, and the place to go on from. */
  const follow = (t: OpenText) => {
    let was = false, kepAt = 0, told = -1;
    t.reading.subscribe(() => {
      const s = t.reading.state, on = isReading(s);
      setState(s);
      const { call } = now.current;
      if (on) {
        // The one after another by itself goes on in the same stretch.
        if (!was) { if (!turn.current.id) turn.current = { id: newId(), heard: false }; kepAt = 0; told = -1; }
        if (wait.current) { wait.current(); wait.current = null; setComing(false); }
        const mine = turn.current.id;
        if (told !== s.at) void call("reading", { id: mine, on: true, at: s.at, of: t.doc.sentences.length }).then((r) => {
          if ((r as { ok?: boolean } | undefined)?.ok === false && turn.current.id === mine) t.reading.pause("talking");
        });
        told = s.at;
      } else if (was && !(s.phase === "done" && now.current.next.length)) endTurn();
      const ended = was && s.phase === "done";
      was = on;
      if (s.phase === "done") { void kept.over(pane(), t.id); void kept.drop(t.id).then(loadPlaces); if (ended && now.current.next.length) void goOn(); }
      else if (s.phase === "paused" || (on && Date.now() - kepAt >= KEEP_EVERY_MS)) { kepAt = Date.now(); void savePlace(t).then(on ? undefined : loadPlaces); }
    });
  };

  // The session took the voice back, or a talk began.
  const seen = v.state.reading;
  useEffect(() => {
    if (busy) { stay(); now.current.text?.reading.pause("talking"); return; }
    const mine = turn.current;
    if (!mine.id) return;
    if (seen === mine.id) mine.heard = true;
    else if (mine.heard) { stay(); now.current.text?.reading.pause("stopped"); }
  }, [seen, busy]);

  // Pressed in another app before this view knew its voices: it starts now, unless there is no voice (which the page says) or the person moved on.
  useEffect(() => {
    if (!starts || !looked) return;
    setStarts("");
    if (text?.id === starts && hasVoice && !busy && text.reading.state.phase === "ready") text.reading.play();
  }, [starts, looked, text]);

  // Leaving: nothing goes on talking, and the place is kept while there still is a page to keep it from.
  useEffect(() => {
    const leave = () => { const t = now.current.text; stay(); if (t?.reading.reading) t.reading.pause("stopped"); };
    const off = mini.on("lifecycle", ({ state: s }) => { if (s === "discarding") leave(); });
    window.addEventListener("pagehide", leave);
    return () => { off(); window.removeEventListener("pagehide", leave); stay(); drop(now.current.text); };
  }, []);

  const add: Reader["add"] = async (what) => {
    const doc = readable(what.title, what.text), name = nameFor(what, doc), id = readId(what);
    if (!doc.sentences.length) return;
    setGone(null);
    if (now.current.text?.id === id) { setNote({ said: `“${name}” is the one that is open.`, id: "" }); return; }
    const r = await kept.add(what, name, minutesLeft(doc.sentences, 0, 1));
    await loadNext();
    setNote(r === "added" ? { said: `Added “${name}”.`, id } : r === "there" ? { said: `“${name}” is already up next.`, id }
      : { said: r === "full" ? `${NEXT_MAX} texts are waiting already. Remove one, then send “${name}” again.` : `“${name}” could not be kept on this device. Close this text, then send it again.`, id: "" });
  };
  const showOrder = (id: string, to: number) => showNext(movedTo(now.current.next, id, to));

  return {
    next, coming, note, add,
    readNow: async (id) => { setNote(null); await readNow(id); },
    showOrder,
    moveNext(id, to) { showOrder(id, to); void kept.move(id, to); },
    removeNext(id) {
      const at = now.current.next.findIndex((x) => x.id === id), row = now.current.next[at];
      if (!row) return;
      setNote(null); showNext(now.current.next.filter((x) => x !== row));
      void kept.over(pane(), id);
      const text = kept.take(row);
      setGone({ title: row.title, list: "next", back: async () => { const what = await text; if (!what) return; void kept.notOver(pane(), id); await kept.add(what, row.title, row.min); await kept.move(id, at); await loadNext(); } });
    },
    gone,
    async putBack() { const was = gone; setGone(null); await was?.back(); },
    toggle() { if (wait.current) stay(); else now.current.text?.reading.toggle(); },
    text, state, rate, busy, voice, sentTo, hasVoice, lookForVoice, draft, setDraft, open,
    kept: text ? places.filter((p) => p.id !== text.id) : places,
    async arrive(what, restored, play = false) {
      const id = readId(what);
      if (restored && (await kept.isOver(pane(), id) || (await loadNext()).some((x) => x.id === id))) return false;
      if (!restored) void kept.notOver(pane(), id);
      const t = now.current.text, s = t?.reading.state;
      const waits = s?.phase === "ready" && !wait.current;
      if (t && s && t.id !== id && hasVoice !== false && (isReading(s) || wait.current || (waits && !play))) { await add(what); return true; }
      // Nobody has pressed Play on the one that is open: the one just pressed is read now, and that one is up next.
      if (t && play && waits && t.id !== id && hasVoice !== false) { await kept.add(t.what, t.name, minutesLeft(t.doc.sentences, 0, 1)); void loadNext(); }
      // Where it stopped last time is read now: this may be the first thing this view does.
      const place = (await loadPlaces()).find((p) => p.id === id);
      open(what, place ? { at: place.at } : {});
      if (play && now.current.text?.id === id && !busyNow.current) { if (now.current.text.reading.state.phase === "ready") setStarts(id); else now.current.text.reading.play(); }
      return true;
    },
    async openKept(p) {
      const what = await kept.open(p);
      if (!what) { await kept.drop(p.id); void loadPlaces(); return false; }
      open(what, { at: p.at, play: true });
      return true;
    },
    async openAt(id, at, first = false) {
      const t = now.current.text;
      if (t?.id === id) { if (!t.reading.reading) t.reading.goTo(at); return "open"; }
      const way = `${id}@${at}`, before = first && await kept.isOver(pane(), way);
      if (before && await kept.isOver(pane(), id)) return "before";
      if (!before) { void kept.notOver(pane(), id); void kept.over(pane(), way); }
      const p = (await loadPlaces()).find((x) => x.id === id), what = p && await kept.open(p);
      const row = what ? null : (await loadNext()).find((x) => x.id === id);
      const text = what || (row && await kept.take(row));
      if (row) void loadNext();
      if (!text) return before ? "before" : "lost";
      open(text, { at: before && p ? p.at : at });
      return "open";
    },
    keepPlace() { const t = now.current.text; if (t) void savePlace(t); },
    forget(p) {
      setPlaces((l) => l.filter((x) => x.id !== p.id));
      const text = kept.open(p);
      void kept.drop(p.id);
      setGone({ title: p.title, list: "kept", back: async () => { const what = await text; if (what) await kept.restore(p, what); await loadPlaces(); } });
    },
    close() {
      stay();
      setNote(null);
      if (now.current.text) void kept.over(pane(), now.current.text.id);
      drop(now.current.text);
      now.current.text = null;
      setText(null); setState(null); void loadPlaces();
    },
    setRate(r) { picked.current = true; speedTo(r); void mini.kv.set(READ_RATE_KEY, r).catch(() => { /* it holds until Voice closes */ }); },
  };
}

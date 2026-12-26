// The recordings on screen: read once through Files, shared by every card that shows one, one heard at a time. Playing goes on
// while the person writes or looks at another part of the note; another note ends it (useRecordings.tsx).
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { files } from "../pictures/host";
import { bytesOf } from "../pictures/shown";
import { RATE, barsOf, heardOf, type Heard } from "./model";

export interface Shown {
  phase: "idle" | "loading" | "ready" | "gone"; playing: boolean;
  /** Where it is, and how long it is (0 while that is not known), in milliseconds. */
  at: number; ms: number; bars: number[] | null; words: string; retry: boolean;
}
interface Entry { key: string; path: string; now: Shown; seen: Set<(s: Shown) => void>; url?: string; data?: string; type?: string; load?: Promise<boolean> }

const entries = new Map<string, Entry>();
/** Sound kept ready after its card left the screen. */
const IDLE = 4;
const SPEEDS = [1, 1.25, 1.5, 2, 0.75] as const;
let audio: HTMLAudioElement | null = null, current: Entry | null = null, frame = 0, speed = 1;
const speedSeen = new Set<(n: number) => void>();

const workspace = (): string => mini.context?.workspace ?? "";
const tell = (e: Entry, next: Partial<Shown>) => { e.now = { ...e.now, ...next }; for (const f of [...e.seen]) f(e.now); };

// ---- what is known of each: how long it is and its waveform, so that a card is whole before its sound is read
const KEY = "recordings/heard", MOST = 400;
let heard: { of: string; all: Promise<Record<string, Heard>> } | null = null;
const known = (): Promise<Record<string, Heard>> => {
  const of = workspace();
  if (heard?.of !== of) heard = { of, all: Promise.resolve().then(() => mini.kv?.get(KEY, of)).then(heardOf, () => ({})) };
  return heard.all;
};
export async function keepHeard(path: string, h: Heard): Promise<void> {
  const of = workspace();
  entryOf(path);
  const e = entries.get(`${of}\n${path}`);
  if (e) tell(e, { ms: h.ms, bars: h.bars });
  heard = null;
  const all = { ...(await known()) };
  delete all[path];
  all[path] = h;
  const next = Object.fromEntries(Object.entries(all).slice(-MOST));
  heard = { of, all: Promise.resolve(next) };
  await Promise.resolve(mini.kv?.set(KEY, next, of)).catch(() => { /* worked out again the next time */ });
}

function entryOf(path: string): Entry {
  const key = `${workspace()}\n${path}`;
  let e = entries.get(key);
  if (!e) {
    const made: Entry = { key, path, now: { phase: "idle", playing: false, at: 0, ms: 0, bars: null, words: "", retry: false }, seen: new Set() };
    e = made; entries.set(key, made);
    void known().then((all) => { const h = all[path]; if (h && !made.now.bars) tell(made, { ms: h.ms, bars: h.bars }); });
  }
  return e;
}
function tidy() {
  for (const e of [...entries.values()].filter((x) => !x.seen.size && x !== current && x.url).slice(0, -IDLE)) { if (e.url) URL.revokeObjectURL(e.url); entries.delete(e.key); }
}

function whyGone(e: unknown): { words: string; retry: boolean } {
  const { code, message = "", detail } = (e ?? {}) as { code?: string; message?: string; detail?: { reason?: string } };
  if (code === "not_found" && /installed app/i.test(message)) return { words: "Recordings are kept by the Files app, which is not installed or is switched off here.", retry: true };
  if (code === "not_found" || detail?.reason === "no_workspace_folder") return { words: "This recording is not on this device", retry: false };
  if (code === "denied_by_rule") return { words: "One of your rules blocks this. You can change it in Settings, under Trust.", retry: true };
  return { words: message.replace(/^(Error|worker_error):\s*/i, "").trim() || "It could not be read.", retry: true };
}
/** Read the sound once. False when it cannot be, which the card says. */
function load(e: Entry): Promise<boolean> {
  e.load ??= (async () => {
    tell(e, { phase: "loading", words: "" });
    try {
      const out = await files("files.recording.read.v1", { path: e.path }) as { data?: unknown; mediaType?: unknown } | null;
      if (typeof out?.data !== "string" || typeof out.mediaType !== "string" || !/^audio\/(webm|ogg|mp4)$/.test(out.mediaType)) throw new Error("Files answered something Notes cannot read.");
      seed(e, out.data, out.mediaType);
      return true;
    } catch (err) { e.load = undefined; tell(e, { phase: "gone", playing: false, ...whyGone(err) }); return false; }
  })();
  return e.load;
}
function seed(e: Entry, data: string, type: string) {
  if (e.url) URL.revokeObjectURL(e.url);
  e.url = URL.createObjectURL(new Blob([bytesOf(data)], { type })); e.data = data; e.type = type;
  tell(e, { phase: "ready" });
}
/** A recording made just now needs no reading. */
export function seedRecording(path: string, data: string, type: string): void { const e = entryOf(path); seed(e, data, type); e.load = Promise.resolve(true); }

/** The sound of it as numbers, one channel at `rate`. */
export async function samplesOf(path: string, rate = RATE): Promise<Float32Array> {
  const e = entryOf(path);
  if (!await load(e) || !e.data) throw new Error(e.now.words || "It could not be read.");
  const Ctx = window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  if (!Ctx) throw new Error("This window can't open the recording.");
  const sound = await new Ctx(1, 1, rate).decodeAudioData(bytesOf(e.data).buffer);
  const one = sound.getChannelData(0);
  if (sound.sampleRate === rate) return one;
  // A window that decodes at its own rate: thin it out.
  const by = sound.sampleRate / rate, out = new Float32Array(Math.floor(one.length / by));
  for (let i = 0; i < out.length; i++) out[i] = one[Math.floor(i * by)] ?? 0;
  return out;
}
let working: Promise<unknown> = Promise.resolve();
/** The waveform of one that was made elsewhere, one after the other. */
function look(e: Entry): void {
  working = working.then(async () => {
    if (e.now.bars || !e.seen.size || e.now.phase === "gone") return;
    try { const s = await samplesOf(e.path, 8000); await keepHeard(e.path, { ms: Math.round((s.length / 8000) * 1000), bars: barsOf(s) }); } catch { /* it plays without one */ }
  });
}

// ---- playing
const beat = () => {
  if (!audio || !current) return;
  tell(current, { at: Math.min(audio.currentTime * 1000, current.now.ms || Infinity) });
  frame = audio.paused ? 0 : requestAnimationFrame(beat);
};
function player(): HTMLAudioElement {
  if (audio) return audio;
  const a = new Audio();
  a.preload = "auto";
  a.addEventListener("play", () => { if (current) tell(current, { playing: true }); cancelAnimationFrame(frame); frame = requestAnimationFrame(beat); });
  a.addEventListener("pause", () => { if (current) tell(current, { playing: false }); });
  a.addEventListener("ended", () => { if (current) { tell(current, { playing: false, at: 0 }); a.currentTime = 0; } });
  // A recording made in a window says no length of its own until its end was looked for.
  a.addEventListener("loadedmetadata", () => { if (a.duration === Infinity) { const to = current?.now.at ?? 0; a.addEventListener("durationchange", () => { a.currentTime = to / 1000; }, { once: true }); a.currentTime = 1e7; } });
  a.addEventListener("durationchange", () => { if (current && Number.isFinite(a.duration) && a.duration > 0 && !current.now.ms) tell(current, { ms: a.duration * 1000 }); });
  a.addEventListener("error", () => { if (current && a.src) tell(current, { phase: "gone", playing: false, words: "This window can't play this recording.", retry: false }); });
  audio = a;
  return a;
}
async function take(e: Entry): Promise<HTMLAudioElement | null> {
  if (!await load(e) || !e.url) return null;
  const a = player();
  if (current !== e) {
    a.pause();
    if (current) tell(current, { playing: false });
    current = e; a.src = e.url;
    if (e.now.at) a.currentTime = e.now.at / 1000;
  }
  a.playbackRate = speed; a.preservesPitch = true;
  return a;
}
export async function toggle(path: string): Promise<void> {
  const e = entryOf(path);
  if (e.now.playing) { audio?.pause(); return; }
  const a = await take(e);
  try { await a?.play(); } catch { /* paused again before it began */ }
}
export async function seek(path: string, ms: number): Promise<void> {
  const e = entryOf(path), to = Math.min(Math.max(0, ms), Math.max(0, (e.now.ms || ms) - 50));
  tell(e, { at: to });
  if (current === e && audio) audio.currentTime = to / 1000;
}
export const nextSpeed = (): void => { speed = SPEEDS[(SPEEDS.indexOf(speed as 1) + 1) % SPEEDS.length] ?? 1; if (audio) audio.playbackRate = speed; for (const f of [...speedSeen]) f(speed); };
export function useSpeed(): number {
  const [n, set] = useState(speed);
  useEffect(() => { speedSeen.add(set); set(speed); return () => { speedSeen.delete(set); }; }, []);
  return n;
}
/** Nothing is heard after this: another note was opened, or a recording begins. */
export function hush(): void { audio?.pause(); }

export function useRecording(path: string, near: boolean): [Shown, () => void] {
  const [shown, show] = useState<Shown>(() => entryOf(path).now);
  useEffect(() => {
    const e = entryOf(path);
    e.seen.add(show); show(e.now);
    return () => { e.seen.delete(show); tidy(); };
  }, [path]);
  useEffect(() => { if (near) void known().then((all) => { const e = entryOf(path); if (!all[path]) look(e); }); }, [path, near]);
  return [shown, () => { const e = entryOf(path); e.load = undefined; void load(e); }];
}

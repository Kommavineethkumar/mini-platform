// Voice recordings in a note: what one is in the note's text, its waveform, and where its words go. Pure: no SDK, no DOM.
// A recording is one ordinary Markdown line, `![name](Recordings/Voice.webm)`, as a picture is, so the note stays text that any
// other program can read; the sound is kept by Files (`files.recording.keep.v1`).
import { pictureLink, type NotePicture } from "../pictures/model";

export type NoteRecording = NotePicture;
const EXTENSION = /\.(webm|ogg|m4a)$/i;
const ONE = /!\[([^\]\n]{0,1000})\]\(([^)\s]+)\)/g;

/** The workspace path a Markdown address names when it is a recording, or null. The same care as with a picture's (pictures/model.ts). */
export function recordingPath(url: unknown): string | null {
  if (typeof url !== "string" || url.length > 1000 || /^[a-z][a-z0-9+.-]*:/i.test(url)) return null;
  let path: string;
  try { path = decodeURIComponent(url); } catch { return null; }
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses
  if (!EXTENSION.test(path) || /[\\\u0000-\u001f\u007f]/.test(path) || /^[a-z][a-z0-9+.-]*:/i.test(path) || path !== path.trim()) return null;
  const parts = path.replace(/^\.\//, "").split("/");
  return parts.every((p) => p && !p.startsWith(".")) ? parts.join("/") : null;
}
export const recordingLink = (label: string, path: string): string => pictureLink(label, path);
export const fileNameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(EXTENSION, "");
export const nameOf = (r: NoteRecording): string => r.label || fileNameOf(r.path);

/** The recordings of a line that holds nothing else, or null. */
export function recordingRow(line: string): NoteRecording[] | null {
  if (!line.includes("![")) return null;
  const out: NoteRecording[] = [];
  let at = 0;
  for (const m of line.matchAll(ONE)) {
    const path = recordingPath(m[2]);
    if (!path || line.slice(at, m.index).trim()) return null;
    out.push({ label: (m[1] ?? "").trim(), path });
    at = (m.index ?? 0) + m[0].length;
  }
  return out.length && !line.slice(at).trim() ? out : null;
}

/** Calls `see` with every line that is not code. */
function eachLine(text: string, see: (line: string, n: number) => string | undefined): string {
  let fence = "";
  return text.split("\n").map((line, n) => {
    const mark = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
    if (mark?.[1] && (!fence || (mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2]?.trim()))) { fence = fence ? "" : mark[1]; return line; }
    return fence ? line : see(line, n) ?? line;
  }).join("\n");
}
/** Every recording a note names, in order, each file once. */
export function recordingsOf(text: string): NoteRecording[] {
  if (!text.includes("![")) return [];
  const out = new Map<string, NoteRecording>();
  eachLine(text, (line) => { for (const m of line.matchAll(ONE)) { const path = recordingPath(m[2]); if (path && !out.has(path)) out.set(path, { label: (m[1] ?? "").trim(), path }); } return undefined; });
  return [...out.values()];
}
/** `text` with the recording at `path` called `label`; null when the note has it no more. */
export function renamed(text: string, path: string, label: string): string | null {
  let any = false;
  const out = eachLine(text, (line) => line.replace(ONE, (whole, _l, url) => { if (recordingPath(url) !== path) return whole; any = true; return recordingLink(label, path); }));
  return any ? out : null;
}

/** The words under a recording, when it was written out: the quote right after its line. */
export function wordsUnder(text: string, path: string): string | null {
  const lines = text.split("\n"), at = lines.findIndex((l) => recordingRow(l)?.some((r) => r.path === path));
  if (at < 0) return null;
  let n = at + 1;
  while (n < lines.length && !lines[n]?.trim()) n++;
  const said: string[] = [];
  for (; /^\s{0,3}>(?!\s*\[!)/.test(lines[n] ?? ""); n++) said.push((lines[n] ?? "").replace(/^\s{0,3}>\s?/, ""));
  return said.length ? said.join("\n") : null;
}
/** The note with what was said written under the recording, as a quote. Null when the recording is not on a line of its own there. */
export function withWords(text: string, path: string, words: string): string | null {
  const lines = text.split("\n"), at = lines.findIndex((l) => recordingRow(l)?.some((r) => r.path === path));
  if (at < 0) return null;
  const cr = lines[at]?.endsWith("\r") ? "\r" : "", quote = paragraphs(words).flatMap((p, i) => (i ? [">", `> ${p}`] : [`> ${p}`]));
  let next = at + 1;
  while (next < lines.length && !lines[next]?.trim()) next++;
  return [...lines.slice(0, at + 1), cr, ...quote.map((l) => l + cr), ...(next < lines.length ? [cr] : []), ...lines.slice(next < lines.length ? next : at + 1)].join("\n");
}
/** Speech comes back as one long line: a paragraph for every few sentences, so that it can be read. */
export function paragraphs(words: string): string[] {
  const clean = words.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const out: string[] = [];
  let now = "";
  for (const s of clean.split(/(?<=[.!?…。！？])\s+/)) { if (now.length > 320) { out.push(now); now = ""; } now = now ? `${now} ${s}` : s; }
  return now ? [...out, now] : out;
}

// ---------------------------------------------------------------- time and sound

/** "0:07", "12:30". */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
export const sayClock = (ms: number): string => { const s = Math.max(0, Math.round(ms / 1000)), m = Math.floor(s / 60), r = s % 60; return [m && `${m} ${m === 1 ? "minute" : "minutes"}`, (r || !m) && `${r} ${r === 1 ? "second" : "seconds"}`].filter(Boolean).join(" "); };

/** The bars of a waveform. */
export const BARS = 64;
/** How loud it was (each 0 to 1) in `n` steps, the loudest of each, spread over the height there is. 0 to 99 each. */
export function barsOf(levels: ArrayLike<number>, n = BARS): number[] {
  if (!levels.length) return Array<number>(n).fill(0);
  const out = Array.from({ length: n }, (_, i) => {
    const from = Math.floor((i * levels.length) / n), to = Math.max(from + 1, Math.floor(((i + 1) * levels.length) / n));
    let most = 0;
    for (let k = from; k < to; k++) most = Math.max(most, Math.abs(levels[k] ?? 0));
    return most;
  });
  // Speech is quiet for a meter: the loudest bar is full, and near silence stays low.
  const top = Math.max(0.04, ...out);
  return out.map((v) => Math.min(99, Math.round(Math.sqrt(v / top) * 99)));
}
/** Nothing louder than this was heard: a microphone that is turned off or covered. */
export const SILENT = 0.004;
/** Shorter than this is a press by mistake. */
export const SHORTEST_MS = 700;
export const LONGEST_MS = 30 * 60_000;

/** What a new recording is called: when it was made, in the person's own way of writing it. */
export const newName = (at: Date, locale?: string): string => `Voice, ${at.toLocaleDateString(locale, { day: "numeric", month: "short" })}, ${at.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" }).replace(/\u202f/g, " ")}`;

export interface Heard { ms: number; bars: number[] }
/** What storage holds of recordings, by path; whatever cannot be read is left out. */
export function heardOf(raw: unknown): Record<string, Heard> {
  const out: Record<string, Heard> = {};
  for (const [path, v] of Object.entries(raw && typeof raw === "object" ? raw : {})) {
    const { ms, bars } = (v ?? {}) as { ms?: unknown; bars?: unknown };
    if (typeof ms === "number" && ms > 0 && Array.isArray(bars) && bars.length <= 200 && bars.every((b) => typeof b === "number" && b >= 0 && b <= 99)) out[path] = { ms, bars };
  }
  return out;
}

// ---------------------------------------------------------------- for speech on this computer

export const RATE = 16_000;
/** Speech is written out in pieces of about this long, cut where it is quiet. */
const PIECE_S = 90, LOOK_S = 8;
export function piecesOf(samples: Float32Array, rate = RATE): Float32Array[] {
  const out: Float32Array[] = [], step = Math.round(rate / 10);
  let from = 0;
  while (samples.length - from > (PIECE_S + LOOK_S) * rate) {
    let best = from + PIECE_S * rate, least = Infinity;
    for (let at = best - LOOK_S * rate; at < best + LOOK_S * rate; at += step) {
      let sum = 0;
      for (let k = at; k < at + step; k++) sum += Math.abs(samples[k] ?? 0);
      if (sum < least) { least = sum; best = at + (step >> 1); }
    }
    out.push(samples.subarray(from, best));
    from = best;
  }
  out.push(samples.subarray(from));
  return out;
}
/** A mono 16-bit WAV file: the only kind the speech model on this computer reads. */
export function wavOf(samples: Float32Array, rate = RATE): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(44 + samples.length * 2), v = new DataView(out.buffer);
  const tag = (at: number, s: string) => { for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i); };
  tag(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); tag(8, "WAVEfmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  tag(36, "data"); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) { const s = Math.max(-1, Math.min(1, samples[i] ?? 0)); v.setInt16(44 + i * 2, Math.round(s * (s < 0 ? 0x8000 : 0x7fff)), true); }
  return out;
}

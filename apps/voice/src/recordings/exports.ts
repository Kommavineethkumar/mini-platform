// A recording as files: the words as plain text, Markdown or subtitles, and the sound. Pure, but for reading the sound.
import { encodeWav, fromBase64, mixDown, SPEECH_RATE } from "../platform/wav";
import { clock, lasts, type Mark, nameOf, type Recording } from "./model";
import { type Said, textOf, type Transcript } from "./timing";

export type TextKind = "txt" | "md" | "srt" | "vtt";
export const TEXT_TYPES: Record<TextKind, string> = { txt: "text/plain", md: "text/markdown", srt: "application/x-subrip", vtt: "text/vtt" };

/** A name any system takes for a file. */
export const fileName = (name: string, ext: string): string => {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what must not be in it
  const base = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-").replace(/\s+/g, " ").replace(/^[. -]+|[. -]+$/g, "").slice(0, 80);
  return `${base || "Recording"}.${ext}`;
};

const stamp = (ms: number, dot: string): string => {
  const t = Math.max(0, Math.round(ms)), p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(Math.floor(t / 3_600_000))}:${p(Math.floor(t / 60_000) % 60)}:${p(Math.floor(t / 1000) % 60)}${dot}${p(t % 1000, 3)}`;
};

export interface Cue { start: number; end: number; text: string }
const LINE = 42, CUE_MS = 6000;
/** Two lines of about 42 letters at most, never across a sentence, each on screen for a second or more where there is room. */
export function cues(t: Pick<Transcript, "words" | "sentences">): Cue[] {
  const out: (Cue & { from: number; to: number })[] = [];
  for (const s of t.sentences) {
    let from = s.from;
    // A long sentence is cut into parts of about the same length, so that no word is left on a screen of its own.
    const whole = textOf(t.words, s.from, s.to).length, pieces = Math.ceil(whole / (LINE * 2)), fair = pieces > 1 ? Math.min(LINE * 2, whole / pieces + 6) : LINE * 2;
    for (let i = s.from; i < s.to; i++) {
      const next = t.words[i + 1];
      if (i + 1 < s.to && next && textOf(t.words, from, i + 2).length <= fair && next.end - (t.words[from]?.start ?? 0) <= CUE_MS) continue;
      out.push({ from, to: i + 1, start: t.words[from]?.start ?? 0, end: t.words[i]?.end ?? 0, text: lines(t.words.slice(from, i + 1)) });
      from = i + 1;
    }
  }
  return out.map((c, i) => {
    const next = out[i + 1]?.start ?? Number.POSITIVE_INFINITY;
    return { text: c.text, start: c.start, end: Math.max(c.start + 1, Math.min(next, Math.max(c.end, c.start + 1000))) };
  });
}
function lines(words: readonly Said[]): string {
  const all = textOf(words);
  if (all.length <= LINE) return all;
  // The break that leaves the two lines most alike.
  let best = 1, by = Number.POSITIVE_INFINITY;
  for (let i = 1; i < words.length; i++) { const off = Math.abs(textOf(words, 0, i).length - textOf(words, i).length); if (off < by) { by = off; best = i; } }
  return words.length < 2 ? all : `${textOf(words, 0, best)}\n${textOf(words, best)}`;
}
export const srt = (t: Transcript): string => cues(t).map((c, i) => `${i + 1}\n${stamp(c.start, ",")} --> ${stamp(c.end, ",")}\n${c.text}\n`).join("\n");
const vttText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const vtt = (t: Transcript): string => `WEBVTT\n\n${cues(t).map((c) => `${stamp(c.start, ".")} --> ${stamp(c.end, ".")}\n${vttText(c.text)}\n`).join("\n")}`;

const when = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" });
export const txt = (r: Recording, t: Transcript): string => `${nameOf(r)}\n${when(r.at)} · ${lasts(r.ms)}\n\n${t.paragraphs.map((p) => `[${clock(p.start)}] ${textOf(t.words, p.from, p.to)}`).join("\n\n")}\n`;

const mdText = (s: string) => s.replace(/([\\`*_[\]<>#|~])/g, "\\$1");
export const markLine = (m: Mark): string => `- **${clock(m.start)}** ${mdText(m.text)}${m.note ? `: ${mdText(m.note)}` : ""}`;
export const md = (r: Recording, t: Transcript): string => [
  `# ${mdText(nameOf(r))}`, `${when(r.at)} · ${lasts(r.ms)}`,
  ...(r.marks.length ? ["## Highlights", r.marks.map(markLine).join("\n")] : []),
  ...(t.words.length ? ["## Transcript", ...t.paragraphs.map((p) => `**${clock(p.start)}** ${mdText(textOf(t.words, p.from, p.to))}`)] : []),
].join("\n\n") + "\n";
export const textFile = (kind: TextKind, r: Recording, t: Transcript): string => ({ txt: () => txt(r, t), md: () => md(r, t), srt: () => srt(t), vtt: () => vtt(t) })[kind]();

// ------------------------------------------------------------------ the sound

export const soundExt = (mime: string): string => (/mp4|aac|m4a/.test(mime) ? "m4a" : /ogg/.test(mime) ? "ogg" : /wav/.test(mime) ? "wav" : "webm");

type Decode = (bytes: Uint8Array) => Promise<{ samples: Float32Array; rate: number }>;
export const decodeWith = (win: Window): Decode => async (bytes) => {
  const w = win as unknown as { OfflineAudioContext?: typeof OfflineAudioContext; webkitOfflineAudioContext?: typeof OfflineAudioContext }, Ctor = w.OfflineAudioContext ?? w.webkitOfflineAudioContext;
  if (!Ctor) throw new Error("This window cannot put the sound together.");
  const a = await new Ctor(1, 1, SPEECH_RATE).decodeAudioData(bytes.slice().buffer);
  return { samples: mixDown(Array.from({ length: a.numberOfChannels }, (_, c) => a.getChannelData(c))), rate: a.sampleRate };
};

/**
 * The whole sound as one file. A recording of one part is that part, as it was recorded; the parts of a longer one are put together as
 * WAV, which every player reads. One part at a time is opened, so two hours need no more memory than the file has.
 */
export async function soundFile(parts: readonly { mime: string; ms: number }[], read: (n: number) => Promise<string>, decode: Decode, onStep: (n: number) => void = () => {}): Promise<{ blob: Blob; ext: string }> {
  const [only] = parts;
  if (only && parts.length === 1) return { blob: new Blob([fromBase64(await read(0)) as BlobPart], { type: only.mime.split(";")[0] }), ext: soundExt(only.mime) };
  const pieces: BlobPart[] = [];
  let bytes = 0;
  for (let n = 0; n < parts.length; n++) {
    const { samples, rate } = await decode(fromBase64(await read(n))), want = Math.round(((parts[n]?.ms ?? 0) / 1000) * SPEECH_RATE);
    // Each part takes exactly the time it has in the transcript, so subtitles fit the file to its end.
    const fit = new Float32Array(want), step = rate / SPEECH_RATE;
    for (let i = 0; i < want; i++) fit[i] = samples[Math.floor(i * step)] ?? 0;
    const pcm = encodeWav(fit, SPEECH_RATE).subarray(44);
    pieces.push(pcm as BlobPart); bytes += pcm.length;
    onStep(n + 1);
  }
  const head = encodeWav(new Float32Array(0), SPEECH_RATE), v = new DataView(head.buffer);
  v.setUint32(4, 36 + bytes, true); v.setUint32(40, bytes, true);
  return { blob: new Blob([head as BlobPart, ...pieces], { type: "audio/wav" }), ext: "wav" };
}

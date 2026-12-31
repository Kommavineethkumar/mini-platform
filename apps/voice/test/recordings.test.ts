import { expect, it } from "vitest";
import { srt, soundFile, md, vtt, fileName } from "../src/recordings/exports";
import { levelDigit, MAX_BYTES, nameFor, readInfo, readMine, readWords, whole, type Recording } from "../src/recordings/model";
import { passageTo, readBackTo } from "../src/recordings/passage";
import { Player, type Sound } from "../src/recordings/player";
import { hitsIn, findIn } from "../src/recordings/search";
import { retime, timeWords, transcriptOf, textOf, wordAt, wordsIn } from "../src/recordings/timing";
import { dayGroup } from "../src/recordings/Recordings";

const loud = levelDigit(0.3), soft = levelDigit(0);
const part = (ms: number, levels = loud.repeat(Math.round((ms / 1000) * 8))) => ({ ms, levels, size: 10, mime: "audio/webm", text: "done" as const });
const rec = (o: Partial<Recording> = {}): Recording => ({ ...whole({ id: "abcdef1", at: new Date(2026, 9, 3, 9, 5).getTime(), live: false, cut: false, problem: "", parts: [part(4000), part(3000)] }, { title: "Launch", marks: [], gone: 0 }), ...o });
const two = () => transcriptOf([part(4000), part(3000)], (n) => (n ? timeWords({ text: "Then we go." }, part(3000)) : timeWords({ text: "Hello there, Zoë.", words: [{ text: "Hello", start: 0.1, end: 0.5 }, { text: "there", start: 0.6, end: 1 }, { text: "Zoë", start: 1.2, end: 1.9 }] }, part(4000))));

it("keeps the times a service gives, with the punctuation of its text, and says so", () => {
  const t = timeWords({ text: "Hello there, Zoë.", words: [{ text: "Hello", start: 0.1, end: 0.5 }, { text: "there", start: 0.6, end: 1 }, { text: "Zoë", start: 1.2, end: 1.9 }] }, part(4000));
  expect(t.exact).toBe(true);
  expect(t.words.map((w) => [w[0], w[1]])).toEqual([["Hello", 100], ["there,", 600], ["Zoë.", 1200]]);
});

it("without times spreads the words over the parts of the sound with a voice in it, and says they are not exact", () => {
  const p = part(4000, soft.repeat(16) + loud.repeat(16)), t = timeWords({ text: "one two three" }, p);
  expect(t.exact).toBe(false);
  expect(t.words[0]?.[1]).toBeGreaterThanOrEqual(1500);
  expect(t.words[2]?.[2]).toBeLessThanOrEqual(4000);
  for (let i = 1; i < t.words.length; i++) expect(t.words[i]?.[1]).toBeGreaterThanOrEqual(t.words[i - 1]?.[2] ?? 0);
});

it("a word spelled right later keeps the time of what was said", () => {
  const fixed = retime(["ask", "Zoë", "Müller", "now"], [["ask", 0, 100], ["soy", 200, 300], ["miller", 400, 500], ["now", 900, 1000]]);
  expect(fixed[0]).toEqual(["ask", 0, 100]);
  expect(fixed[3]).toEqual(["now", 900, 1000]);
  expect(fixed[1]?.[1]).toBeGreaterThanOrEqual(100);
  expect(fixed[2]?.[2]).toBeLessThanOrEqual(900);
});

it("joins the parts on one clock, and finds the word at a moment and the words of a passage", () => {
  const t = two();
  expect(t.exact).toBe(false);
  expect(t.words[3]?.start).toBeGreaterThanOrEqual(4000);
  expect(wordAt(t.words, 650)).toBe(1);
  expect(textOf(t.words)).toBe("Hello there, Zoë. Then we go.");
  expect(wordsIn(t.words, t.words[1]?.start ?? 0, t.words[2]?.end ?? 0)).toEqual([1, 3]);
});

it("finds words without their accents and over a comma, and a name or a note", () => {
  const { words } = two();
  expect(hitsIn(words, "there zoe").map((h) => [h.from, h.to])).toEqual([[1, 3]]);
  expect(hitsIn(words, "zo").length).toBe(1);
  expect(hitsIn(words, "  ")).toEqual([]);
  const f = findIn([{ id: "a", name: "Launch", words, marks: [{ id: "m", start: 0, end: 1, color: "blue", note: "Ask Kim", text: "" }] }], "kim");
  expect([f.length, f[0]?.marks.length, f[0]?.hits.length]).toEqual([1, 1, 0]);
});

it("writes subtitles that never overlap or leave a word alone, and escapes what a format reads", () => {
  const long = "We still need a budget for the printing, and nobody has asked the shop in Lisbon yet.", t = transcriptOf([part(6000)], () => timeWords({ text: long }, part(6000)));
  const cues = srt(t).trim().split("\n\n").map((c) => c.split("\n"));
  expect(cues.every((c) => c.slice(2).join(" ").split(" ").length > 2 && c.slice(2).every((l) => l.length <= 45))).toBe(true);
  expect(cues.flatMap((c) => c.slice(2)).join(" ")).toBe(long);
  expect(cues[0]?.[1]).toMatch(/^00:00:0\d,\d{3} --> 00:00:0\d,\d{3}$/);
  expect(vtt(transcriptOf([part(1000)], () => timeWords({ text: "a <b> & c" }, part(1000))))).toContain("a &lt;b&gt; &amp; c");
  expect(md(rec({ marks: [{ id: "m1", start: 100, end: 900, color: "pink", note: "do *it*", text: "Hello there," }] }), two())).toContain("- **0:00** Hello there,: do \\*it\\*");
  expect(fileName("a/b: c?", "srt")).toMatch(/^[^/:?]+\.srt$/);
});

it("exports one part as it was recorded and several as one WAV", async () => {
  const one = await soundFile([part(1000)], async () => btoa("raw!"), async () => { throw new Error("not asked"); }, () => {});
  expect([one.ext, await one.blob.text()]).toEqual(["webm", "raw!"]);
  const wav = await soundFile([part(1000), part(500)], async () => btoa("x"), async () => ({ samples: new Float32Array(16000), rate: 16000 }), () => {});
  const b = new Uint8Array(await wav.blob.arrayBuffer());
  expect([wav.ext, String.fromCharCode(...b.slice(0, 4))]).toEqual(["wav", "RIFF"]);
});

it("sends a passage with where it is from and the way back to that moment", () => {
  const p = { text: "Ask the shop [today].", start: 65_000, end: 70_000, note: "Call Lisbon" }, note = passageTo("note", p, rec()), task = passageTo("task", p, rec());
  expect(note.intent).toBe("create.note");
  expect(note.data.text).toContain("> Ask the shop [today].");
  expect(note.data.text).toContain("Launch, at 1:05");
  expect(task.data).toMatchObject({ title: "Call Lisbon", back: { view: "main", params: { recording: { id: "abcdef1", at: 65_000 } } } });
  expect(task.data.notes).toContain("Ask the shop [today].");
  expect(readBackTo((note.data.back as { params: unknown }).params)).toEqual({ id: "abcdef1", at: 65_000 });
  expect([readBackTo({ recording: { id: "../x", at: 1 } }), readBackTo(null), readBackTo({ recording: { id: "abcdef1", at: -4 } })?.at]).toEqual([null, null, 0]);
});

it("reads damaged keys as nothing, never as something wrong", () => {
  expect([readInfo(null), readInfo({ id: "!" }), readWords("x")]).toEqual([null, null, null]);
  expect(readMine({ title: 4, marks: [{ id: 1 }, "x"], gone: "a" })).toEqual({ title: "", marks: [], gone: 0 });
  expect(MAX_BYTES).toBeGreaterThan(1e8);
});

it("groups by day", () => {
  const now = new Date(2026, 9, 14, 12).getTime(), at = (d: number) => dayGroup(new Date(2026, 9, 14 - d, 23).getTime(), now);
  expect([at(0), at(1), at(3)]).toEqual(["Today", "Yesterday", "Last 7 days"]);
});

it("plays the parts one after another as one sound, and jumps in any of them", async () => {
  const made: (Sound & { playing?: boolean })[] = [], freed: string[] = [];
  const make = () => { const s = { src: "", currentTime: 0, playbackRate: 1, readyState: 4, play: async () => { s.playing = true; }, pause: () => { s.playing = false; }, load: () => queueMicrotask(() => (s as unknown as { onloadedmetadata?: () => void }).onloadedmetadata?.()), onended: null } as unknown as Sound & { playing?: boolean }; made.push(s); return s; };
  const p = new Player([{ ms: 4000 }, { ms: 3000 }], { make, url: async (n) => `u${n}`, free: (u) => freed.push(u) });
  p.setRate(1.5);
  await p.play();
  const first = made.find((s) => s.playing);
  if (!first) throw new Error("nothing plays");
  expect([first.src, first.playbackRate]).toEqual(["u0", 1.5]);
  first.currentTime = 2;
  expect(p.at).toBe(2000);
  (first.onended as unknown as () => void)();
  await new Promise((r) => setTimeout(r, 5));
  const second = made.find((s) => s.playing && s !== first);
  expect([second?.src, second?.playbackRate, p.at]).toEqual(["u1", 1.5, 4000]);
  p.pause();
  p.seek(1000);
  expect(p.at).toBe(1000);
  p.close();
  expect(made.every((s) => !s.playing)).toBe(true);
});

it("a recording that has no name says the year once that is over", () => {
  const at = new Date(2026, 11, 31, 23, 50).getTime();
  expect(nameFor(at, new Date(2026, 11, 31, 23, 59).getTime())).not.toContain("2026");
  expect(nameFor(at, new Date(2027, 0, 1, 0, 5).getTime())).toContain("2026");
});

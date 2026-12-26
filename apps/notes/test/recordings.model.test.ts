// Voice recordings in a note: the line one is, its name and words in the text, and its waveform and sound as numbers.
import { describe, expect, it } from "vitest";
import { barsOf, clock, heardOf, piecesOf, recordingLink, recordingPath, recordingRow, recordingsOf, renamed, sayClock, wavOf, withWords, wordsUnder } from "../src/recordings/model";
import { picturesOf } from "../src/pictures/model";
import { markdownHtml } from "../src/portable";

const A = "Recordings/Voice, Dec 26, 2 09 PM.webm", B = "Recordings/Walk (long) 50%.m4a";

describe("the line of a recording", () => {
  it("reads back as the path it was written for, and is no picture", () => {
    for (const path of [A, B, "Recordings/会議.ogg"]) expect(recordingRow(recordingLink("Site [visit]", path))?.map((r) => r.path)).toEqual([path]);
    expect(picturesOf(recordingLink("Site", A))).toEqual([]);
  });
  it("nothing outside the workspace, no hidden folder, no other file", () => {
    for (const url of ["https://a.b/x.webm", "//a/x.webm", "../x.webm", "/x.webm", ".a/x.webm", "a/%2E%2E/x.webm", "x.mp3", "a\\x.webm", 5, null]) expect(recordingPath(url), String(url)).toBeNull();
  });
  it("a line with other words, or with a picture, is no row of recordings", () => {
    expect(recordingRow(`Hear ${recordingLink("a", A)}`)).toBeNull();
    expect(recordingRow(`${recordingLink("a", A)} ![b](Pictures/b.png)`)).toBeNull();
    expect(recordingRow(`${recordingLink("a", A)} ${recordingLink("b", B)}`)).toHaveLength(2);
  });
  it("one in a code block is code", () => {
    expect(recordingsOf(`\`\`\`\n${recordingLink("a", A)}\n\`\`\`\n${recordingLink("b", B)}`).map((r) => r.path)).toEqual([B]);
  });
});

it("printed, copied or sent, it is its name: the sound stays here", () => {
  expect(markdownHtml(`Plan\n\n${recordingLink("Site visit", A)}`)).toContain("<p><em>Voice recording: Site visit</em></p>");
});

describe("its name and its words", () => {
  const text = `Plan\n\n${recordingLink("Voice", A)}\n\nAfter`;
  it("a new name changes that line alone", () => {
    const next = renamed(text, A, "Site visit") ?? "";
    expect(recordingsOf(next)).toEqual([{ label: "Site visit", path: A }]);
    expect(next.replace("Site visit", "Voice")).toBe(text);
    expect(renamed("Plan", A, "x")).toBeNull();
  });
  it("what was said goes under it, once, and is found there again", () => {
    const next = withWords(text, A, "We need more glass. The drain is fine.") ?? "";
    expect(next).toMatch(/\.webm\)\n+> We need more glass\./);
    expect(next.endsWith("\n\nAfter")).toBe(true);
    expect(wordsUnder(next, A)).toContain("The drain is fine.");
    expect(wordsUnder(text, A)).toBeNull();
    expect(withWords("Plan", A, "x")).toBeNull();
  });
});

describe("its sound", () => {
  it("a waveform keeps its shape: loud where it was loud, and never flat to nothing", () => {
    const bars = barsOf(Array.from({ length: 640 }, (_, i) => (i < 320 ? 0.02 : 0.4)));
    expect(bars).toHaveLength(64);
    expect(Math.max(...bars)).toBeLessThanOrEqual(100);
    expect(bars[5]).toBeLessThan(bars[60] ?? 0);
  });
  it("long sound is cut into pieces that hold all of it, each a WAV of 16 bits", () => {
    const sound = new Float32Array(16_000 * 100).fill(0.2), pieces = piecesOf(sound);
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.reduce((n, p) => n + p.length, 0)).toBe(sound.length);
    const wav = wavOf(new Float32Array([0, 1, -1])), view = new DataView(wav.buffer);
    expect(String.fromCharCode(...wav.slice(0, 4), ...wav.slice(8, 12))).toBe("RIFFWAVE");
    expect([view.getUint32(24, true), view.getUint16(34, true), wav.length]).toEqual([16_000, 16, 50]);
  });
  it("time in figures and in words, and what was kept is read with care", () => {
    expect([clock(0), clock(65_400), clock(3_600_000)]).toEqual(["0:00", "1:05", "60:00"]);
    expect(sayClock(61_000)).toBe("1 minute 1 second");
    expect(heardOf({ a: { ms: 5, bars: "x" }, b: 4 })).toEqual({});
    expect(heardOf(null)).toEqual({});
  });
});

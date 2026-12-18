// The caption parser: pure text in, plain blocks out. No page, no network.
import { describe, expect, it } from "vitest";
import { blocksOf, CAPTION_PARSE_MS, fitTranscript, parseJson3, parseVtt, pickTrack, videoIdOf, type CaptionTrack } from "./transcript";

const track = (lang: string, extra: Partial<CaptionTrack> = {}): CaptionTrack => ({ lang, name: lang, auto: false, src: `https://www.youtube.com/api/timedtext?lang=${lang}`, ...extra });

describe("videoIdOf", () => {
  it.each([
    ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://youtube.com/watch?v=dQw4w9WgXcQ&t=30s", "dQw4w9WgXcQ"],
    ["https://m.youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://youtu.be/dQw4w9WgXcQ?si=abc", "dQw4w9WgXcQ"],
    ["https://www.youtube.com/shorts/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://www.youtube.com/live/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["https://www.youtube.com/embed/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
  ])("finds the video in %s", (url, id) => expect(videoIdOf(url)).toBe(id));

  it.each([
    "https://music.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://www.youtube.com/",
    "https://www.youtube.com/playlist?list=PL123",
    "https://www.youtube.com/channel/UC123",
    "https://www.youtube.com/watch?v=short",
    "https://notyoutube.com/watch?v=dQw4w9WgXcQ",
    "https://youtube.com.example.com/watch?v=dQw4w9WgXcQ",
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ%0A",
    "ftp://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "not a url",
  ])("does not treat %s as a video", (url) => expect(videoIdOf(url)).toBeNull());
});

describe("pickTrack", () => {
  it("takes the requested language", () => expect(pickTrack([track("en"), track("de")], "de", "en")?.lang).toBe("de"));
  it("matches a language by its first part", () => expect(pickTrack([track("en-GB"), track("de")], "en", null)?.lang).toBe("en-GB"));
  it("falls back to the spoken language, then the first track", () => {
    expect(pickTrack([track("de"), track("fr")], undefined, "fr")?.lang).toBe("fr");
    expect(pickTrack([track("de"), track("fr")], undefined, null)?.lang).toBe("de");
  });
  it("prefers a person-made track over an automatic one in the same language", () => {
    expect(pickTrack([track("en", { auto: true, name: "auto" }), track("en", { name: "made" })], "en", null)?.name).toBe("made");
  });
  it("never picks a translation the person did not ask for", () => {
    expect(pickTrack([track("en", { translated: true })], undefined, "en")).toBeNull();
    expect(pickTrack([track("en", { translated: true }), track("de")], "en", "en")?.lang).toBe("de");
  });
  it("gives null for no tracks", () => expect(pickTrack([], "en", "en")).toBeNull());
});

describe("parseJson3", () => {
  const body = JSON.stringify({ events: [
    { tStartMs: 0, dDurationMs: 2000, segs: [{ utf8: "Hello " }, { utf8: "world" }] },
    { tStartMs: 2000, segs: [{ utf8: "\n" }] },
    { tStartMs: 2500, segs: [{ utf8: "Tom &amp; Jerry &#39;s &lt;b&gt;" }] },
    { tStartMs: 9000, segs: [{ utf8: "[Music]" }] },
    { tStartMs: 9500 },
  ] });
  it("turns events into timed lines and drops empty ones", () => {
    expect(parseJson3(body)).toEqual([
      { start: 0, text: "Hello world" },
      { start: 2.5, text: "Tom & Jerry 's" },
      { start: 9, text: "[Music]" },
    ]);
  });
  it("gives nothing for text that is not caption data", () => {
    expect(parseJson3("<html>")).toEqual([]);
    expect(parseJson3("{}")).toEqual([]);
    expect(parseJson3('{"events":"x"}')).toEqual([]);
  });
  it("removes control and invisible characters", () => {
    const dirty = JSON.stringify({ events: [{ tStartMs: 0, segs: [{ utf8: "a\u200Bb\u0007c\u202Ed" }] }] });
    expect(parseJson3(dirty)).toEqual([{ start: 0, text: "abcd" }]);
  });
});

describe("parseVtt", () => {
  const vtt = `WEBVTT

NOTE a comment

1
00:00:01.000 --> 00:00:03.000 align:start
Hello <c.yellow>there</c>

00:01:02.500 --> 00:01:04.000
<v Speaker>Second line
continues &amp; ends

01:00:00.000 --> 01:00:02.000
After an hour
`;
  it("reads cues, strips tags and joins wrapped lines", () => {
    expect(parseVtt(vtt)).toEqual([
      { start: 1, text: "Hello there" },
      { start: 62.5, text: "Second line continues & ends" },
      { start: 3600, text: "After an hour" },
    ]);
  });
  it("accepts a short stamp and a comma for the dot", () => {
    expect(parseVtt("WEBVTT\n\n00:05,500 --> 00:06.000\nHi\n")).toEqual([{ start: 5.5, text: "Hi" }]);
  });
  it("gives nothing for text that is not a caption file", () => expect(parseVtt("<html></html>")).toEqual([]));
  it("drops exact repeats of the line before (automatic captions roll)", () => {
    expect(parseVtt("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nsame\n\n00:00:02.000 --> 00:00:03.000\nsame\n")).toEqual([{ start: 1, text: "same" }]);
  });
});

describe("blocksOf", () => {
  it("groups lines into 30 second blocks, each with a stamp", () => {
    const cues = [{ start: 0, text: "a" }, { start: 29, text: "b" }, { start: 30, text: "c" }, { start: 75, text: "d" }];
    expect(blocksOf(cues)).toEqual([{ start: 0, text: "a b" }, { start: 30, text: "c" }, { start: 75, text: "d" }]);
  });
  it("gives nothing for no lines", () => expect(blocksOf([])).toEqual([]));
});

describe("fitTranscript", () => {
  it("writes [m:ss] before a block, and [h:mm:ss] past an hour", () => {
    const r = fitTranscript([{ start: 0, text: "a" }, { start: 65, text: "b" }, { start: 3725, text: "c" }], 1000);
    expect(r.text).toBe("[0:00] a\n[1:05] b\n[1:02:05] c");
    expect(r.truncated).toBe(false);
    expect(r.coveredSeconds).toBeGreaterThanOrEqual(3725);
  });
  it("cuts at a block edge and says how far it got", () => {
    const cues = Array.from({ length: 10 }, (_, i) => ({ start: i * 30, text: "word ".repeat(10).trim() }));
    const r = fitTranscript(cues, 120);
    expect(r.truncated).toBe(true);
    expect(r.text.length).toBeLessThanOrEqual(120);
    expect(r.text.endsWith("word")).toBe(true);
    expect(r.text.split("\n").length).toBeLessThan(10);
    expect(r.coveredSeconds).toBe(r.text.split("\n").length * 30);
  });
  it("cuts inside one huge block rather than returning nothing", () => {
    const r = fitTranscript([{ start: 0, text: "x".repeat(500) }], 100);
    expect(r.truncated).toBe(true);
    expect(r.text.length).toBeLessThanOrEqual(100);
    expect(r.text.length).toBeGreaterThan(0);
  });
  it("is empty for no lines", () => expect(fitTranscript([], 100)).toEqual({ text: "", truncated: false, coveredSeconds: 0 }));
});

describe("a '<' that is not a tag", () => {
  it("keeps '<3' and a later '>' in the same line", () => {
    expect(parseVtt("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nI <3 this show and 2 > 1\n")).toEqual([{ start: 1, text: "I <3 this show and 2 > 1" }]);
  });
  it("still takes out a timing tag", () => {
    expect(parseVtt("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nhello<00:00:01.500><c> world</c>\n")).toEqual([{ start: 1, text: "hello world" }]);
  });
});

describe("variation selectors", () => {
  const cue = (text: string) => parseVtt(`WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n${text}\n`)[0]?.text;
  it("keeps the picture form of an emoji that needs U+FE0F", () => {
    expect(cue("I \u2764\uFE0F this")).toBe("I \u2764\uFE0F this");
    expect(cue("\u2764\uFE0F\u200D\uD83D\uDD25 fire")).toBe("\u2764\uFE0F\u200D\uD83D\uDD25 fire");
  });
  it("keeps the text form mark U+FE0E after a character it can modify", () => {
    expect(cue("a \u2764\uFE0E b")).toBe("a \u2764\uFE0E b");
  });
  it("keeps the mark in the json3 form too", () => {
    const body = JSON.stringify({ events: [{ tStartMs: 0, segs: [{ utf8: "ok \u2764\uFE0F" }] }] });
    expect(parseJson3(body)).toEqual([{ start: 0, text: "ok \u2764\uFE0F" }]);
  });
  it("drops a selector at the start of a cue, after white space and a repeated one", () => {
    expect(cue("\uFE0Fhello")).toBe("hello");
    expect(cue("a \uFE0F b")).toBe("a b");
    expect(cue("\u2764\uFE0F\uFE0F\uFE0E x")).toBe("\u2764\uFE0F x");
  });
  it("drops a selector after a tag or an invisible character that leaves nothing before it", () => {
    expect(cue("<c>\uFE0F</c>hi")).toBe("hi");
    expect(cue("\u200B\uFE0Fhi")).toBe("hi");
  });
  it("still takes out the other invisible characters", () => {
    expect(cue("a\u200B\u2764\u2060\uFE0Fb")).toBe("a\u2764\uFE0Fb");
  });
  it("stays linear and inside the caps for long runs of selectors", () => {
    const run = "\uFE0F".repeat(500_000);
    const t0 = performance.now();
    expect(cue(`a${run}b ${run} ${"\u2764\uFE0F\uFE0E".repeat(50_000)}`)?.length).toBeLessThan(100_100);
    expect(performance.now() - t0).toBeLessThan(CAPTION_PARSE_MS);
  });
});

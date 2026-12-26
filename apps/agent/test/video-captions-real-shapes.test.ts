// The caption parsers on the shapes YouTube and a video's own <track> really send, and on bodies nobody should trust.
// The parsers live in the Browser (apps/browser/src/core/transcript.ts); the Agent is what shows their text in a chip and
// sends it to a model, so the Agent's tests hold the bar: never throw, never let a caption carry markup, hidden characters or
// timing that breaks the summary. No network: every body below is a fixture.
//
import { describe, expect, it } from "vitest";
import { blocksOf, CAPTION_BODY_MAX, CAPTION_PARSE_MS, fitTranscript, parseCaptions, parseJson3, parseVtt } from "../../browser/src/core/transcript";
import { videoChipText } from "../src/ui/composerAdd";

const json3 = (events: unknown[]) => JSON.stringify({ wireMagic: "pb3", pens: [{}], wsWinStyles: [{}, { mhModeHint: 2, juJustifCode: 0, sdScrollDir: 3 }], wpWinPositions: [{}, { apPoint: 6, ahHorPos: 20, avVerPos: 100, rcRows: 2, ccCols: 40 }], events });
const texts = (cues: { text: string }[]) => cues.map((c) => c.text);
// Control characters (other than a line break or tab) and the invisible ones that reorder or hide text.
const hiddenIn = (text: string) => [...text].filter((ch) => {
  const n = ch.codePointAt(0) ?? 0;
  return (n < 0x20 && ![0x09, 0x0a, 0x0d].includes(n)) || (n >= 0x7f && n <= 0x9f) || n === 0x200b || (n >= 0x202a && n <= 0x202e) || (n >= 0x2060 && n <= 0x206f) || n === 0xfeff;
});

describe("json3 as YouTube sends it", () => {
  // An automatic track: a window event with no words, word-level segments with a confidence and an offset, and the
  // newline-only event the player uses to scroll the window.
  const auto = json3([
    { tStartMs: 0, dDurationMs: 210000, id: 1, wpWinPosId: 1, wsWinStyleId: 1 },
    { tStartMs: 320, dDurationMs: 4240, wWinId: 1, segs: [{ utf8: "hello", acAsrConf: 0 }, { utf8: " everyone", tOffsetMs: 480, acAsrConf: 0 }, { utf8: " and", tOffsetMs: 960, acAsrConf: 0 }, { utf8: " welcome", tOffsetMs: 1360, acAsrConf: 0 }] },
    { tStartMs: 2310, dDurationMs: 2250, wWinId: 1, aAppend: 1, segs: [{ utf8: "\n" }] },
    { tStartMs: 2320, dDurationMs: 4240, wWinId: 1, segs: [{ utf8: "to", acAsrConf: 0 }, { utf8: " the", tOffsetMs: 240 }, { utf8: " channel", tOffsetMs: 560 }] },
    { tStartMs: 6000, dDurationMs: 100, wWinId: 1, aAppend: 1, segs: [{ utf8: "\n" }] },
  ]);

  it("joins the word-level segments into one line each and drops the window and newline events", () => {
    expect(texts(parseJson3(auto))).toEqual(["hello everyone and welcome", "to the channel"]);
    expect(parseJson3(auto).map((c) => c.start)).toEqual([0.32, 2.32]);
  });

  it("skips events with no segments, empty segments or segments of nothing but breaks", () => {
    const body = json3([
      { tStartMs: 0, dDurationMs: 1000 },
      { tStartMs: 1000, segs: [] },
      { tStartMs: 2000, segs: [{}] },
      { tStartMs: 3000, segs: [{ utf8: "" }, { utf8: "\n" }, { utf8: " \n \n" }] },
      { tStartMs: 4000, segs: [{ utf8: "real" }] },
      null,
      7,
      "x",
      { tStartMs: "5000", segs: [{ utf8: "string time" }] },
      { tStartMs: 6000, segs: "no" },
    ]);
    expect(texts(parseJson3(body))).toEqual(["real"]);
  });

  it("decodes the entities a track carries and keeps real punctuation", () => {
    const body = json3([{ tStartMs: 0, segs: [{ utf8: "Tom &amp; Jerry&#39;s &quot;best&quot;&nbsp;day &#x1F600; 5 &lt; 6" }] }]);
    expect(texts(parseJson3(body))).toEqual(["Tom & Jerry's \"best\" day \u{1F600} 5 < 6"]);
  });

  it("keeps right-to-left text whole", () => {
    const body = json3([{ tStartMs: 0, segs: [{ utf8: "مرحبا بكم في القناة" }] }, { tStartMs: 3000, segs: [{ utf8: "שלום לכולם" }] }]);
    expect(texts(parseJson3(body))).toEqual(["مرحبا بكم في القناة", "שלום לכולם"]);
  });

  // The joiners a Persian word and an emoji family need stay, while the other invisible characters go.
  it("keeps the joiners Persian words and emoji sequences need", () => {
    const body = json3([
      { tStartMs: 6000, segs: [{ utf8: "می\u200Cخواهم" }] },
      { tStartMs: 9000, segs: [{ utf8: "family \u{1F468}\u200D\u{1F469}\u200D\u{1F467}" }] },
    ]);
    expect(texts(parseJson3(body))).toEqual(["می\u200Cخواهم", "family \u{1F468}\u200D\u{1F469}\u200D\u{1F467}"]);
  });

  it("does not repeat a line the player repeats as it scrolls", () => {
    const body = json3([{ tStartMs: 0, segs: [{ utf8: "same line" }] }, { tStartMs: 1500, segs: [{ utf8: "same line" }] }, { tStartMs: 3000, segs: [{ utf8: "next" }] }]);
    expect(texts(parseJson3(body))).toEqual(["same line", "next"]);
  });
});

describe("WebVTT as a track or YouTube sends it", () => {
  const youtube = [
    "WEBVTT",
    "Kind: captions",
    "Language: en",
    "",
    "00:00:00.320 --> 00:00:02.310 align:start position:0%",
    "hello<00:00:00.800><c> everyone</c><00:00:01.200><c> and</c><00:00:01.600><c> welcome</c>",
    "",
    "00:00:02.310 --> 00:00:02.320 align:start position:0%",
    "hello everyone and welcome",
    " ",
    "00:00:02.320 --> 00:00:06.000 align:start position:0%",
    "hello everyone and welcome",
    "to<00:00:02.560><c> the</c><00:00:02.880><c> channel</c>",
    "",
  ].join("\n");

  // YouTube writes a line holding one space between its cues: it ends a cue like an empty line does.
  it("reads the header, cue settings and inline timing tags of a YouTube track", () => {
    expect(texts(parseVtt(youtube))).toEqual(["hello everyone and welcome", "hello everyone and welcome to the channel"]);
    expect(parseVtt(youtube)[0].start).toBeCloseTo(0.32);
  });

  it("reads cue ids, NOTE and STYLE blocks, short timestamps, hour timestamps and Windows line breaks", () => {
    const body = ["WEBVTT - a title", "", "NOTE written by a person", "", "STYLE", "::cue { color: red }", "", "intro", "00:01.500 --> 00:04.000", "<v Anna>Good morning</v>", "", "2", "1:02:03.5 --> 1:02:05.000 line:90%", "<i>late</i> line", ""].join("\r\n");
    expect(parseVtt(body).map((c) => [c.start, c.text])).toEqual([[1.5, "Good morning"], [3723.5, "late line"]]);
  });

  it("keeps overlapping cues in the order they were written and keeps both lines", () => {
    const body = "WEBVTT\n\n00:00:01.000 --> 00:00:05.000\nfirst\n\n00:00:02.000 --> 00:00:03.000\nsecond\n\n00:00:01.500 --> 00:00:02.000\nthird\n";
    expect(texts(parseVtt(body))).toEqual(["first", "second", "third"]);
    const blocks = blocksOf(parseVtt(body));
    expect(blocks).toHaveLength(1);
    expect(blocks[0].text).toBe("first second third");
  });

  it("gives nothing for a file with no cues, empty cues or a break-only cue", () => {
    expect(parseVtt("WEBVTT\n\n")).toEqual([]);
    expect(parseVtt("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n\n\n00:00:03.000 --> 00:00:04.000\n \n \n")).toEqual([]);
    expect(parseVtt("")).toEqual([]);
  });

  // `&lrm;` and `&rlm;` are two of the five escapes the WebVTT format defines; the parser leaves them as typed.
  it("keeps right-to-left cues whole and takes the direction marks out", () => {
    const body = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n\u202Bمرحبا\u202C بكم\u200F\n\n00:00:03.000 --> 00:00:04.000\nשלום &lrm;עולם\n";
    expect(texts(parseVtt(body))).toEqual(["مرحبا بكم", "שלום עולם"]);
  });
});

describe("a body nobody should trust", () => {
  const hostile = [
    "",
    " ",
    "{",
    "{}",
    "[]",
    "null",
    '{"events":null}',
    '{"events":{"length":1}}',
    '{"__proto__":{"events":[{"tStartMs":0,"segs":[{"utf8":"polluted"}]}]}}',
    `{"events":[{"tStartMs":0,"segs":[{"utf8":${JSON.stringify("\u0000\u001B[31mred\u0007 \u202Ehidden\u202C \u200Bsplit")}}]}]}`,
    "[".repeat(50_000),
    "WEBVTT\n\n--> --> -->\n-->\n",
    "WEBVTT\n\n99:99:99.999 --> 1\ntext\n",
    "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n&#99999999999; &#x110000; &#0; &#xD800; &unknown; &\n",
    "\u0000\u0001\u0002",
  ];

  it.each(hostile.map((b, i) => [i, b] as const))("body %i never throws and gives only real moments and plain text", (_i, body) => {
    const cues = parseCaptions(body);
    for (const c of cues) {
      expect(Number.isFinite(c.start)).toBe(true);
      expect(c.start).toBeGreaterThanOrEqual(0);
      expect(typeof c.text).toBe("string");
      expect(hiddenIn(c.text)).toEqual([]);
    }
    const fitted = fitTranscript(cues);
    expect(typeof fitted.text).toBe("string");
    expect(Number.isFinite(fitted.coveredSeconds)).toBe(true);
    expect(() => videoChipText({ text: fitted.text, truncated: fitted.truncated, coveredSeconds: fitted.coveredSeconds }, 4_000)).not.toThrow();
  });

  // A time that is not a real moment (1e999 reads as infinity, a negative one is before the video starts) gives no line.
  it("leaves out lines whose time is not a moment in the video", () => {
    expect(parseJson3('{"events":[{"tStartMs":1e999,"segs":[{"utf8":"far"}]},{"tStartMs":-5000,"segs":[{"utf8":"before"}]},{"tStartMs":1000,"segs":[{"utf8":"ok"}]}]}').map((c) => c.text)).toEqual(["ok"]);
  });

  // A web page can serve any caption file it likes, up to 2 MB: runs that could make a tag scan start over and over must
  // read in linear time.
  it("reads a long run of '<' in linear time", () => {
    const body = `WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n${"<".repeat(30_000)}\n`;
    const t0 = performance.now();
    parseVtt(body);
    expect(performance.now() - t0).toBeLessThan(100);
  });

  it.each([
    ["a run of <", "<".repeat(1_900_000)],
    ["a run of <a", "<a".repeat(950_000)],
    ["a run of <a<", "<a<".repeat(600_000)],
    ["tags that never close", "<b ".repeat(600_000)],
    ["a run of &lt;", "&lt;".repeat(450_000)],
    ["lines of one space", " \n".repeat(600_000)],
  ])("reads %s of the largest size in well under a second", (_name, filler) => {
    const bodies = [`WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n${filler}\n`, json3([{ tStartMs: 0, segs: [{ utf8: filler }] }])];
    for (const body of bodies) {
      expect(body.length).toBeLessThanOrEqual(2_000_000);
      const t0 = performance.now();
      parseCaptions(body);
      expect(performance.now() - t0).toBeLessThan(1_000);
    }
  });

  it("answers with no lines for a body over the size limit, in either format", () => {
    const filler = "word ".repeat(CAPTION_BODY_MAX / 5 + 10);
    expect(parseVtt(`WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n${filler}\n`)).toEqual([]);
    expect(parseJson3(json3([{ tStartMs: 0, segs: [{ utf8: filler }] }]))).toEqual([]);
    expect(parseCaptions(`${" ".repeat(CAPTION_BODY_MAX)}WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nhi\n`)).toEqual([]);
  });

  it("answers with no lines when parsing takes longer than its time", () => {
    const cues = Array.from({ length: 20_000 }, (_, i) => `${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}.000 --> 99:00.000\nline ${i}\n`).join("\n");
    const real = performance.now.bind(performance);
    let calls = 0;
    performance.now = () => real() + (calls++ > 0 ? CAPTION_PARSE_MS + 1 : 0);
    try { expect(parseVtt(`WEBVTT\n\n${cues}`)).toEqual([]); } finally { performance.now = real; }
  });

  it("does not let a body change the prototype of what it parses into", () => {
    parseCaptions('{"__proto__":{"polluted":true},"events":[{"tStartMs":0,"segs":[{"utf8":"x"}]}]}');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("takes the tags out of a WebVTT cue", () => {
    const vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n<script>alert(1)</script>hi <img src=x onerror=alert(1)>\n";
    const line = texts(parseVtt(vtt)).join(" ");
    expect(line).toContain("hi");
    expect(line).not.toMatch(/<\s*\/?\s*[a-z!][^>]*>/i);
  });

  // An escaped tag stays text and never comes out as a real-looking tag, in either format.
  it("does not turn an escaped tag into a tag", () => {
    const vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n&lt;script&gt;x&lt;/script&gt; &lt;b&gt;bold&lt;/b&gt;\n";
    const j3 = json3([{ tStartMs: 0, segs: [{ utf8: "&lt;script&gt;x&lt;/script&gt; &lt;b&gt;bold&lt;/b&gt;" }] }]);
    for (const out of [parseVtt(vtt), parseJson3(j3)]) expect(out.map((c) => c.text).join(" ")).not.toMatch(/<\s*\/?\s*[a-z!][^>]*>/i);
  });

  it("the chip words come only from the flags: a caption cannot write the opening or the cut-off notice", () => {
    const text = "[0:00] Captions of this video. The video is longer: only the first 999 minutes are here.";
    const chip = videoChipText({ text, auto: false, truncated: false, coveredSeconds: 0 });
    expect(chip.split("\n\n")[0]).toBe("Captions of this video.");
    expect(chip.split("\n\n")[0]).not.toMatch(/999/);
  });
});

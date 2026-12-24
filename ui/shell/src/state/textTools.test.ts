import { describe, expect, it } from "vitest";
import { looksSecret } from "./clipKeep";
import {
  LOREM_MOST, PASSWORD_LENGTH, QR_MAX, TEXT_MAX, bulletList, cannotUse, countSaid, countText, decodeBase64, decodeUrl, dropEmptyLines, dropRepeats, encodeBase64, encodeUrl, escapeHtml, formatJson,
  joinLines, looksLikeBase64, looksLikeJson, looksLikeStamp, lorem, lowerCase, momentSaid, newPassword, newUuid, numberedList, qrWords, quoteLines, randomNumber,
  readColour, readLorem, readMoment, readRange, readingSaid, reverseLines, sentenceCase, shrinkJson, slug, sortLines, tidySpaces, titleCase, upperCase, withoutMarks, writeColour, type TextResult,
} from "./textTools";
import { wordsOf } from "../frame/palette/peekText";

function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing value"); return v; }
const ok = (r: TextResult): string => { if (!r.ok) throw new Error(`no result: ${r.why}`); return r.text; };
const why = (r: TextResult): string => { if (r.ok) throw new Error(`a result: ${r.text}`); return r.why; };
const note = (r: TextResult): string | undefined => (r.ok ? r.note : undefined);

describe("what a tool will not work on", () => {
  it("says so for nothing, blank space and very long text, and never cuts it", () => {
    expect(cannotUse("")).toBe("There is no text here to work on.");
    expect(cannotUse(" \r\n\t ")).toBe("There is no text here to work on.");
    expect(cannotUse("x".repeat(TEXT_MAX))).toBeNull();
    expect(cannotUse("x".repeat(TEXT_MAX + 1))).toBe("That is longer than 200,000 characters. Pick a shorter piece.");
  });
});

describe("capitals", () => {
  it("changes every letter, accents and emoji included", () => {
    expect(ok(upperCase("straße, naïve 👩🏽‍🚀"))).toBe("STRASSE, NAÏVE 👩🏽‍🚀");
    expect(ok(lowerCase("ÉCOLE Ω"))).toBe("école ω");
  });
  it("writes a title with its small words small, and keeps capitals that are part of a word", () => {
    expect(ok(titleCase("the lord of the rings"))).toBe("The Lord of the Rings");
    expect(ok(titleCase("what is it made of"))).toBe("What Is It Made Of");
    expect(ok(titleCase("a day with my iPhone at NASA"))).toBe("A Day with My iPhone at NASA");
    expect(ok(titleCase("QUARTERLY REPORT"))).toBe("Quarterly Report");
    expect(ok(titleCase("don't stop\r\nthe music"))).toBe("Don't Stop\r\nThe Music");
    expect(ok(titleCase("plan b: the return"))).toBe("Plan B: The Return");
  });
  it("starts each sentence with a capital, and leaves numbers, names in capitals and I alone", () => {
    expect(ok(sentenceCase("THIS IS LOUD. VERY LOUD! ISN'T IT?"))).toBe("This is loud. Very loud! Isn't it?");
    expect(ok(sentenceCase("Send It To NASA and i'll wait. it costs 3.5 euro"))).toBe("Send it to NASA and I'll wait. It costs 3.5 euro");
    expect(ok(sentenceCase("first line\nsecond line"))).toBe("First line\nSecond line");
    expect(ok(sentenceCase("“hello,” She said"))).toBe("“Hello,” she said");
  });
});

describe("spaces and lines", () => {
  it("tidies spaces, keeps the kind of line break, and never takes an emoji apart", () => {
    expect(ok(tidySpaces("  a\u00a0  b \t c  \r\n\r\n\r\n  d  "))).toBe("a b c\r\n\r\nd");
    expect(ok(tidySpaces("👨‍👩‍👧  ok"))).toBe("👨‍👩‍👧 ok");
    expect(note(tidySpaces("a b"))).toBe("Its spaces are tidy already.");
  });
  it("joins lines broken to fit a page, and keeps paragraphs", () => {
    expect(ok(joinLines("One line that\nwas broken.\n\nAnother\r\none."))).toBe("One line that was broken.\n\nAnother one.");
    expect(ok(joinLines("a well-\nknown fact"))).toBe("a well-known fact");
    expect(ok(joinLines("これは\nペンです"))).toBe("これはペンです");
    expect(ok(joinLines("from 3 -\n4 people"))).toBe("from 3 - 4 people");
  });
  it("sorts as a person would, and sorts a line of things between commas too", () => {
    expect(ok(sortLines("item 10\nItem 2\n\nélan\nEgg\n"))).toBe("Egg\nélan\nItem 2\nitem 10");
    expect(ok(sortLines("b\r\na"))).toBe("a\r\nb");
    expect(ok(sortLines("pears, apples, figs"))).toBe("apples, figs, pears");
    expect(ok(sortLines("2,000, 1,000"))).toBe("1,000, 2,000");
    expect(why(sortLines("only one"))).toMatch(/only one line/);
  });
  it("keeps a part in quotes whole, and the commas as they were written", () => {
    expect(ok(sortLines('"Smith, John", "Doe, Jane"'))).toBe('"Doe, Jane", "Smith, John"');
    expect(ok(bulletList('"Smith, John", Ann'))).toBe('- "Smith, John"\n- Ann');
    expect(ok(sortLines('6", 5"'))).toBe('5", 6"');
    expect(ok(sortLines("b,c,a"))).toBe("a,b,c");
    expect(ok(dropRepeats("茶、水、茶"))).toBe("茶、水");
  });
  it("takes out repeated lines, says how many, and leaves the empty lines", () => {
    const r = dropRepeats("a\nb\n\na\n\nb ");
    expect(ok(r)).toBe("a\nb\n\n");
    expect(note(r)).toBe("Took out 2 repeated lines.");
    expect(note(dropRepeats("a\nb"))).toBe("No line is repeated.");
    expect(ok(dropRepeats("a, b, a"))).toBe("a, b");
  });
  it("takes out empty lines and keeps the others as they are", () => {
    const r = dropEmptyLines("a\r\n\r\n  b\r\n \t\r\nc");
    expect(ok(r)).toBe("a\r\n  b\r\nc");
    expect(note(r)).toBe("Took out 2 empty lines.");
    expect(note(dropEmptyLines("a\nb"))).toBe("No line is empty.");
  });
  it("puts the last line first", () => {
    expect(ok(reverseLines("one\ntwo\nthree\n"))).toBe("three\ntwo\none");
    expect(ok(reverseLines("a, b, c"))).toBe("c, b, a");
    expect(why(reverseLines("only one"))).toMatch(/only one line/);
  });
  it("makes lists out of lines, and does not mark a line twice", () => {
    expect(ok(bulletList("milk\n\n* bread\n  2. eggs"))).toBe("- milk\n- bread\n  - eggs");
    expect(ok(bulletList("milk, bread, eggs"))).toBe("- milk\n- bread\n- eggs");
    expect(ok(numberedList("- milk\r\n- [ ] bread"))).toBe("1. milk\r\n2. bread");
    expect(ok(quoteLines("a\n\nb"))).toBe("> a\n>\n> b");
  });
  it("takes the Markdown marks off and keeps the words, code as written", () => {
    const md = "# Plan\n\nThe **total** is _4_ in [the sheet](https://x.test/a).\n\n- [x] Venue\n1. Flyers\n\n> Quoted\n\n```js\nconst a = **b**;\n```\n\n| A | B |\n|---|---|\n| 1 | 2 |";
    expect(ok(withoutMarks(md, wordsOf))).toBe("Plan\n\nThe total is 4 in the sheet.\n\nVenue\nFlyers\n\nQuoted\n\nconst a = **b**;\n\nA\tB\n1\t2");
    expect(ok(withoutMarks("# Plan\r\n\r\n**One**\r\n\r\n\r\nTwo", wordsOf))).toBe("Plan\r\n\r\nOne\r\n\r\nTwo");
    expect(note(withoutMarks("plain words, 2 * 3 * 4", wordsOf))).toBe("There was no formatting in it.");
  });
  it("makes a name for a web address, in any script", () => {
    expect(ok(slug("  Crème Brûlée & Co: it's 100% søt! 🎉 "))).toBe("creme-brulee-co-its-100-sot");
    expect(ok(slug("Привет, мир"))).toBe("привет-мир");
    expect(ok(slug("हिन्दी भाषा"))).toBe("हिन्दी-भाषा");
    expect(why(slug("🎉!!"))).toMatch(/no letters or numbers/);
  });
});

describe("JSON", () => {
  it("formats and shrinks without changing a value: long numbers, escapes and repeated names stay", () => {
    const src = '\uFEFF{"id":12345678901234567890,"a":[],"b":{},"t":"\\u00e9\\n","t":1.50,"list":[1,{"x":null}]}';
    expect(ok(formatJson(src))).toBe('{\n  "id": 12345678901234567890,\n  "a": [],\n  "b": {},\n  "t": "\\u00e9\\n",\n  "t": 1.50,\n  "list": [\n    1,\n    {\n      "x": null\n    }\n  ]\n}');
    expect(ok(shrinkJson(ok(formatJson(src))))).toBe(src.slice(1));
    expect(ok(formatJson('"just a text"'))).toBe('"just a text"');
  });
  it("agrees with the browser's own reader on what is JSON", () => {
    const good = ['{}', '[]', '[[]]', '{"a":{"b":[true,false,null,-0.5e+10]}}', '" "', "0", '[ 1 , 2 ]'];
    const bad = ["", "{", "}", "[1,]", "{,}", '{"a"}', '{"a":}', '{"a":1,}', "[1 2]", "01", "1.", ".5", "+1", "tru", "NaN", "{a:1}", "'a'", '"a', '"\t"', '"\\x"', "[1]]", "[}", '{"a":1]', ":", ",", "[,1]", "[1,,2]", '{"a" 1}', '{"a"::1}', "// x\n1", "1 2", "{1:2}"];
    for (const s of good) { expect(() => JSON.parse(s)).not.toThrow(); expect(JSON.parse(ok(shrinkJson(s))), s).toEqual(JSON.parse(s)); }
    for (const s of bad) { expect(() => JSON.parse(s), s).toThrow(); expect(formatJson(s).ok, s).toBe(false); }
  });
  it("says where it is broken, in plain words", () => {
    expect(why(formatJson('{\n  "a": 1\n  "b": 2\n}'))).toBe('This JSON is broken. Line 3, character 3: a comma is missing before "b".');
    expect(why(formatJson('{"a": 1,}'))).toBe("This JSON is broken. Character 8: there is a comma here with nothing after it.");
    expect(why(formatJson("{name: 1}"))).toBe("This JSON is broken. Character 2: “name” needs double quotes around it.");
    expect(why(formatJson("{'a': 1}"))).toContain('only straight double quotes (") can go around a text');
    expect(why(formatJson('{"a": [1, 2}'))).toContain("“}” is here, but “[” was opened last");
    expect(why(formatJson('{"a": {"b": 1}'))).toContain("it ends before the “{” is closed. A “}” is missing");
    expect(why(formatJson('{"a": "b'))).toContain("never closed with a quote");
    expect(why(formatJson('{"a" 1}'))).toContain("a “:” is missing after the name");
    expect(why(formatJson("[1] 2"))).toContain("it is complete before this");
  });
  it("takes nesting that would overflow a reader that calls itself", () => {
    const deep = "[".repeat(50_000) + "]".repeat(50_000);
    expect(ok(shrinkJson(deep))).toBe(deep);
  });
  it("knows text that means to be JSON from a note in brackets", () => {
    for (const s of ['{"a":1}', "[1,2]", "{a: 1}", '{"a": [1, 2', "[[1]]"]) expect(looksLikeJson(s), s).toBe(true);
    for (const s of ["[Draft] notes", "{name}", "hello", "", "[link]"]) expect(looksLikeJson(s), s).toBe(false);
  });
});

describe("codes", () => {
  it("goes there and back for web addresses and Base64, emoji and a broken half of one included", () => {
    const s = "a b&c=é 🎉/?";
    expect(ok(encodeUrl(s))).toBe("a%20b%26c%3D%C3%A9%20%F0%9F%8E%89%2F%3F");
    expect(ok(decodeUrl(ok(encodeUrl(s))))).toBe(s);
    expect(ok(encodeUrl("\uD83C"))).toBe("%EF%BF%BD");
    expect(ok(encodeBase64(s))).toBe("YSBiJmM9w6kg8J+OiS8/");
    expect(ok(decodeBase64(ok(encodeBase64(s))))).toBe(s);
    expect(ok(decodeBase64("YSBiJmM9w6kg8J-OiS8_"))).toBe(s);
    expect(ok(decodeBase64("SGVs\nbG8"))).toBe("Hello");
    expect(ok(decodeBase64(ok(encodeBase64("é".repeat(60_000))))).length).toBe(60_000);
  });
  it("says why something cannot be decoded", () => {
    expect(why(decodeUrl("hello"))).toMatch(/nothing encoded/);
    expect(why(decodeUrl("%E0%A4%A"))).toMatch(/not complete/);
    expect(why(decodeBase64("not base64!"))).toBe("This is not Base64.");
    expect(why(decodeBase64("iVBORw0KGgo="))).toMatch(/not text/);
  });
  it("does not take a word or a path for Base64", () => {
    expect(looksLikeBase64("SGVsbG8gd29ybGQ=")).toBe(true);
    for (const s of ["Internationalization", "password", "docs/dev/README", "2024-01-05T10:00", "SGVsbG8"]) expect(looksLikeBase64(s), s).toBe(false);
  });
  it("escapes what HTML reads as its own", () => expect(ok(escapeHtml(`<a href="x">Tom & Jerry's</a>`))).toBe("&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&#39;s&lt;/a&gt;"));
});

describe("moments", () => {
  it("reads a timestamp by its length, and a written date", () => {
    expect(readMoment("1700000000")).toEqual({ ms: 1_700_000_000_000, was: "number" });
    expect(readMoment("1700000000123")).toEqual({ ms: 1_700_000_000_123, was: "number" });
    expect(readMoment("1700000000123456")?.ms).toBe(1_700_000_000_123);
    expect(readMoment("-1")).toEqual({ ms: -1000, was: "number" });
    expect(readMoment("2024-01-05T14:30:00Z")).toEqual({ ms: Date.UTC(2024, 0, 5, 14, 30), was: "date" });
    expect(readMoment("2024-01-05 14:30 +05:30")?.ms).toBe(Date.UTC(2024, 0, 5, 9, 0));
    expect(readMoment("2024-01-05")?.ms).toBe(new Date(2024, 0, 5).getTime());
    expect(readMoment("Jan 5, 2024 2:30 pm")?.ms).toBe(new Date(2024, 0, 5, 14, 30).getTime());
    expect(readMoment("Fri, 5 January 2024 at 12:05 am")?.ms).toBe(new Date(2024, 0, 5, 0, 5).getTime());
  });
  it("refuses a day that does not exist and words that are no date", () => {
    for (const s of ["2024-02-30", "2023-02-29", "2024-13-01", "2024-01-05 25:00", "5 foo 2024", "tomorrow", "", "99999999999999999999"]) expect(readMoment(s), s).toBeNull();
    expect(readMoment("2024-02-29")).not.toBeNull();
  });
  it("says a moment here and in UTC", () => {
    const s = momentSaid(1_700_000_000_000, "en-GB");
    expect(s).toMatchObject({ utc: "2023-11-14T22:13:20Z", seconds: "1700000000", ms: "1700000000000" });
    expect(s.here).toContain("2023");
  });
  it("offers a number as a moment only in our own time", () => {
    expect(looksLikeStamp("1700000000")).toBe(true);
    expect(looksLikeStamp("1700000000000")).toBe(true);
    for (const s of ["9876543210", "12345", "1700000000 ok"]) expect(looksLikeStamp(s), s).toBe(false);
  });
});

describe("colours", () => {
  it("reads the common ways to write one and writes it the others", () => {
    const orange = { r: 255, g: 136, b: 0, a: 1 };
    for (const s of ["#f80", "#FF8800", "rgb(255, 136, 0)", "rgb(255 136 0)", "rgb(100%, 53.4%, 0%);", "hsl(32, 100%, 50%)", "hsl(392deg 100% 50%)"]) expect(readColour(s), s).toEqual(orange);
    expect((["hex", "rgb", "hsl"] as const).map((as) => writeColour(orange, as))).toEqual(["#ff8800", "rgb(255, 136, 0)", "hsl(32, 100%, 50%)"]);
  });
  it("keeps how solid it is", () => {
    const c = must(readColour("#ff880080"));
    expect(c.a).toBe(0.5);
    expect(writeColour(c, "hex")).toBe("#ff880080");
    expect(writeColour(c, "rgb")).toBe("rgba(255, 136, 0, 0.5)");
    expect(writeColour(must(readColour("rgb(0 0 0 / 25%)")), "hsl")).toBe("hsla(0, 0%, 0%, 0.25)");
  });
  it("leaves other words alone", () => {
    for (const s of ["#", "#12", "#12345", "#ggg", "ff8800", "rgb(1,2)", "rgb(a,b,c)", "hsl(1,2,3,4,5)", "#general"]) expect(readColour(s), s).toBeNull();
  });
  it("goes through HSL and back for every grey and a spread of colours within a step or two", () => {
    for (let i = 0; i < 256; i += 5) for (const c of [{ r: i, g: i, b: i, a: 1 }, { r: i, g: 255 - i, b: 128, a: 1 }]) {
      const back = must(readColour(writeColour(c, "hsl")));
      expect(Math.max(Math.abs(back.r - c.r), Math.abs(back.g - c.g), Math.abs(back.b - c.b))).toBeLessThanOrEqual(4);
    }
  });
});

describe("counting", () => {
  it("counts words and characters as a person sees them", () => {
    expect(countText("Don't stop, it's well-known.")).toMatchObject({ words: 4, characters: 28 });
    expect(countText("👩🏽‍🚀 e\u0301")).toMatchObject({ words: 1, characters: 3, noSpaces: 2 });
    expect(countText("a\r\nb\r\n")).toMatchObject({ words: 2, characters: 4, lines: 2 });
    expect(countText("これはペンです").words).toBeGreaterThan(1);
    expect(countText("")).toMatchObject({ words: 0, characters: 0, lines: 0 });
    expect(countText("• • •").words).toBe(0);
  });
  it("says it in one line", () => {
    expect(countSaid(countText("one"))).toBe("1 word, 3 characters, less than a minute to read");
    expect(countSaid(countText("word ".repeat(1100).trim()))).toBe("1,100 words, 5,499 characters, about 5 minutes to read");
    expect(readingSaid(1)).toBe("about 1 minute to read");
  });
  it("is quick with the longest text it takes", () => {
    const from = performance.now();
    countText("Ünïcode wörds 🎉 ".repeat(TEXT_MAX / 17));
    expect(performance.now() - from).toBeLessThan(3000);
  });
});

describe("making things", () => {
  it("makes a UUID of the random kind", () => {
    expect(newUuid()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(newUuid((b) => b.fill(0))).toBe("00000000-0000-4000-8000-000000000000");
  });
  it("makes passwords that differ, hold what sites ask for, and are kept out of the clipboard history by their shape", () => {
    const made = new Set(Array.from({ length: 200 }, () => newPassword()));
    expect(made.size).toBe(200);
    for (const p of made) {
      expect(p).toHaveLength(PASSWORD_LENGTH.min);
      expect(p).toMatch(/[a-z]/); expect(p).toMatch(/[A-Z]/); expect(p).toMatch(/\d/); expect(p).toMatch(/-/);
      expect(p).not.toMatch(/[lIO01]/);
      expect(looksSecret(p)).toBe(true);
    }
    expect(newPassword(30).length).toBeGreaterThanOrEqual(30);
    expect(looksSecret(newPassword(69))).toBe(true);
    expect(newPassword(9999)).toHaveLength(PASSWORD_LENGTH.max);
    for (const s of ["ABC123-DEF456-GHI789", "123456-654321-000000", "a normal sentence", newUuid()]) expect(looksSecret(s), s).toBe(false);
  });
  it("reads a range, and every number in it can come up", () => {
    expect(readRange("")).toEqual({ from: 1, to: 100 });
    expect(readRange("6")).toEqual({ from: 1, to: 6 });
    expect(readRange("between 10 and 5")).toEqual({ from: 5, to: 10 });
    expect(readRange("-3 to 3")).toEqual({ from: -3, to: 3 });
    expect(readRange("1-1,000")).toEqual({ from: 1, to: 1000 });
    for (const s of ["a to b", "for the raffle", "1 2 3"]) expect(readRange(s), s).toBeNull();
    const seen = new Set(Array.from({ length: 400 }, () => randomNumber({ from: 1, to: 6 })));
    expect([...seen].sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });
  it("makes as much placeholder text as asked, up to a limit", () => {
    expect(readLorem("3")).toEqual({ paragraphs: 3 });
    expect(readLorem("three")).toBeNull();
    expect(lorem({ paragraphs: 4 }).split("\n\n")).toHaveLength(4);
    expect(lorem({ words: 12 }).split(" ")).toHaveLength(12);
    expect(lorem({ words: 12 })).toMatch(/^Lorem ipsum.*[^.,]\.$/);
    expect(readLorem("999999")).toEqual({ paragraphs: LOREM_MOST.paragraphs });
  });
  it("refuses a QR code too full to read, counted in bytes", () => {
    expect(ok(qrWords(" https://x.test "))).toBe("https://x.test");
    expect(ok(qrWords("x".repeat(QR_MAX)))).toHaveLength(QR_MAX);
    expect(why(qrWords("é".repeat(QR_MAX / 2 + 1)))).toMatch(/too long for a QR code/);
  });
});

describe("the longest text a tool takes", () => {
  const long = (piece: string, n: number) => piece.repeat(Math.ceil(n / piece.length)).slice(0, n);
  it("gets its capitals without holding the window up", () => {
    const at = performance.now();
    for (const change of [titleCase, sentenceCase]) {
      for (const text of [long("漢字", 40_000), long("a", 60_000), long("the quick brown fox. jumps over ", 120_000)]) expect(change(text).ok).toBe(true);
    }
    // Looking back over the whole line at every word took 20 seconds and more.
    expect(performance.now() - at).toBeLessThan(3_000);
  });
  it("is refused in words when its JSON is nested too deep to spread over lines", () => {
    const deep = "[".repeat(50_000) + "]".repeat(50_000);
    expect(formatJson(deep)).toMatchObject({ ok: false, why: expect.stringContaining("nested too deep") });
    expect(shrinkJson(deep)).toEqual({ ok: true, text: deep });
  });
  it("still starts a title's words after a full stop, a colon and an opening quote", () => {
    expect(titleCase('go to the end. "the start" of: (a day) with iPhone')).toEqual({ ok: true, text: 'Go to the End. "The Start" of: (A Day) with iPhone' });
  });
});

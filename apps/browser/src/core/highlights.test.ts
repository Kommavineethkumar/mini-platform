// Gathered highlights (Labs): the pure rules. What a page is, how a selection becomes parts, how highlights replace each other,
// stay inside their limits, find their passage again in a changed article, and split a block into runs for drawing.
import { describe, expect, it } from "vitest";
import {
  LIMITS, NOTE_MARKS, NOTES_TAG, addHighlight, ago, cleanSource, colorForKey, anchorAll, anchorPart, articleTerms, clearPage, echoesFor, forNotes, gatheredMarkdown, gatheredPages,
  highlightMarkdown, highlightsFor, inReadingOrder, marksByBlock, pageKey, partsFrom, quoteOf, readStore, readingMarkdown, recolor,
  removeHighlight, runsOf, setNote, termsOf, trim,
  type Highlight, type HighlightStore,
} from "./highlights";

const blocks = [
  { text: "I went to the woods because I wished to live deliberately." },
  { text: "Our life is frittered away by detail. Simplify, simplify." },
  { text: "Time is but the stream I go a-fishing in." },
];
const page = { url: "https://example.com/walden?ch=2#where", title: "Walden" };
const part = (block: number, start: number, end: number) => ({ block, start, end, text: blocks[block]!.text.slice(start, end) });
const hl = (id: string, parts: ReturnType<typeof part>[], color: Highlight["color"] = "yellow"): Highlight => ({ id, color, parts, at: 1 });

describe("pageKey", () => {
  it("is the address without its fragment, only for web pages", () => {
    expect(pageKey("https://example.com/walden?ch=2#where")).toBe("https://example.com/walden?ch=2");
    expect(pageKey("https://example.com/walden?ch=2")).toBe(pageKey("https://example.com/walden?ch=2#other"));
    expect(pageKey("mini://history")).toBeNull();
    expect(pageKey("file:///etc/passwd")).toBeNull();
    expect(pageKey("not a url")).toBeNull();
  });
});

describe("partsFrom", () => {
  it("keeps what is inside the blocks, trims spaces at the ends, and carries the text", () => {
    expect(partsFrom(blocks, [{ block: 1, start: 0, end: 38 }])).toEqual([{ block: 1, start: 0, end: 37, text: "Our life is frittered away by detail." }]);
  });
  it("spans blocks, one part each, and clamps offsets", () => {
    const p = partsFrom(blocks, [{ block: 0, start: 40, end: 999 }, { block: 1, start: -4, end: 8 }])!;
    expect(p.map((x) => x.text)).toEqual(["live deliberately.", "Our life"]);
  });
  it("answers null for nothing, only spaces, or a block that is not there", () => {
    expect(partsFrom(blocks, [])).toBeNull();
    expect(partsFrom([{ text: "a   b" }], [{ block: 0, start: 1, end: 4 }])).toBeNull();
    expect(partsFrom(blocks, [{ block: 9, start: 0, end: 3 }])).toBeNull();
  });
  it("cuts a very long passage at the quote limit", () => {
    const long = [{ text: "x".repeat(LIMITS.quote + 500) }];
    expect(partsFrom(long, [{ block: 0, start: 0, end: LIMITS.quote + 500 }])![0]!.text.length).toBe(LIMITS.quote);
  });
});

describe("adding, changing and removing", () => {
  it("files highlights by page and keeps them in reading order", () => {
    let s: HighlightStore = {};
    s = addHighlight(s, page, hl("b", [part(1, 0, 8)]), 10)!;
    s = addHighlight(s, page, hl("a", [part(0, 0, 6)]), 11)!;
    expect(Object.keys(s)).toEqual(["https://example.com/walden?ch=2"]);
    expect(highlightsFor(s, "https://example.com/walden?ch=2#later").map((h) => h.id)).toEqual(["a", "b"]);
    expect(s["https://example.com/walden?ch=2"]!.updatedAt).toBe(11);
  });

  it("a new mark over an old one replaces it instead of stacking", () => {
    let s = addHighlight({}, page, hl("old", [part(1, 0, 20)]))!;
    s = addHighlight(s, page, hl("new", [part(1, 10, 30)], "pink"))!;
    expect(highlightsFor(s, page.url).map((h) => [h.id, h.color])).toEqual([["new", "pink"]]);
    s = addHighlight(s, page, hl("apart", [part(2, 0, 4)]))!;
    expect(highlightsFor(s, page.url)).toHaveLength(2);
  });

  it("refuses a page that is not on the web or already full", () => {
    expect(addHighlight({}, { url: "mini://newtab", title: "" }, hl("a", [part(0, 0, 4)]))).toBeNull();
    let s: HighlightStore = {};
    for (let i = 0; i < LIMITS.perPage; i++) s = addHighlight(s, page, { id: `h${i}`, color: "blue", parts: [{ block: i + 10, start: 0, end: 1, text: "x" }], at: 0 })!;
    expect(addHighlight(s, page, hl("one-more", [part(0, 0, 4)]))).toBeNull();
  });

  it("recolours, removes, and forgets a page left empty", () => {
    let s = addHighlight({}, page, hl("a", [part(0, 0, 6)]))!;
    s = addHighlight(s, page, hl("b", [part(1, 0, 8)]))!;
    s = recolor(s, page.url, "a", "green");
    expect(highlightsFor(s, page.url)[0]!.color).toBe("green");
    expect(recolor(s, page.url, "nope", "pink")).toBe(s);
    s = removeHighlight(s, page.url, "a");
    expect(highlightsFor(s, page.url).map((h) => h.id)).toEqual(["b"]);
    s = removeHighlight(s, page.url, "b");
    expect(s).toEqual({});
    expect(clearPage(addHighlight({}, page, hl("a", [part(0, 0, 6)]))!, page.url)).toEqual({});
  });
});

describe("limits and reading what was saved", () => {
  it("drops the pages touched longest ago first", () => {
    const s: HighlightStore = {};
    for (let i = 0; i < 5; i++) s[`https://e.com/${i}`] = { url: `https://e.com/${i}`, title: "", items: [hl(`h${i}`, [part(0, 0, 4)])], updatedAt: i };
    expect(Object.keys(trim(s, { ...LIMITS, pages: 2 })).sort()).toEqual(["https://e.com/3", "https://e.com/4"]);
    expect(Object.keys(trim(s, { ...LIMITS, totalChars: 8 })).sort()).toEqual(["https://e.com/3", "https://e.com/4"]);
  });

  it("reads a corrupt or tampered value as no highlights and drops bad entries", () => {
    expect(readStore(undefined)).toEqual({});
    expect(readStore("x")).toEqual({});
    expect(readStore([1, 2])).toEqual({});
    const good = addHighlight({}, page, hl("a", [part(0, 0, 6)]))!;
    const key = pageKey(page.url)!;
    expect(readStore(JSON.parse(JSON.stringify(good)))).toEqual(good);
    const bad = {
      [key]: { ...good[key], items: [...good[key]!.items, { id: "x", color: "purple", parts: [part(0, 0, 3)] }, { id: "y", color: "blue", parts: [{ block: 0, start: 0, end: 3, text: "too long" }] }] },
      "https://other.example/": { url: "https://elsewhere.example/", title: "", items: good[key]!.items, updatedAt: 0 },
      "mini://history": { url: "mini://history", title: "", items: good[key]!.items, updatedAt: 0 },
    };
    expect(readStore(bad)).toEqual(good);
  });
});

describe("finding a passage again", () => {
  it("keeps a part where it was when the text still matches", () => {
    const p = part(1, 0, 8);
    expect(anchorPart(blocks, p)).toBe(p);
  });
  it("follows the words when the article moved them, nearest first", () => {
    const changed = [{ text: "A new opening paragraph." }, ...blocks];
    expect(anchorPart(changed, part(1, 0, 8))).toEqual({ block: 2, start: 0, end: 8, text: "Our life" });
    const edited = [blocks[0]!, { text: "Indeed, our life is frittered away by detail. Our life again." }, blocks[2]!];
    expect(anchorPart(edited, { block: 1, start: 0, end: 8, text: "Our life" })).toEqual({ block: 1, start: 46, end: 54, text: "Our life" });
  });
  it("says a highlight is lost when its words are gone", () => {
    const [a] = anchorAll([{ text: "Nothing alike." }], [hl("a", [part(1, 0, 8)])]);
    expect(a!.found).toBe(false);
    expect(a!.parts).toEqual([]);
  });
});

describe("drawing", () => {
  it("splits a block into plain and marked runs", () => {
    expect(runsOf("abcdefghij", [{ start: 2, end: 4, id: "a", color: "yellow" }, { start: 6, end: 10, id: "b", color: "blue" }])).toEqual([
      { text: "ab" }, { text: "cd", id: "a", color: "yellow" }, { text: "ef" }, { text: "ghij", id: "b", color: "blue" },
    ]);
    expect(runsOf("abc", [])).toEqual([{ text: "abc" }]);
    expect(runsOf("", [])).toEqual([{ text: "" }]);
  });
  it("lets the earlier mark win where two overlap", () => {
    expect(runsOf("abcdef", [{ start: 3, end: 6, id: "b", color: "blue" }, { start: 1, end: 4, id: "a", color: "pink" }])).toEqual([
      { text: "a" }, { text: "bcd", id: "a", color: "pink" }, { text: "ef", id: "b", color: "blue" },
    ]);
  });
  it("groups the marks of an article by block", () => {
    const m = marksByBlock(anchorAll(blocks, [hl("a", [part(0, 40, 58), part(1, 0, 8)], "green")]));
    expect([...m.keys()]).toEqual([0, 1]);
    expect(m.get(1)).toEqual([{ start: 0, end: 8, id: "a", color: "green" }]);
  });
});

describe("text for copying and for Notes", () => {
  it("quotes each highlight, its blocks as paragraphs, in reading order", () => {
    const a = hl("a", [part(0, 40, 58), part(1, 0, 8)]);
    const b = hl("b", [part(2, 0, 4)]);
    expect(quoteOf(a)).toBe("live deliberately.\n\nOur life");
    expect(highlightMarkdown(a)).toBe("> live deliberately.\n>\n> Our life");
    expect(gatheredMarkdown([b, a])).toBe("> live deliberately.\n>\n> Our life\n\n> Time");
    expect(inReadingOrder([b, a]).map((h) => h.id)).toEqual(["a", "b"]);
  });
});

/** The value, or a failed test when it is missing. */
const must = <T>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };

describe("a thought beside a highlight", () => {
  it("is written, changed and cleared, trimmed and kept inside its limit", () => {
    let s = must(addHighlight({}, page, hl("a", [part(0, 0, 6)]), 1));
    s = setNote(s, page.url, "a", "  Thoreau on attention. #walden  ", 5);
    expect(highlightsFor(s, page.url)[0]?.note).toBe("Thoreau on attention. #walden");
    expect(s[must(pageKey(page.url))]?.updatedAt).toBe(5);
    expect(setNote(s, page.url, "a", "Thoreau on attention. #walden")).toBe(s);
    expect(setNote(s, page.url, "missing", "x")).toBe(s);
    s = setNote(s, page.url, "a", "x".repeat(LIMITS.note + 50));
    expect(highlightsFor(s, page.url)[0]?.note).toHaveLength(LIMITS.note);
    s = setNote(s, page.url, "a", "   ");
    expect("note" in highlightsFor(s, page.url)[0]).toBe(false);
  });

  it("moves to the new mark when a passage is marked again, so nothing written is lost", () => {
    let s = must(addHighlight({}, page, { ...hl("old", [part(1, 0, 20)]), note: "First thought" }));
    s = must(addHighlight(s, page, { ...hl("other", [part(1, 25, 37)]), note: "Second" }));
    s = must(addHighlight(s, page, hl("new", [part(1, 10, 30)], "pink")));
    expect(highlightsFor(s, page.url).map((h) => [h.id, h.note])).toEqual([["new", "First thought\nSecond"]]);
  });

  it("is read back from what was saved, and a bad one is dropped without losing the highlight", () => {
    const good = setNote(must(addHighlight({}, page, hl("a", [part(0, 0, 6)]))), page.url, "a", "kept");
    expect(readStore(JSON.parse(JSON.stringify(good)))).toEqual(good);
    const key = must(pageKey(page.url));
    const odd = { [key]: { ...good[key], items: [{ ...good[key]?.items[0], note: 42 }] } };
    expect(readStore(odd)[key]?.items[0]).toEqual(hl("a", [part(0, 0, 6)]));
  });

  it("goes under its quote when copied or sent, and Notes gets the highlights tag", () => {
    const a = { ...hl("a", [part(0, 40, 58)]), note: "The point of the book." };
    expect(highlightMarkdown(a)).toBe("> live deliberately.\n\nThe point of the book.");
    expect(forNotes(gatheredMarkdown([a]))).toBe(`> live deliberately.\n\nThe point of the book.\n\n${NOTES_TAG}`);
  });

  it("marks each passage's colour at the start of its quote only in a note, for Stream to draw", () => {
    const a = { ...hl("a", [part(0, 40, 58)]), color: "pink" as const, note: "The point." };
    const b = { ...hl("b", [part(0, 0, 8), part(2, 0, 4)]), color: "blue" as const };
    expect(highlightMarkdown(a, { marks: true })).toBe(`> ${NOTE_MARKS.pink} live deliberately.\n\nThe point.`);
    expect(gatheredMarkdown([a, b], { marks: true })).toBe(`> ${NOTE_MARKS.blue} ${quoteOf(b).split("\n")[0]}\n>\n> ${quoteOf(b).split("\n").pop()}\n\n> ${NOTE_MARKS.pink} live deliberately.\n\nThe point.`);
    expect(gatheredMarkdown([a])).not.toContain(NOTE_MARKS.pink);
    expect(readingMarkdown([{ url: "https://a.example/x", title: "X", items: [a] }], Infinity, { marks: true }).text).toBe(`## X\nhttps://a.example/x\n\n> ${NOTE_MARKS.pink} live deliberately.\n\nThe point.`);
    expect(Object.values(NOTE_MARKS)).toEqual(["\u{1F7E1}", "\u{1F535}", "\u{1FA77}", "\u{1F7E2}"]);
  });

  it("counts toward the space the store may use", () => {
    const s: HighlightStore = {};
    for (let i = 0; i < 2; i++) s[`https://e.com/${i}`] = { url: `https://e.com/${i}`, title: "", items: [{ ...hl(`h${i}`, [part(0, 0, 4)]), note: "x".repeat(10) }], updatedAt: i };
    expect(Object.keys(trim(s, { ...LIMITS, totalChars: 20 }))).toEqual(["https://e.com/1"]);
  });
});

const article = (title: string, text: string) => ({ title, blocks: text.split("\n").map((t) => ({ text: t })) });
const keep = (s: HighlightStore, url: string, title: string, id: string, text: string, at = 1, note?: string): HighlightStore =>
  must(addHighlight(s, { url, title }, { id, color: "yellow", parts: [{ block: at, start: 0, end: text.length, text }], at, ...(note ? { note } : {}) }, at));

describe("gathering across pages", () => {
  const store = (() => {
    let s: HighlightStore = {};
    s = keep(s, "https://a.example/ring", "Ring buffers", "r1", "A ring buffer never allocates after start.", 10, "Use for the audit queue #queue");
    s = keep(s, "https://b.example/walden", "Walden", "w1", "Simplify, simplify.", 20);
    s = keep(s, "https://b.example/walden", "Walden", "w2", "Time is but the stream I go a-fishing in.", 21);
    return s;
  })();

  it("lists every page, the one marked most recently first, its highlights in reading order", () => {
    const pages = gatheredPages(store);
    expect(pages.map((p) => p.title)).toEqual(["Walden", "Ring buffers"]);
    expect(pages[0]?.items.map((h) => h.id)).toEqual(["w1", "w2"].sort());
  });

  it("searches passages, thoughts, #tags, titles and sites, every word", () => {
    expect(gatheredPages(store, "stream").flatMap((p) => p.items.map((h) => h.id))).toEqual(["w2"]);
    expect(gatheredPages(store, "#queue").flatMap((p) => p.items.map((h) => h.id))).toEqual(["r1"]);
    expect(gatheredPages(store, "walden time").flatMap((p) => p.items.map((h) => h.id))).toEqual(["w2"]);
    expect(gatheredPages(store, "a.example").map((p) => p.title)).toEqual(["Ring buffers"]);
    expect(gatheredPages(store, "nothing like this")).toEqual([]);
  });

  it("puts several pages together with each page's title and address, and stops before a limit", () => {
    const pages = gatheredPages(store);
    const all = readingMarkdown(pages);
    expect(all.count).toBe(3);
    expect(all.text).toContain("## Walden\nhttps://b.example/walden\n\n> ");
    expect(all.text).toContain("## Ring buffers\nhttps://a.example/ring\n\n> A ring buffer never allocates after start.\n\nUse for the audit queue #queue");
    const cut = readingMarkdown(pages, 90);
    expect(cut.count).toBeLessThan(3);
    expect(cut.cut).toBe(3 - cut.count);
    expect(cut.text.length).toBeLessThanOrEqual(90);
  });

  it("says how long ago in plain words", () => {
    const now = 10 * 86_400_000;
    expect(ago(now - 20_000, now)).toBe("just now");
    expect(ago(now - 5 * 60_000, now)).toBe("5 min ago");
    expect(ago(now - 3 * 3_600_000, now)).toBe("3 h ago");
    expect(ago(now - 30 * 3_600_000, now)).toBe("yesterday");
    expect(ago(now - 4 * 86_400_000, now)).toBe("4 days ago");
  });
});

describe("echoes from your other reading", () => {
  it("reads the words that can tie two passages, without common ones, plurals folded", () => {
    expect([...termsOf("The buffers were full, and there is nothing to allocate. Queues! 2024").keys()]).toEqual(["buffer", "full", "allocate", "queue"]);
    expect([...termsOf("Libraries and policies").keys()]).toEqual(["library", "policy"]);
  });

  const reading = (() => {
    let s: HighlightStore = {};
    s = keep(s, "https://a.example/ring", "Ring buffers", "r1", "A ring buffer never allocates once it starts, so latency stays flat.", 10);
    s = keep(s, "https://a.example/ring", "Ring buffers", "r2", "Back pressure tells the writer to slow down when the buffer fills.", 11);
    s = keep(s, "https://a.example/ring", "Ring buffers", "r3", "Ring buffers trade memory for predictable latency.", 12);
    s = keep(s, "https://b.example/walden", "Walden", "w1", "Simplify, simplify.", 20);
    s = keep(s, "https://c.example/garden", "Gardening", "g1", "Tomatoes like warm soil and steady water.", 30);
    return s;
  })();
  const queueArticle = article("Designing a durable audit queue", [
    "An audit queue has to absorb bursts without losing writes.",
    "A ring buffer in front of the disk keeps latency flat, and back pressure stops the writer when the buffer is full.",
    "The buffer is sized for the largest burst we expect.",
  ].join("\n"));

  it("brings back highlights from other pages that share uncommon words with the article, and says which", () => {
    const echoes = echoesFor(reading, "https://news.example/queue", articleTerms(queueArticle));
    expect(echoes.length).toBe(2);
    expect(echoes.every((e) => e.url === "https://a.example/ring")).toBe(true);
    expect(echoes[0]?.shared).toContain("buffer");
    expect(echoes.flatMap((e) => e.shared).every((w) => queueArticle.blocks.some((b) => b.text.toLowerCase().includes(w)))).toBe(true);
  });

  it("never echoes the page you are reading, nor passages that share only a word in passing", () => {
    expect(echoesFor(reading, "https://a.example/ring#top", articleTerms(queueArticle))).toEqual([]);
    expect(echoesFor(reading, "https://news.example/soup", articleTerms(article("Soup", "Warm soup on a cold day.")))).toEqual([]);
    expect(echoesFor({}, "https://news.example/queue", articleTerms(queueArticle))).toEqual([]);
  });

  it("takes at most two from one page and keeps to the limit", () => {
    expect(echoesFor(reading, "https://news.example/queue", articleTerms(queueArticle), 1)).toHaveLength(1);
    let s = reading;
    s = keep(s, "https://d.example/disk", "Disks", "d1", "Writes to disk come in bursts; a buffer absorbs each burst.", 40);
    const e = echoesFor(s, "https://news.example/queue", articleTerms(queueArticle), 5);
    expect(e.filter((x) => x.url === "https://a.example/ring").length).toBeLessThanOrEqual(2);
    expect(e.some((x) => x.url === "https://d.example/disk")).toBe(true);
  });

  it("counts a thought written beside a highlight", () => {
    let s: HighlightStore = {};
    s = keep(s, "https://e.example/x", "Notes on Kafka", "k1", "Consumers read at their own pace.", 1, "Same idea as back pressure in an audit queue");
    const e = echoesFor(s, "https://news.example/queue", articleTerms(queueArticle));
    expect(e.map((x) => x.highlight.id)).toEqual(["k1"]);
  });
});

describe("recolouring from the keyboard", () => {
  it("picks a colour with 1 to 4 and steps with C and Shift+C, round the end", () => {
    expect(colorForKey("yellow", { key: "1" })).toBe("yellow");
    expect(colorForKey("yellow", { key: "2" })).toBe("blue");
    expect(colorForKey("yellow", { key: "4" })).toBe("green");
    expect(colorForKey("yellow", { key: "c" })).toBe("blue");
    expect(colorForKey("green", { key: "c" })).toBe("yellow");
    expect(colorForKey("yellow", { key: "C", shiftKey: true })).toBe("green");
    expect(colorForKey("blue", { key: "C", shiftKey: true })).toBe("yellow");
  });

  it("leaves every other key, and shortcuts with Ctrl, Alt or Meta, alone", () => {
    expect(colorForKey("yellow", { key: "5" })).toBeNull();
    expect(colorForKey("yellow", { key: "0" })).toBeNull();
    expect(colorForKey("yellow", { key: "Enter" })).toBeNull();
    expect(colorForKey("yellow", { key: "x" })).toBeNull();
    expect(colorForKey("yellow", { key: "c", ctrlKey: true })).toBeNull();
    expect(colorForKey("yellow", { key: "2", metaKey: true })).toBeNull();
    expect(colorForKey("yellow", { key: "2", altKey: true })).toBeNull();
  });
});

describe("where a page came from", () => {
  const from = { url: "https://example.org/ring-buffers", title: "Ring buffers" };

  it("keeps a web address that is not the page itself, with a short title", () => {
    expect(cleanSource(from, page.url)).toEqual(from);
    expect(cleanSource({ url: from.url, title: "  Ring\n buffers " })).toEqual({ url: from.url, title: "Ring buffers" });
    expect(cleanSource({ url: from.url })).toEqual({ url: from.url, title: "" });
    expect(cleanSource({ url: "https://example.com/walden?ch=2#other", title: "Self" }, page.url)).toBeUndefined();
    for (const bad of [null, "x", { url: "mini://history" }, { url: "javascript:alert(1)" }, { url: "https://a.example/ b" }, { url: `https://a.example/${"x".repeat(2000)}` }, { url: 5 }])
      expect(cleanSource(bad, page.url)).toBeUndefined();
  });

  it("is kept with the page when it is first marked, and the first one known stays", () => {
    const s1 = addHighlight({}, { ...page, from }, hl("a", [part(0, 0, 6)]))!;
    expect(s1[pageKey(page.url)!]!.from).toEqual(from);
    const s2 = addHighlight(s1, { ...page, from: { url: "https://example.net/other", title: "Other" } }, hl("b", [part(2, 0, 4)]))!;
    expect(s2[pageKey(page.url)!]!.from).toEqual(from);
    // Marked first with no known source, a later mark that knows it fills it in.
    const s3 = addHighlight(addHighlight({}, page, hl("a", [part(0, 0, 6)]))!, { ...page, from }, hl("b", [part(2, 0, 4)]))!;
    expect(s3[pageKey(page.url)!]!.from).toEqual(from);
    expect(addHighlight({}, page, hl("a", [part(0, 0, 6)]))![pageKey(page.url)!]!.from).toBeUndefined();
  });

  it("survives recolouring, thoughts and removing one highlight, and goes with the page", () => {
    const key = pageKey(page.url)!;
    let s = addHighlight(addHighlight({}, { ...page, from }, hl("a", [part(0, 0, 6)]))!, page, hl("b", [part(2, 0, 4)]))!;
    s = recolor(s, page.url, "a", "pink");
    s = setNote(s, page.url, "a", "why");
    s = removeHighlight(s, page.url, "b");
    expect(s[key]!.from).toEqual(from);
    expect(clearPage(s, page.url)[key]).toBeUndefined();
  });

  it("is read back from what was saved, a bad one dropped without losing the page, and shown in the gathered view", () => {
    const key = pageKey(page.url)!;
    const saved = addHighlight({}, { ...page, from }, hl("a", [part(0, 0, 6)]))!;
    const back = readStore(JSON.parse(JSON.stringify(saved)));
    expect(back[key]!.from).toEqual(from);
    expect(gatheredPages(back)[0]!.from).toEqual(from);
    const tampered = readStore({ [key]: { ...saved[key], from: { url: "file:///etc/passwd", title: "x" } } });
    expect(tampered[key]!.from).toBeUndefined();
    expect(tampered[key]!.items).toHaveLength(1);
  });

  it("counts toward the space the store may use", () => {
    const s = addHighlight({}, { ...page, from: { url: `https://example.org/${"y".repeat(100)}`, title: "T" } }, hl("a", [part(0, 0, 6)]))!;
    expect(Object.keys(trim(s, { ...LIMITS, totalChars: 50 }))).toHaveLength(0);
    expect(Object.keys(trim(s, { ...LIMITS, totalChars: 200 }))).toHaveLength(1);
  });
});

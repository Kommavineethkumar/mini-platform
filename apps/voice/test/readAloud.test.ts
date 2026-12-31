// What a text sent to Voice becomes: only the known fields, sentences in order, markdown taken off, and nothing that hangs on a long or
// hostile text.
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { appLabel, cleanText, MAX_READ, MAX_SENTENCE, MAX_SENTENCES, minutesLeft, nameFor, nextSpoken, plainInline, prevSpoken, readable, readArrival, readBack, readPasted, splitSentences, spoken } from "../src/core/readAloud";

const says = (text: string, title = "") => readable(title, text).sentences.map((s) => s.say);
const shows = (text: string, title = "") => readable(title, text).sentences.map((s) => s.text);

describe("what arrives", () => {
  it("is declared in the manifest, for the main view", () => {
    expect(manifest.intents).toEqual([{ intent: "share.text", title: "Read aloud", view: "main" }, { intent: "share.url", title: "Read aloud", view: "main" }]);
  });
  it("keeps the known fields of share.text and the way back, and drops the rest", () => {
    const r = readArrival({ intent: "share.text", from: "dev.mini.notes", data: { text: "Hello.", title: " Launch\n plan ", from: "dev.evil", secret: 1, back: { view: "main", params: { noteId: "n1" }, app: "dev.evil" } } });
    expect(r).toEqual({ title: "Launch plan", text: "Hello.", from: "dev.mini.notes", back: { view: "main", params: { noteId: "n1" } } });
  });
  it("reads a page's title and excerpt, and says which of them it has", () => {
    expect(readArrival({ intent: "share.url", from: "dev.mini.browser", data: { url: "https://www.example.com/a?b", title: "Fares", excerpt: "Up in May." } })).toEqual({ title: "Fares", text: "Up in May.", from: "dev.mini.browser", page: { url: "https://www.example.com/a?b", host: "example.com", excerpt: true } });
    expect(readArrival({ intent: "share.url", data: { url: "https://example.com", title: "Fares" } })?.page?.excerpt).toBe(false);
  });
  it("refuses what holds nothing to read, a page that is not on the web, and shapes it does not know", () => {
    for (const i of [null, undefined, {}, { intent: "share.text" }, { intent: "share.text", data: [] }, { intent: "share.text", data: { text: 7 } }, { intent: "share.text", data: { text: " \n\u0000" } },
      { intent: "share.url", data: { url: "https://example.com" } }, { intent: "share.url", data: { url: "javascript:alert(1)", title: "x" } }, { intent: "share.url", data: { url: "file:///etc/passwd", title: "x" } },
      { intent: "share.file", data: { text: "x" } }]) expect(readArrival(i as never)).toBeNull();
  });
  it("has no way back without an app Mini named, or when it is not ids", () => {
    const back = { view: "main", params: {} };
    expect(readArrival({ intent: "share.text", data: { text: "a", back } })?.back).toBeUndefined();
    expect(readArrival({ intent: "share.text", from: "<img>", data: { text: "a", back } })).toEqual({ title: "", text: "a", from: "" });
    const loop: Record<string, unknown> = {}; loop.self = loop;
    for (const b of [null, "main", { view: "main" }, { view: "", params: {} }, { view: "main", params: [] }, { view: "main", params: { t: "x".repeat(4100) } }, { view: "main", params: loop }]) expect(readBack(b)).toBeUndefined();
  });
  it("drops control characters and text-direction overrides, and cuts to size", () => {
    expect(cleanText("a\u0000b\u202ec\r\nd\u2028e\ue040", 100)).toBe("abc\nd\ne");
    expect(cleanText("x".repeat(500), 10)).toHaveLength(10);
    expect(readPasted("  ")).toBeNull();
  });
  it("names an app by its id", () => {
    expect(["dev.mini.notes", "dev.mini.teamboard", "acme.trip-planner", ""].map(appLabel)).toEqual(["Notes", "Board", "Trip planner", ""]);
  });
});

describe("sentences", () => {
  it("splits at the end of sentences and not inside one", () => {
    expect(splitSentences("It costs 3.50 today. Is that much? Ask Dr. Rao, e.g. on Monday! Done")).toEqual(["It costs 3.50 today.", "Is that much?", "Ask Dr. Rao, e.g. on Monday!", "Done"]);
  });
  it("works in other scripts", () => {
    expect(splitSentences("今日は晴れです。散歩に行きます。")).toEqual(["今日は晴れです。", "散歩に行きます。"]);
    expect(splitSentences("यह पहला वाक्य है। यह दूसरा है।")).toHaveLength(2);
  });
  it("cuts a run without stops into steps, losing no word and no half character", () => {
    const words = Array.from({ length: 400 }, (_, i) => `word${i}`).join(" ");
    const parts = splitSentences(words);
    expect(parts.every((p) => p.length <= MAX_SENTENCE)).toBe(true);
    expect(parts.join(" ")).toBe(words);
    const emoji = "😀".repeat(1000);
    expect(splitSentences(`${emoji}a`).join("")).toBe(`${emoji}a`);
    expect(splitSentences(`${emoji}a`).every((p) => !/^[\udc00-\udfff]/.test(p))).toBe(true);
  });
  it("still splits where the browser has no segmenter", () => {
    const real = Intl.Segmenter;
    (Intl as { Segmenter?: unknown }).Segmenter = undefined;
    try { expect(splitSentences('One. "Two!" Three')).toEqual(["One.", '"Two!"', "Three"]); } finally { (Intl as { Segmenter?: unknown }).Segmenter = real; }
  });
});

describe("markdown", () => {
  it("is taken off what is shown and what is spoken", () => {
    expect(plainInline("**Bold**, _soft_, ~~gone~~, `code` and [a link](https://x.example/a_(b)) with ![a chart](c.png)")).toBe("Bold, soft, gone, code and a link with a chart");
    expect(plainInline("[[Launch plan]] and [[n/42|the budget]][^1]")).toBe("Launch plan and the budget");
    expect(plainInline("a<br>b <b>c</b> <!-- hidden --> &amp; &lt;d&gt;")).toBe("a b c & <d>");
  });
  it("leaves what only looks like it", () => {
    expect(plainInline("2 * 3 = 6, 2*3, snake_case_name, 5 < 6 > 4")).toBe("2 * 3 = 6, 2*3, snake_case_name, 5 < 6 > 4");
    expect(plainInline("\\*not bold\\* and \\_this\\_")).toBe("*not bold* and _this_");
    expect(plainInline("see https://x.example/a_b_c*d*")).toBe("see https://x.example/a_b_c*d*");
  });
  it("never makes markup of it: a tag is only words", () => {
    const d = readable("", "<script>alert(1)</script> <img src=x onerror=alert(1)> Hi.");
    expect(d.sentences.map((s) => s.text).join(" ")).toBe("<script>alert(1)</script> Hi.");
  });
  it("becomes headings, list rows, quotes and code", () => {
    const d = readable("Launch plan", "# Launch plan\n\nWe ship **Friday**. All good.\n\n## Steps\n- [ ] Write it\n- [x] Test it\n  - twice\n3) Send it\n\n> Be calm.\n> Be kind.\n\n```js\nconst a = 1;\n```\n---\n| Who | What |\n|---|:--|\n| Priya | Runbook |");
    expect(d.blocks.map((b) => [b.kind, b.mark ?? "", b.depth ?? 0, b.code ?? b.sentences.map((s) => s.text).join(" / ")])).toEqual([
      ["title", "", 0, "Launch plan"], ["text", "", 0, "We ship Friday. / All good."], ["heading", "", 0, "Steps"],
      ["item", "☐", 0, "Write it"], ["item", "☑", 0, "Test it"], ["item", "•", 1, "twice"], ["item", "3.", 0, "Send it"],
      ["quote", "", 0, "Be calm. / Be kind."], ["code", "", 0, "const a = 1;"], ["text", "", 0, "Who, What"], ["text", "", 0, "Priya, Runbook"],
    ]);
    expect(d.code).toBe(true);
    expect(d.sentences.some((s) => s.say.includes("const"))).toBe(false);
    // Each block knows where its sentences are among all of them.
    for (const b of d.blocks) expect(d.sentences.slice(b.from, b.from + b.sentences.length)).toEqual(b.sentences);
  });
  it("goes on over a wrapped line and stops at a short one", () => {
    expect(shows("This line was wrapped by an editor at some column and\ngoes on here.\nMilk\nEggs")).toEqual(["This line was wrapped by an editor at some column and goes on here.", "Milk", "Eggs"]);
  });
  it("says an address by its site and passes over what cannot be said", () => {
    expect(spoken("See https://www.example.com/a/b?c=d.")).toBe("See link to example.com.");
    expect(spoken("→ ••• —")).toBe("");
    // Chinese goes on right behind an address, with no space: the words after it are still read.
    expect(spoken("请看https://example.com/a，然后打电话给小王。")).toBe("请看 link to example.com ，然后打电话给小王。");
    expect(spoken("地址是https://example.com。明天见！")).toBe("地址是 link to example.com 。明天见！");
    expect(spoken("See “https://example.com/a” and call.")).toBe("See “ link to example.com ” and call.");
    expect(says("One.\n\n→\n\nTwo.")).toEqual(["One.", "", "Two."]);
  });
});

describe("a long or hostile text", () => {
  it("is cut to what Voice reads, and says so", () => {
    const d = readable("", "A sentence of some words here. ".repeat(20_000));
    expect(d.cut).toBe(true);
    expect(d.sentences.length).toBeLessThanOrEqual(MAX_SENTENCES);
    expect(readable("", "a. b? c! ".repeat(MAX_READ / 9)).sentences.length).toBeLessThanOrEqual(MAX_SENTENCES);
    expect(readable("", "Short.").cut).toBe(false);
  });
  it("takes no longer than the text is long", () => {
    const n = MAX_READ;
    const bad = ["[".repeat(n), "![".repeat(n / 2), "<a ".repeat(n / 3), "*".repeat(n), "_a".repeat(n / 2), "`".repeat(n), "\\".repeat(n), "# ".repeat(n / 2), "> ".repeat(n / 2), "- ".repeat(n / 2), `[a](${"(".repeat(n)}`, " ".repeat(n), "https://".repeat(n / 8), "\n".repeat(n), "|".repeat(n), "```\n".repeat(n / 4), "&amp;".repeat(n / 5), "[[".repeat(n / 2), "<!--".repeat(n / 4), `# a${" ".repeat(n)}b`];
    for (const t of bad) {
      const at = performance.now();
      readable("", t);
      expect(performance.now() - at, t.slice(0, 6)).toBeLessThan(4000);
    }
  }, 60_000);
});

describe("moving through it", () => {
  const list = [{ text: "a", say: "" }, { text: "b", say: "b" }, { text: "c", say: "" }, { text: "d", say: "d" }];
  it("steps over what has nothing to say", () => {
    expect([nextSpoken(list, 0), nextSpoken(list, 2), nextSpoken(list, 4), nextSpoken(list, -3)]).toEqual([1, 3, -1, 1]);
    expect([prevSpoken(list, 3), prevSpoken(list, 1), prevSpoken(list, 99)]).toEqual([1, -1, 3]);
  });
  it("gives a text without a title a name, and a guess at the time", () => {
    const what = { title: "", text: "", from: "" };
    expect(nameFor(what, readable("", "Milk and eggs. Then home."))).toBe("Milk and eggs.");
    expect(nameFor(what, readable("", "word ".repeat(60))).length).toBeLessThanOrEqual(80);
    const min = minutesLeft(readable("", "Some words to say. ".repeat(200)).sentences, 0, 1);
    expect(min).toBeGreaterThan(3); expect(min).toBeLessThan(6);
    expect(minutesLeft(readable("", "Some words to say. ".repeat(200)).sentences, 0, 2)).toBeCloseTo(min / 2);
  });
});

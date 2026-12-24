// "Format the words you choose" (labs), the rules: what each button makes of a selection. "‹" and "›" stand for where the
// selection starts and ends, "|" alone for the caret.
import { describe, expect, it } from "vitest";
import { addressIn, targetIn, titleQuery } from "../src/format/address";
import { blockOf, turnInto, type Block } from "../src/format/blocks";
import { link, linkAt, stateOf, toggle, toggleAtCaret, wordAt, type Mark, type Target } from "../src/format/model";
import { letters, parse, seen } from "../src/format/parse";
import type { Edit } from "../src/insert/rules";

const read = (s: string) => { const from = s.indexOf("‹"), to = s.indexOf("›") - 1; return { text: s.replace(/[‹›]/g, ""), from, to }; };
const show = (text: string, e: Edit | null): string | null => {
  if (!e) return null;
  const now = text.slice(0, e.from) + e.insert + text.slice(e.to);
  return `${now.slice(0, e.selFrom)}‹${now.slice(e.selFrom, e.selTo)}›${now.slice(e.selTo)}`;
};
/** In a note with a title over it, which is left out of what is shown. */
const TITLE = "Title\n";
const on = (s: string, mark: Mark) => { const { text, from, to } = read(TITLE + s), now = show(text, toggle(text, from, to, mark)); expect(now?.startsWith(TITLE) ?? true).toBe(true); return now?.slice(TITLE.length) ?? null; };
const bold = (s: string) => on(s, "bold"), italic = (s: string) => on(s, "italic"), strike = (s: string) => on(s, "strike"), code = (s: string) => on(s, "code");
const linked = (s: string, t: Target | null) => { const { text, from, to } = read(s); return show(text, link(text, from, to, t)); };
const into = (s: string, b: Block) => { const { text, from, to } = read(s); return show(text, turnInto(text, from, to, b)); };
const key = (s: string, mark: "bold" | "italic" | "strike" = "bold") => {
  const at = s.indexOf("|"), text = s.replace("|", ""), e = toggleAtCaret(text, at, mark);
  if (!e) return null;
  const now = text.slice(0, e.from) + e.insert + text.slice(e.to);
  expect(e.selTo).toBe(e.selFrom);
  return `${now.slice(0, e.selFrom)}|${now.slice(e.selFrom)}`;
};
const state = (s: string) => { const { text, from, to } = read(TITLE + s); return stateOf(text, from, to); };

describe("putting a mark on words and taking it off", () => {
  it.each([
    ["Bring ‹the lamps› on Friday", "Bring **‹the lamps›** on Friday"],
    ["Bring the‹ lamps ›on Friday", "Bring the **‹lamps›** on Friday"],
    ["‹Bring the lamps\n›Friday", "**‹Bring the lamps›**\nFriday"],
    ["un‹believ›able", "un**‹believ›**able"],
    ["‹Café à emporter›, déjà vu", "**‹Café à emporter›**, déjà vu"],
    ["Party 🎉‹👩‍👩‍👧 family›", "Party 🎉**‹👩‍👩‍👧 family›**"],
    ["نلتقي ‹يوم الجمعة› في الاستوديو", "نلتقي **‹يوم الجمعة›** في الاستوديو"],
    ["明日の‹会議›は十時", "明日の**‹会議›**は十時"],
  ])("bold %s", (was, now) => {
    expect(bold(was)).toBe(now);
    expect(bold(now)).toBe(read(was).text.replace(read(now).text.slice(read(now).from, read(now).to), "‹$&›"));
  });
  it("the three others write their own marks", () => {
    expect(italic("a ‹quiet› day")).toBe("a *‹quiet›* day");
    expect(strike("a ‹quiet› day")).toBe("a ~~‹quiet›~~ day");
    expect(code("run ‹npm test› now")).toBe("run `‹npm test›` now");
  });
  it("chosen with their marks, the words give them up too", () => {
    expect(bold("a ‹**quiet**› day")).toBe("a ‹quiet› day");
    expect(bold("a ‹__quiet__› day")).toBe("a ‹quiet› day");
    expect(italic("a ‹_quiet_› day")).toBe("a ‹quiet› day");
  });
  it("comes out of the middle of a bold stretch, and goes back in", () => {
    expect(bold("**one ‹two› three**")).toBe("**one** ‹two› **three**");
    expect(bold("**one** ‹two› **three**")).toBe("**one ‹two› three**");
    expect(bold("**‹one› two**")).toBe("‹one› **two**");
    expect(bold("**one ‹two›**")).toBe("**one** ‹two›");
  });
  it("part bold, part not, becomes all bold", () => {
    expect(bold("‹**one** two› three")).toBe("**‹one two›** three");
    expect(bold("on‹e **two** thr›ee")).toBe("on**‹e two thr›**ee");
    expect(bold("**one t‹wo** thr›ee")).toBe("**one t‹wo thr›**ee");
  });
  it("nothing but space, or nothing at all, is left alone", () => {
    expect(bold("one‹  ›two")).toBeNull();
    expect(bold("one‹›two")).toBeNull();
    expect(bold("‹**›one**")).toBeNull();
  });
});

describe("marks within marks, as the preview can read them", () => {
  it("bold in italic and italic in bold", () => {
    expect(bold("*one ‹two› three*")).toBe("_one **‹two›** three_");
    expect(italic("**one ‹two› three**")).toBe("**one _‹two›_ three**");
    expect(bold("_one **‹two›** three_")).toBe("_one ‹two› three_");
    expect(italic("**‹one›**")).toBe("**_‹one›_**");
    expect(bold("**_‹one›_**")).toBe("_‹one›_");
    expect(strike("**one ‹two› three**")).toBe("**one ~~‹two›~~ three**");
  });
  it("two that overlap are both whole", () => {
    expect(italic("**one ‹two** three›")).toBe("**one _‹two_** _three›_");
  });
  it("words that hold a star of their own", () => {
    expect(bold("so ‹2 * 3 = 6› it is")).toBe("so __‹2 * 3 = 6›__ it is");
    expect(bold("snake ‹my_file_name› case")).toBe("snake **‹my_file_name›** case");
    expect(strike("about ‹~50› people")).toBeNull();
    expect(state("about ‹~50› people")?.can).toEqual({ bold: true, italic: true, strike: false, code: true, link: true });
  });
});

describe("across lines", () => {
  it("each line gets its own marks, after a list's, a to-do's, a quote's or a heading's", () => {
    expect(bold("- ‹Milk\n- [ ] Bread\n\n> 1. Eggs\n## Later› on")).toBe("- **‹Milk**\n- [ ] **Bread**\n\n> 1. **Eggs**\n## **Later›** on");
    expect(bold("- **‹Milk**\n- [ ] **Bread›**")).toBe("- ‹Milk\n- [ ] Bread›");
  });
  it("one line that is not bold yet makes all of them bold", () => {
    expect(bold("**‹Milk**\nBread›")).toBe("**‹Milk**\n**Bread›**");
  });
  it("a whole list item chosen from its bullet keeps the bullet", () => {
    expect(bold("‹- Milk›")).toBe("- **‹Milk›**");
    expect(bold("‹  12. Milk›")).toBe("  12. **‹Milk›**");
    expect(bold("‹# Plan ##›")).toBe("# **‹Plan›** ##");
  });
  it("a table's cells each get their own; the ruled line and code stay", () => {
    const table = "| ‹Item | Who |\n| --- | --- |\n| Bread | Theo› |";
    expect(bold(table)).toBe("| **‹Item** | **Who** |\n| --- | --- |\n| **Bread** | **Theo›** |");
    expect(bold("‹one\n```\ntwo\n```\n---\nthree›")).toBe("**‹one**\n```\ntwo\n```\n---\n**three›**");
    expect(bold("```\n‹two›\n```")).toBeNull();
  });
  it("with more lines the title keeps its letters, which other notes link to; on its own it is like any other line", () => {
    const { text, from, to } = read("‹# Stock\n\nPaper\nInk›");
    expect(show(text, toggle(text, from, to, "bold"))).toBe("# Stock\n\n**‹Paper**\n**Ink›**");
    expect(show(text, toggle(text, from, to, "code"))).toBe("# Stock\n\n```\n‹Paper\nInk›\n```");
    expect(show(text, turnInto(text, from, to, "todo"))).toBe("‹# Stock\n\n- [ ] Paper\n- [ ] Ink›");
    expect(blockOf(text, from, to)).toBe("plain");
    expect(show("# Stock", toggle("# Stock", 2, 7, "bold"))).toBe("# **‹Stock›**");
    expect(show("Milk\nInk", turnInto("Milk\nInk", 0, 8, "bullets"))).toBe("- ‹Milk\n- Ink›");
  });
  it("Windows line ends stay", () => { expect(bold("‹one\r\ntwo›\r\n")).toBe("**‹one**\r\n**two›**\r\n"); });
});

describe("links and code in the way", () => {
  it("some of a link's words get the mark inside it, all of them around it", () => {
    expect(bold("see [the ‹floor› plan](https://a.b) now")).toBe("see [the **‹floor›** plan](https://a.b) now");
    expect(bold("see [‹the plan›](https://a.b) now")).toBe("see **‹[the plan](https://a.b)›** now");
    expect(bold("see **‹[the plan](https://a.b)›** now")).toBe("see ‹[the plan](https://a.b)› now");
    expect(bold("*see [the ‹floor› plan](https://a.b)*")).toBe("*see [the __‹floor›__ plan](https://a.b)*");
  });
  it("a selection that ends in a link, a tag or an address takes all of it", () => {
    expect(bold("‹see [the› plan](https://a.b) now")).toBe("**‹see [the plan](https://a.b)›** now");
    expect(bold("‹see [[Floor› plan]] now")).toBe("**‹see [[Floor plan]]›** now");
    expect(bold("at ‹https://a.b›/c now")).toBe("at **‹https://a.b/c›** now");
    expect(bold("‹see [**the** plan](https://a.b)›")).toBe("**‹see [the plan](https://a.b)›**");
  });
  it("inside code nothing is bold; code as a whole can be", () => {
    expect(bold("run `npm ‹test›` now")).toBeNull();
    expect(state("run `npm ‹test›` now")?.can).toMatchObject({ bold: false, italic: false, strike: false, code: true, link: false });
    expect(bold("run ‹`npm test`› now")).toBe("run **‹`npm test`›** now");
  });
  it("code goes on, comes off, and comes off a part", () => {
    expect(code("run `‹npm test›` now")).toBe("run ‹npm test› now");
    expect(code("run `npm ‹test›` now")).toBe("run `npm` ‹test› now");
    expect(code("say ‹a `b` c›")).toBe("say `‹a b c›`");
    expect(code("type ‹a`b› now")).toBe("type ``‹a`b›`` now");
    expect(code("show ‹**this**› now")).toBe("show **`‹this›`** now");
    expect(code("`‹**x**›`")).toBe("‹**x**›");
    expect(code("‹see [a](https://a.b)›")).toBeNull();
  });
  it("several lines of code are a block, and stop being one", () => {
    const made = code("Do:\n‹npm test\n\nnpm start›\nThen rest");
    expect(made).toBe("Do:\n```\n‹npm test\n\nnpm start›\n```\nThen rest");
    expect(state(made ?? "")?.on.code).toBe(true);
    expect(code("Do:\n```sh\nnpm ‹test›\n```\nThen")).toBe("Do:\nnpm ‹test›\nThen");
    expect(code("```\nnever ‹closed›")).toBe("never ‹closed›");
  });
});

describe("the state the buttons show", () => {
  it("pressed only when every chosen word has it", () => {
    expect(state("**‹one› two**")?.on).toEqual({ bold: true, italic: false, strike: false, code: false });
    expect(state("‹**one** two›")?.on.bold).toBe(false);
    expect(state("‹**one** *two*›")?.on).toMatchObject({ bold: false, italic: false });
    expect(state("‹**one** **two**›")?.on.bold).toBe(true);
    expect(state("_a **‹b›**_")?.on).toMatchObject({ bold: true, italic: true });
    expect(state("[**‹a›**](https://a.b)")?.on.bold).toBe(true);
  });
  it("no words, no bar", () => {
    for (const s of ["one‹ ›two", "‹**›one**", "‹---›", "‹\n\n›"]) expect(state(s)).toBeNull();
  });
  it("names the words without their marks", () => { expect(state("a ‹**quiet** [day](https://a.b)›")?.words).toBe("quiet day"); });
});

describe("the key with nothing chosen", () => {
  it("the word at the caret takes the mark and gives it back", () => {
    expect(key("Bring the la|mps")).toBe("Bring the **la|mps**");
    expect(key("Bring the **la|mps**")).toBe("Bring the la|mps");
    expect(key("Bring the lamps|")).toBe("Bring the **lamps**|");
    expect(key("Bring the **lamps**|")).toBe("Bring the lamps|");
    expect(key("Bring |the lamps")).toBe("Bring **|the** lamps");
    expect(key("l'été don|'t", "italic")).toBe("l'été *don|'t*");
    expect(key("明日の会|議は十時")).toBe("明日の**会|議**は十時");
    expect(key("**one tw|o three**")).toBe("**one** tw|o **three**");
  });
  it("between words a pair is there to type in; the key again takes it away, or steps out of it", () => {
    expect(key("Bring | lamps")).toBe("Bring **|** lamps");
    expect(key("Bring **|** lamps")).toBe("Bring | lamps");
    expect(key("Bring **the big|** lamps")).toBe("Bring **the big**| lamps");
    expect(key("|")).toBe("**|**");
    expect(key("- [ ] |")).toBe("- [ ] **|**");
    expect(key("a **|** b", "italic")).toBe("a **_|_** b");
    expect(key("a | b", "strike")).toBe("a ~~|~~ b");
  });
  it("nothing in code, in a link's address, or between bold words", () => {
    expect(key("run `np|m` now")).toBeNull();
    expect(key("```\nnp|m\n```")).toBeNull();
    expect(key("**one, | two**")).toBeNull();
    expect(key("---|")).toBeNull();
  });
  it("wordAt finds the word through its marks", () => {
    expect(wordAt("a **quiet** day", 11)).toEqual({ from: 4, to: 9 });
    expect(wordAt("a  b", 2)).toBeNull();
  });
});

describe("a link", () => {
  const web = { url: "https://example.com" }, note = { note: "Floor plan" };
  it("goes on the chosen words, which stay chosen", () => {
    expect(linked("see ‹the plan› now", web)).toBe("see [‹the plan›](https://example.com) now");
    expect(linked("see ‹the plan› now", note)).toBe("see [[Floor plan|‹the plan›]] now");
    expect(linked("see ‹Floor plan› now", note)).toBe("see [[‹Floor plan›]] now");
    expect(linked("**see ‹the plan› now**", web)).toBe("**see [‹the plan›](https://example.com) now**");
    expect(linked("see ‹the **big** plan›", web)).toBe("see [‹the **big** plan›](https://example.com)");
    expect(linked("see ‹**the plan**›", note)).toBe("see **[[Floor plan|‹the plan›]]**");
    expect(linked("in ‹example.com› now", web)).toBe("in [‹example.com›](https://example.com) now");
  });
  it("changes, moves between a page and a note, and comes off", () => {
    const { text, from, to } = read("see [the ‹big› plan](https://a.b) now");
    expect(linkAt(text, from, to)).toMatchObject({ target: { url: "https://a.b" }, from: 4, at: 5, end: 17 });
    expect(linked("see [the ‹big› plan](https://a.b) now", web)).toBe("see [‹the big plan›](https://example.com) now");
    expect(linked("see [the ‹**big**› plan](https://a.b) now", note)).toBe("see [[Floor plan|‹the big plan›]] now");
    expect(linked("see [[Floor ‹plan›]] now", web)).toBe("see [‹Floor plan›](https://example.com) now");
    expect(linked("see [the ‹**big**› plan](https://a.b) now", null)).toBe("see ‹the **big** plan› now");
    expect(linked("see [[Floor plan|‹it›]] now", null)).toBe("see ‹it› now");
    expect(linked("see ‹it› now", null)).toBeNull();
  });
  it("takes in a link it covers, and stays away from what it cannot hold", () => {
    expect(linked("‹see [the plan](https://a.b) now›", web)).toBe("[‹see the plan now›](https://example.com)");
    expect(linked("‹one\ntwo›", web)).toBeNull();
    expect(linked("‹a [b] c›", web)).toBeNull();
    expect(linked("`a ‹b› c`", web)).toBeNull();
    expect(linked("| ‹a› | b |\n| --- | --- |", note)).toBeNull();
    expect(linked("| ‹a› | b |\n| --- | --- |", web)).toBe("| [‹a›](https://example.com) | b |\n| --- | --- |");
  });
  it("with nothing chosen: the word at the caret, or the link on its own", () => {
    expect(linked("see pl‹›an now", web)).toBe("see [‹plan›](https://example.com) now");
    expect(linked("see  ‹› now", web)).toBe("see  https://example.com‹› now");
    expect(linked("‹›", note)).toBe("[[Floor plan]]‹›");
    expect(linked("```\n‹›\n```", web)).toBeNull();
  });
});

describe("an address as people type it", () => {
  it.each([
    ["https://a.b/c?d=1", "https://a.b/c?d=1"], [" example.com ", "https://example.com"], ["www.example.co.uk/a#b", "https://www.example.co.uk/a#b"],
    ["maya@example.com", "mailto:maya@example.com"], ["mailto:maya@example.com", "mailto:maya@example.com"], ["localhost:3000", "http://localhost:3000"],
    ["https://en.wikipedia.org/wiki/Spring_(season)", "https://en.wikipedia.org/wiki/Spring_%28season%29"], ["bücher.de", "https://bücher.de"],
  ])("%s", (typed, url) => { expect(addressIn(typed)).toBe(url); });
  it.each(["", "floor plan", "javascript:alert(1)", "https://a b", "e.g", "v1.2", "file:///etc"])("%s is none", (typed) => { expect(addressIn(typed)).toBeNull(); });
  it("a note by its title, in brackets or not", () => {
    const titles = ["Floor plan", "notes.md", "a [b]"];
    expect(targetIn("floor PLAN", titles)).toEqual({ note: "Floor plan" });
    expect(targetIn("[[floor plan]]", titles)).toEqual({ note: "Floor plan" });
    expect(targetIn("[[New one]]", titles)).toEqual({ note: "New one" });
    expect(targetIn("notes.md", titles)).toEqual({ note: "notes.md" });
    expect(targetIn("a [b]", titles)).toBeNull();
    expect(targetIn("nothing like it", titles)).toBeNull();
    expect([titleQuery("[[flo"), titleQuery("https://a.b"), titleQuery(" plan ")]).toEqual(["flo", "", "plan"]);
  });
});

describe("turn into", () => {
  it("a line, whatever it was", () => {
    expect(into("‹Plan› b", "h2")).toBe("## ‹Plan› b");
    expect(into("## ‹Plan› b", "h2")).toBe("‹Plan› b");
    expect(into("## ‹Plan› b", "h1")).toBe("# ‹Plan› b");
    expect(into("- [x] ‹Plan› b", "bullets")).toBe("- ‹Plan› b");
    expect(into("‹- [x] Plan› b", "plain")).toBe("‹Plan› b");
    expect(into("#### ‹Plan›", "plain")).toBe("‹Plan›");
    expect(into("‹Plan›", "quote")).toBe("> ‹Plan›");
    expect(into("> ‹Plan›", "todo")).toBe("- [ ] ‹Plan›");
    expect(into("> - ‹Plan›", "todo")).toBe("> - [ ] ‹Plan›");
  });
  it("several lines at once, the empty ones left out", () => {
    expect(into("‹Milk\nBread\n\nEggs›", "todo")).toBe("- [ ] ‹Milk\n- [ ] Bread\n\n- [ ] Eggs›");
    expect(into("‹Milk\nBread\n›Eggs", "bullets")).toBe("- ‹Milk\n- Bread›\nEggs");
    expect(into("‹One\n\nTwo›", "quote")).toBe("> ‹One\n>\n> Two›");
    expect(into("‹- [x] Milk\nBread›", "todo")).toBe("- [x] ‹Milk\n- [ ] Bread›");
    expect(into("- ‹Milk\n  - Oat›", "todo")).toBe("- [ ] ‹Milk\n  - [ ] Oat›");
  });
  it("numbers count, carry on from the list above, and push the ones below on", () => {
    expect(into("‹Milk\nBread›", "numbers")).toBe("1. ‹Milk\n2. Bread›");
    expect(into("1. Tea\n‹Milk›\n2. Eggs\n3. Jam\n\n9. Other", "numbers")).toBe("1. Tea\n2. ‹Milk›\n3. Eggs\n4. Jam\n\n9. Other");
    expect(into("- ‹a\n  - b\n  - c\n- d›", "numbers")).toBe("1. ‹a\n  1. b\n  2. c\n2. d›");
  });
  it("code and tables are no lines to turn; the state says what is there", () => {
    expect(into("```\n‹a›\n```", "h1")).toBeNull();
    expect(into("‹one\n```\na\n```\ntwo›", "bullets")).toBe("- ‹one\n```\na\n```\n- two›");
    const at = (s: string) => { const { text, from, to } = read(s); return blockOf(text, from, to); };
    expect([at("- ‹a\n- b›"), at("- ‹a\nb›"), at("> ‹a›"), at("‹a›"), at("### ‹a›"), at("```\n‹a›\n```")]).toEqual(["bullets", null, "quote", "plain", "h3", "none"]);
  });
});

describe("whatever is in the note", () => {
  it("a paragraph of 190,000 letters in one line can be read and changed", () => {
    const text = "words ".repeat(32_000);
    expect(stateOf(text, 0, 5)?.on.bold).toBe(false);
    expect(toggle(text, 0, 5, "bold")).toMatchObject({ insert: "**words**" });
  });
  // The same numbers each run.
  const rng = (seed: number) => () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const BITS = ["one", "two ", " три", "**bold**", "*it*", "_it_", "__b__", "~~gone~~", "`code`", "[a link](https://a.b)", "[[Note]]", "[[Note|it]]", "#tag", "https://a.b/c", " * ", "_", "**", "`", "🎉", "!", " ", "سلام", "**a _b_ c**", "[x **y**](https://c.d)", "\n", "\n- ", "\n> ", "\n# "];
  it("a button changes what is on the chosen words and nothing else, and pressing it again keeps every word", () => {
    const next = rng(7), marks: Mark[] = ["bold", "italic", "strike", "code"], plain = (s: string) => s.split("\n").map((l) => letters(l, parse(l).leaves).map((x) => x.char).join("")).join("\n");
    let made = 0;
    for (let n = 0; n < 6000; n++) {
      const text = Array.from({ length: 1 + Math.floor(next() * 7) }, () => BITS[Math.floor(next() * BITS.length)] ?? "").join("");
      const a = Math.floor(next() * (text.length + 1)), b = a + Math.floor(next() * (text.length + 1 - a)), mark = marks[Math.floor(next() * 4)] ?? "bold";
      const was = stateOf(text, a, b), e = toggle(text, a, b, mark);
      if (!e) continue;
      made++;
      const now = text.slice(0, e.from) + e.insert + text.slice(e.to);
      if (was && !was.on[mark] && (mark !== "code" || !e.insert.includes("```"))) {
        expect(plain(now), `${JSON.stringify(text)} ${a}-${b} ${mark}`).toBe(plain(text));
        // A line that cannot take the mark stays out of it; with one line the button is on.
        if (!text.slice(a, b).includes("\n")) expect(stateOf(now, e.selFrom, e.selTo)?.on[mark], `${JSON.stringify(text)} ${a}-${b} ${mark} -> ${JSON.stringify(now)}`).toBe(true);
      }
      if (mark !== "code") expect(seen(now, parse(now).leaves).words.replace(/\s|[*_~`]/g, "")).toBe(seen(text, parse(text).leaves).words.replace(/\s|[*_~`]/g, ""));
    }
    expect(made).toBeGreaterThan(3000);
  });
  it("a long note is quick to read and to change", () => {
    const text = Array.from({ length: 5000 }, (_x, i) => `${i % 3 ? "- [ ] " : ""}Item ${i} for **Maya** and [Theo](https://a.b)`).join("\n"), t0 = performance.now();
    expect(stateOf(text, 0, text.length)?.on.bold).toBe(false);
    expect(toggle(text, 0, text.length, "bold")).not.toBeNull();
    expect(turnInto(text, 0, text.length, "numbers")).not.toBeNull();
    expect(performance.now() - t0).toBeLessThan(4000);
  });
});

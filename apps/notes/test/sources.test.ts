// A note's sources read back from its text (src/sources/): every form Notes and other apps write, what is refused, what a
// press opens, and the list of sources a note can carry.
import { describe, expect, it, vi } from "vitest";
import { sourceView } from "@mini/sdk";
import { docCitation, parseCapture, type Capture } from "../src/capture/capture";
import { addedText, headingsToAddUnder } from "../src/capture/add";
import { MAX_TEXT, provenanceLine } from "../src/core";
import { aboutSubject, citesPath, jotInput, namesPage, parseAddress, sourceAddresses } from "../src/about/match";
import { quoteBlock } from "../src/seams";
import { applyTo } from "./sources-edit";
import { detailOf, endBeforeList, hasList, listEdit, listMarkdown, listSources, pagesWords } from "../src/sources/list";
import { openSource, type OpenHost } from "../src/sources/open";
import { citesOf, openOf, readSource, sourceAtLine } from "../src/sources/parse";

const URL_A = "https://github.com/acme/ring";
const capture = (c: Record<string, unknown>): Capture => { const got = parseCapture({ capture: c }); if (!got) throw new Error("not a capture"); return got; };
const first = (text: string) => { const c = citesOf(text)[0]; if (!c) throw new Error("no source"); return c; };
const listOf = (text: string) => listSources(citesOf(text));
const withList = (text: string) => applyTo(text, listEdit(text, listOf(text)));

describe("a source line, as each writer leaves it", () => {
  it("a page cited by a capture opens at the quote right above it", () => {
    const text = `Ring buffers\n\n> A ring buffer\n>   is a queue.\n\n${provenanceLine({ url: `${URL_A}?utm_source=x&token=abc#top`, title: "Ring [1]", app: "Browser" })}`;
    const c = first(text);
    expect(c).toMatchObject({ form: "source", line: 5, words: "Ring (1)", via: "Browser", quotes: [{ from: 2, to: 3 }] });
    expect(sourceView(openOf(c))).toMatchObject({ app: "dev.mini.browser", view: "main", params: { url: URL_A, quote: "A ring buffer is a queue." } });
  });
  it("an address with brackets comes back as it was, and a page with no title is not named twice", () => {
    expect(first(`> q\n\n${provenanceLine({ url: "https://en.example/Foo_(bar)" })}`).place).toEqual({ kind: "page", url: "https://en.example/Foo_(bar)" });
  });
  it("a PDF from the Reader opens at its page with the words", () => {
    const c = first(`T\n\n> the passage\n\n${docCitation(capture({ title: "Attention [draft]", selection: "x", path: "papers/attention.pdf", page: 3, app: "Reader" }))}`);
    expect(sourceView(openOf(c))).toMatchObject({ app: "dev.mini.reader", view: "main", params: { path: "papers/attention.pdf", page: 3, quote: "the passage" } });
    expect(c.place).toMatchObject({ title: "Attention (draft)" });
  });
  it("a PDF that came from the web is one source, the file, and the note is also about that page", () => {
    const web = "https://example.org/a/attention.pdf";
    const cite = docCitation(capture({ title: "Attention · draft", selection: "x", path: "papers/attention.pdf", page: 3, web, app: "Reader" }));
    expect(cite).toBe(`> — Source: Attention · draft · ${web} · papers/attention.pdf, page 3 · via Reader`);
    const text = `T\n\n> the passage\n\n${cite}`, c = first(text);
    expect(citesOf(text)).toHaveLength(1);
    expect(c).toMatchObject({ words: "Attention · draft · papers/attention.pdf, page 3", place: { kind: "document", title: "Attention · draft", path: "papers/attention.pdf", page: 3 }, quotes: [{ text: "the passage" }] });
    expect(sourceView(openOf(c))).toMatchObject({ params: { path: "papers/attention.pdf", page: 3, quote: "the passage" } });
    const page = parseAddress(web);
    expect(page && namesPage(sourceAddresses({ text }), page)).toBe(true);
    expect(citesPath(text, "papers/attention.pdf")).toBe(true);
    // Only an address of the web is written, and a line of nothing else is left as it was.
    for (const bad of ["javascript:alert(1)", "https://a.example/x y", 7]) expect(docCitation(capture({ title: "T", path: "a.pdf", page: 1, web: bad }))).toBe("> — Source: T · a.pdf, page 1");
  });
  it("a note jotted about a document or a page cites it the same way", () => {
    const doc = aboutSubject({ path: "papers/a.pdf", page: 2, title: "A · B" }), page = aboutSubject({ path: "papers/a.pdf", page: 2 });
    if (!doc || !page) throw new Error("no subject");
    expect(first(String(jotInput(doc, "thought").text))).toMatchObject({ place: { kind: "document", path: "papers/a.pdf", page: 2, title: "A · B" }, quotes: [] });
    expect(first(String(jotInput(page, "thought").text)).place).toMatchObject({ path: "papers/a.pdf", page: 2 });
  });
  it("a file of the workspace, as the Agent and Canvas name it, opens in Files; without its app the line stays text", () => {
    const [lease] = citesOf("The rent is 950 a month.\n> — Source: Lease 2026.docx · Home/Lease 2026.docx · via Files");
    expect(lease).toMatchObject({ place: { kind: "file", path: "Home/Lease 2026.docx" }, words: "Lease 2026.docx · Home/Lease 2026.docx", via: "Files", quotes: [] });
    expect(citesOf("> — Source: a.csv · via Files")[0]?.place).toEqual({ kind: "file", path: "a.csv" });
    expect(citesOf("> — Source: March · Invoices/march.pdf, page 2 · via Files")[0]?.place).toMatchObject({ kind: "document", path: "Invoices/march.pdf", page: 2 });
    expect([citesOf("> — Source: Lease · Home/Lease.docx"), citesOf("> — Source: x · ../../etc/passwd.txt · via Files")]).toEqual([[], []]);
  });

  it("a file is listed under its name, and running the list again changes nothing", () => {
    const text = "# Home\n> words\n> — Source: Lease 2026.docx · Home/Lease 2026.docx · via Files", once = listMarkdown(listSources(citesOf(text)));
    expect(once).toBe("1. Lease 2026.docx · via Files");
    const at = withList(text);
    expect(at).toContain(`## Sources\n\n${once}`);
    expect(withList(at)).toBe(at);
  });

  it("a quote with its link in one block", () => {
    const c = first(`Plan\n\n${quoteBlock({ text: "roasted\n\nwithin 48 hours", title: "A [b]", url: "https://www.tide.example/a(b)" })}`);
    expect(c).toMatchObject({ form: "link", line: 6, words: "A [b] · www.tide.example", place: { kind: "page", url: "https://www.tide.example/a(b)", title: "A [b]" }, quotes: [{ from: 2, to: 4, text: "roasted within 48 hours" }] });
  });
  it("the Browser's highlights each belong to the page, through thoughts and the tag, without their colour mark", () => {
    const text = `Highlights: Walden\n\n> \u{1F7E1} Time is a stream\n\nmy thought\n\n> \u{1F535} Simplify\n\n#highlights\n\n> — Source: [Walden](https://b.example/w) · via Browser`;
    expect(first(text).quotes.map((q) => q.text)).toEqual(["Time is a stream", "Simplify"]);
    expect(openOf(first(text))).not.toHaveProperty("quote");
    expect(sourceAtLine(citesOf(text), 2)?.open).toMatchObject({ url: "https://b.example/w", quote: "Time is a stream" });
  });
  it("highlights from several pages belong to the page they stand under", () => {
    const text = "Highlights\n\n## Walden\nhttps://b.example/w\n\n> \u{1F7E1} One\n\n## Emma\nhttps://b.example/e\n\n> \u{1F7E1} Two\n\n#highlights\n\n> — Source: Browser";
    expect(citesOf(text).map((c) => [c.form, c.line, c.place.title, c.quotes.map((q) => q.text)])).toEqual([["page", 3, "Walden", ["One"]], ["page", 8, "Emma", ["Two"]]]);
  });
  it("several quotes over one source line are all its quotes, and a quote after other text is not", () => {
    const text = `> mine\n\nwords\n\n> one\n\n> two\n> — Source: [T](${URL_A})\n\n> three\n\n> four\n\n> — Source: [T](${URL_A})`;
    expect(citesOf(text).map((c) => c.quotes.map((q) => q.text))).toEqual([["two"], ["three", "four"]]);
  });
});

describe("what is not a source", () => {
  it("a line that names no place, or one that may not be opened", () => {
    for (const what of ["Browser", "Voice", "Ring buffers · via Agent", "Read report.pdf · via Agent", "report.pdf · via Reader", "Tideline, p. 12", "../up/a.pdf, page 2", "notes/plan.md", "[x](javascript:alert(1))", "[x](file:///etc/passwd)"])
      expect([what, readSource(what)]).toEqual([what, null]);
  });
  it("a source line in a code block, a list or plain text, and a link that is only part of a quote", () => {
    const line = `— Source: [T](${URL_A})`;
    for (const text of [`\`\`\`\n> ${line}\n\`\`\``, `> \`\`\`\n> ${line}\n> \`\`\``, line, `> - Source: [T](${URL_A})`, `> see [T](${URL_A})`, `> words\n> [T](${URL_A})`, `> [T](${URL_A})`]) expect([text, citesOf(text)]).toEqual([text, []]);
  });
});

describe("opening it", () => {
  const host = (apps: unknown = [{ id: "dev.mini.browser" }, { id: "dev.mini.reader" }]) => ({ apps: vi.fn(async () => apps), openView: vi.fn(), openPlain: vi.fn(), say: vi.fn() }) satisfies OpenHost;
  const page = { kind: "page", url: URL_A, quote: "q" } as const, pdf = { kind: "document", path: "a.pdf", page: 3 } as const;
  it("goes to the Browser or the Reader, naming the note's row only for a page", async () => {
    const h = host();
    await openSource(page, undefined, h); await openSource(page, "n_1", h); await openSource(pdf, "n_1", h);
    expect(h.openView.mock.calls.map(([o]) => o)).toEqual([
      { app: "dev.mini.browser", view: "main", slot: "pane", params: { url: URL_A, quote: "q" } },
      { app: "dev.mini.browser", view: "main", slot: "pane", params: { url: URL_A, quote: "q", kinFrom: "n_1" } },
      { app: "dev.mini.reader", view: "main", slot: "pane", params: { path: "a.pdf", page: 3 } },
    ]);
  });
  it("without the app a page opens as a plain link and a PDF is said, off or missing; a list that cannot be read stops nothing", async () => {
    const none = host([{ id: "dev.mini.notes" }]);
    await openSource(page, undefined, none); await openSource(pdf, undefined, none);
    expect(none.openView).not.toHaveBeenCalled();
    expect(none.openPlain).toHaveBeenCalledExactlyOnceWith(URL_A);
    expect(none.say).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("not installed"));
    const off = host([{ id: "dev.mini.reader", enabled: false }]);
    await openSource(pdf, undefined, off);
    expect(off.say).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("turned off"));
    const away = { ...host(), apps: vi.fn(async () => { throw new Error("offline"); }) };
    await openSource(pdf, undefined, away);
    expect(away.openView).toHaveBeenCalledOnce();
  });
});

const NOTE = `Reading

> one

> — Source: [Ring buffers](${URL_A}) · via Browser

> two

> — Source: Attention · papers/deep/attention.pdf, page 5 · via Reader

> three

> — Source: [Ring buffers, again](http://www.github.com/acme/ring/) · via Browser

> four

> — Source: Attention · papers/deep/attention.pdf, page 3 · via Reader`;
const LIST = `1. [Ring buffers](${URL_A}) · github.com\n2. Attention · attention.pdf, pages 3 and 5`;

describe("the list of sources", () => {
  it("has each page and PDF once, with its pages and quotes, and opens a PDF at its first cited page", () => {
    const list = listOf(NOTE);
    expect(list.map((s) => [s.title, detailOf(s)])).toEqual([["Ring buffers", "github.com · 2 quotes"], ["Attention", "attention.pdf · pages 3 and 5 · 2 quotes"]]);
    expect(list[1]?.open).toMatchObject({ page: 3 });
    expect(list[1]?.quotes[0]?.open).toMatchObject({ page: 5, quote: "two" });
    expect(pagesWords([1, 2, 9])).toBe("pages 1, 2 and 9");
  });
  it("is written at the end once, without the folders a PDF is in, and running it again changes nothing", () => {
    expect(listMarkdown(listOf(NOTE))).toBe(LIST);
    const made = withList(`${NOTE}\n\n`);
    expect(made).toBe(`${NOTE}\n\n## Sources\n\n${LIST}`);
    expect(listOf(made)).toHaveLength(2);
    expect(listEdit(made, listOf(made))).toBeNull();
  });
  it("is updated in place, keeping the person's own lines under it and the sections after it", () => {
    const made = `${withList(NOTE)}\n3. Smith, a book\n- [my page](https://mine.example/x)\n\n## Later\n\nwords`;
    const grown = made.replace("\n\n## Sources", "\n\n> five\n\n> — Source: [New](https://new.example/p) · via Browser\n\n## Sources");
    const now = withList(grown);
    expect(now.split("## Sources").length).toBe(2);
    expect(now).toContain(`## Sources\n\n${LIST}\n3. [New](https://new.example/p) · new.example\n4. Smith, a book\n- [my page](https://mine.example/x)\n\n## Later\n\nwords`);
    expect(withList(now)).toBe(now);
  });
  it("drops a line it wrote for a source that is gone", () => {
    const now = withList(withList(NOTE).replace("> — Source: [Ring buffers](https://github.com/acme/ring) · via Browser", "").replace("> — Source: [Ring buffers, again](http://www.github.com/acme/ring/) · via Browser", ""));
    expect(now.endsWith("## Sources\n\n1. Attention · attention.pdf, pages 3 and 5")).toBe(true);
  });
  it("leaves a note titled Sources, a Sources section with prose, and one in a code block alone", () => {
    const quote = `> q\n\n> — Source: [T](${URL_A})`;
    for (const text of [`# Sources\n\n${quote}`, `${quote}\n\n## Sources\n\nI should ask Sam.`, `${quote}\n\n\`\`\`\n## Sources\n\`\`\``]) {
      expect(hasList(text)).toBe(false);
      expect(withList(text)).toBe(`${text}\n\n## Sources\n\n1. [T](${URL_A}) · github.com`);
    }
  });
});

describe("adding a capture to a note", () => {
  const web = (selection: string) => capture({ url: URL_A, title: "Ring", selection, app: "Browser" });
  const cite = `> — Source: [Ring](${URL_A}) · via Browser`;
  it("a second quote from the same place joins the first above one source line, which stays last", () => {
    const one = addedText("Note", web("one"), "clip", ""), two = addedText(one, web("two\n\nmore"), "clip", "");
    expect(two).toBe(`Note\n\n> one\n\n> two\n>\n> more\n\n${cite}`);
    expect(first(two).quotes.map((q) => q.text)).toEqual(["one", "two more"]);
  });
  it("does not join another page of the PDF, a quote with a line of the person's own, or a source with no quote right above", () => {
    const pdf = (page: number) => capture({ title: "A", selection: "q", path: "p/a.pdf", page, app: "Reader" });
    const base = addedText("Note", pdf(1), "clip", "");
    expect(addedText(base, pdf(2), "clip", "").match(/Source:/g)).toHaveLength(2);
    expect(addedText(base, pdf(1), "clip", "mine")).toBe(`${base}\n\nmine\n\n> q\n\n> — Source: A · p/a.pdf, page 1 · via Reader`);
    const tagged = `Note\n\n> q\n\n#highlights\n\n${cite}`;
    expect(addedText(tagged, web("two"), "clip", "")).toBe(`${tagged}\n\n> two\n\n${cite}`);
  });
  it("goes under a chosen heading, before the next one, and joins there too", () => {
    const note = "# Trip\n\nintro\n\n## Food\n\n- soup\n\n## Trains\n\nlate", food = headingsToAddUnder(note)[1];
    const made = addedText(note, web("one"), "clip", "", food?.at);
    expect(made).toBe(`# Trip\n\nintro\n\n## Food\n\n- soup\n\n> one\n\n${cite}\n\n## Trains\n\nlate`);
    expect(addedText(made, web("two"), "clip", "", food?.at)).toContain(`> one\n\n> two\n\n${cite}\n\n## Trains`);
    expect(addedText(note, web("one"), "clip", "", headingsToAddUnder(note)[2]?.at)).toBe(`${note}\n\n> one\n\n${cite}`);
  });
  it("at the end goes before a source list that closes the note; that heading is not offered", () => {
    const note = withList(NOTE), at = endBeforeList(note), made = addedText(note, web("z"), "clip", "");
    expect(note.slice(at)).toMatch(/^## Sources/);
    expect(made.endsWith(`> z\n\n${cite}\n\n## Sources\n\n${LIST}`)).toBe(true);
    expect(headingsToAddUnder(`# T\n\n${note}`)).toEqual([]);
  });
  it("offers headings from two on, and refuses a note that would be too long", () => {
    expect(headingsToAddUnder("# One\n\ntext")).toEqual([]);
    expect(headingsToAddUnder("# One\n\n## Two").map((h) => h.title)).toEqual(["One", "Two"]);
    expect(() => addedText(`${"x".repeat(MAX_TEXT - 20)}\n\n## End`, web("one"), "clip", "", 0)).toThrow("too long");
  });
});

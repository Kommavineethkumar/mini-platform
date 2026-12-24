// About this file (Labs): which links lead to a file and what they say after it moved, what is known of where it came from, and the
// sentences. No host and no view.
import { describe, expect, it } from "vitest";
import { createLooker, wordsFor, type LookIo, type NoteFound } from "../src/story/look";
import { mendAll, unmend, type MendIo } from "../src/story/mending";
import { followed, madeFrom, readOrigin, renamed, savedNote, webAddress, type Origin } from "../src/story/origin";
import { brokenIn, howOf, lineAt, mend, movesOf, placesOf, refsIn } from "../src/story/refs";
import { brokenWords, dayWords, linesOf, mendedWords, verdictOf, type Broken, type Known, type Looked, type Use } from "../src/story/words";
import { noteText, noteWith } from "../../browser/src/collect/note";

const to = (text: string, doc: string | null, files: string[], how: "markdown" | "html" | "plain" = "markdown") => refsIn(text, how, doc, placesOf(files)).map((ref) => ref.to);

describe("which file a link means", () => {
  it("counts from the text's own folder first, then from the top", () => {
    const files = ["plan.pdf", "Trip/plan.pdf", "Trip/notes.md", "Pictures/a.png"];
    expect(to("[x](plan.pdf)", "Trip/notes.md", files)).toEqual(["Trip/plan.pdf"]);
    expect(to("[x](../plan.pdf) [y](/plan.pdf)", "Trip/notes.md", files)).toEqual(["plan.pdf", "plan.pdf"]);
    expect(to("![x](Pictures/a.png)", "Trip/notes.md", files)).toEqual(["Pictures/a.png"]);
    expect(to("![x](Pictures/a.png) [x](plan.pdf)", null, files)).toEqual(["Pictures/a.png", "plan.pdf"]);
    expect(to("[x](../../plan.pdf)", "Trip/notes.md", files)).toEqual([]);
  });
  it("reads coded names, spaces in angle brackets, brackets in names, places in a file and titles", () => {
    const files = ["Floor plan (2).png", "Café 屋台.pdf", "C# notes.md"];
    expect(to("![p](Floor%20plan%20%282%29.png)", null, files)).toEqual(["Floor plan (2).png"]);
    expect(to("![p](<Floor plan (2).png>)", null, files)).toEqual(["Floor plan (2).png"]);
    expect(to("[p](Caf%C3%A9%20屋台.pdf#page=3 \"Menu\")", null, files)).toEqual(["Café 屋台.pdf"]);
    expect(to("[c]: <C# notes.md>\n[d](C%23%20notes.md)", null, files)).toEqual(["C# notes.md", "C# notes.md"]);
    expect(to("[![p](<Floor plan (2).png>)](Caf%C3%A9%20屋台.pdf)", null, files)).toEqual(["Floor plan (2).png", "Café 屋台.pdf"]);
  });
  it("takes other capitals only where no file has the exact name", () => {
    expect(to("[x](PLAN.pdf)", null, ["plan.pdf"])).toEqual(["plan.pdf"]);
    expect(to("[x](PLAN.pdf)", null, ["plan.pdf", "PLAN.pdf"])).toEqual(["PLAN.pdf"]);
  });
  it("leaves alone web addresses, scripts, code and what is not there", () => {
    const files = ["plan.pdf", "a.md"];
    expect(to("[x](https://a.example/plan.pdf) [y](javascript:plan.pdf) [z](//plan.pdf) [q](#plan.pdf) [n](other.pdf)", null, files)).toEqual([]);
    expect(to("`[x](plan.pdf)`\n```\n[x](plan.pdf)\n```\n[x](plan.pdf)", null, files)).toEqual(["plan.pdf"]);
  });
  it("reads double brackets by name, and only when one file has it", () => {
    expect(to("[[Plan]] ![[a.png|small]] [[Trip/Plan#Day one]]", "x.md", ["Trip/Plan.md", "Pictures/a.png"])).toEqual(["Trip/Plan.md", "Pictures/a.png", "Trip/Plan.md"]);
    expect(to("[[Plan]]", "x.md", ["A/Plan.md", "B/Plan.md"])).toEqual([]);
  });
  it("reads a web page's own links", () => {
    expect(to("<a href=\"plan%20b.pdf\">x</a> <img src='img/a&amp;b.png'>", "site/index.html", ["site/plan b.pdf", "site/img/a&b.png"], "html")).toEqual(["site/plan b.pdf", "site/img/a&b.png"]);
    expect(howOf("a.csv")).toBeNull();
  });
  it("stays quick on a long text made to be slow", () => {
    const began = Date.now();
    for (const nasty of ["[".repeat(60_000), "](".repeat(40_000), "`".repeat(60_000), "](<".repeat(30_000), "[[a".repeat(30_000), "](((((".repeat(20_000), "```\n".repeat(20_000)]) refsIn(nasty, "markdown", "a.md", placesOf(["a.md"]));
    expect(Date.now() - began).toBeLessThan(3000);
  });
});

/** The text after `from` became `to`, where `files` are the files as they are now. */
const moved = (text: string, doc: string | null, files: string[], ...all: [string, string | null][]) => mend(text, "markdown", doc, placesOf(files), movesOf(all.map(([from, now]) => ({ from, to: now }))));

describe("putting a link right", () => {
  it("writes the new name the way the old one was written", () => {
    expect(moved("See [the plan](plan-final-2.pdf#page=2 \"Plan\"), ![x](<plan-final-2.pdf>)", null, ["Lisbon plan (May).pdf"], ["plan-final-2.pdf", "Lisbon plan (May).pdf"]).text)
      .toBe("See [the plan](Lisbon%20plan%20%28May%29.pdf#page=2 \"Plan\"), ![x](<Lisbon plan (May).pdf>)");
    expect(moved("[a](./old.pdf) [b](/Trip/old.pdf) [c](../Trip/old.pdf)", "Trip/n.md", ["Trip/new.pdf", "Trip/n.md"], ["Trip/old.pdf", "Trip/new.pdf"]).text).toBe("[a](./new.pdf) [b](/Trip/new.pdf) [c](new.pdf)");
    expect(moved("[a](caf%C3%A9.pdf)", null, ["menü é.pdf"], ["café.pdf", "menü é.pdf"]).text).toBe("[a](men%C3%BC%20%C3%A9.pdf)");
    expect(mend("<img src=\"a.png\">", "html", "i.html", placesOf(["i.html", "x/b & \"c\".png"]), movesOf([{ from: "a.png", to: "x/b & \"c\".png" }])).text).toBe("<img src=\"x/b%20&amp;%20%22c%22.png\">");
  });
  it("follows a move to another folder, and a folder with all that is in it", () => {
    expect(moved("[a](plan.pdf)", "Trip/n.md", ["Archive/plan.pdf", "Trip/n.md"], ["Trip/plan.pdf", "Archive/plan.pdf"]).text).toBe("[a](../Archive/plan.pdf)");
    const many = moved("[a](Trip/plan.pdf) ![b](Trip/img/x.png) and Trip/plan.pdf, page 3. A Trip/ of its own.", null, ["Lisbon/plan.pdf", "Lisbon/img/x.png"], ["Trip", "Lisbon"]);
    expect(many).toEqual({ text: "[a](Lisbon/plan.pdf) ![b](Lisbon/img/x.png) and Lisbon/plan.pdf, page 3. A Trip/ of its own.", count: 3, left: 0 });
  });
  it("puts right the links of a text that itself moved", () => {
    expect(moved("[a](plan.pdf) [b](/plan.pdf)", "Old/n.md", ["Trip/plan.pdf", "plan.pdf", "Old/n.md"], ["Trip/n.md", "Old/n.md"]).text).toBe("[a](../Trip/plan.pdf) [b](/plan.pdf)");
    // Text and file moved together: nothing to do.
    expect(moved("[a](plan.pdf)", "Lisbon/n.md", ["Lisbon/plan.pdf", "Lisbon/n.md"], ["Trip", "Lisbon"]).count).toBe(0);
  });
  it("leaves alone a link that means another file, a bare name in a sentence and code", () => {
    const text = "[a](plan.pdf) then plan.pdf said so\n```\n[c](Trip/plan.pdf) Trip/plan.pdf\n```";
    expect(moved(text, "Work/n.md", ["Work/plan.pdf", "Work/n.md", "new.pdf"], ["plan.pdf", "new.pdf"])).toEqual({ text, count: 0, left: 0 });
  });
  it("puts right a whole path in words, not one that is part of a longer one", () => {
    expect(moved("> — Source: Lease · Lease.pdf, page 2\nOld/Lease.pdf and Trip/a.pdf.bak, Trip/a.pdf.", null, ["b.pdf", "Contract.pdf"], ["Lease.pdf", "Contract.pdf"], ["Trip/a.pdf", "b.pdf"]).text)
      .toBe("> — Source: Lease · Contract.pdf, page 2\nOld/Lease.pdf and Trip/a.pdf.bak, b.pdf.");
  });
  it("keeps double brackets as they are written, and leaves one that cannot hold the name", () => {
    expect(moved("[[Plan]] [[Trip/Plan|the plan]] ![[Plan.md]]", "x.md", ["Trip/Lisbon.md", "x.md"], ["Trip/Plan.md", "Trip/Lisbon.md"]).text).toBe("[[Lisbon]] [[Trip/Lisbon|the plan]] ![[Lisbon.md]]");
    expect(moved("[[Plan]]", "x.md", ["C# [1].md", "x.md"], ["Plan.md", "C# [1].md"])).toEqual({ text: "[[Plan]]", count: 0, left: 1 });
    // Moved, not renamed: a bare name still finds it.
    expect(moved("[[Plan]]", "x.md", ["Archive/Plan.md", "x.md"], ["Plan.md", "Archive/Plan.md"]).count).toBe(0);
  });
  it("finds, but cannot put right, a link to what is in Trash", () => {
    const places = placesOf(["x.md"]), moves = movesOf([{ from: "a.pdf", to: null }]);
    expect(brokenIn("[a](a.pdf)", "markdown", "x.md", places, moves)).toMatchObject([{ to: null }]);
    expect(mend("[a](a.pdf)", "markdown", "x.md", places, moves)).toMatchObject({ text: "[a](a.pdf)", count: 0, left: 1 });
  });
  it("never writes a name that would read as a kind of address", () => {
    expect(moved("[a](x.pdf)", null, ["data:text.pdf"], ["x.pdf", "data:text.pdf"]).text).toBe("[a](./data:text.pdf)");
  });
});

it("says the line a link stands on without its marks, and which line it is", () => {
  const text = "# Lisbon\n\n- [ ] Print **the** [plan](plan.pdf) before we go\n| a.pdf | Rent |  |";
  expect(lineAt(text, text.indexOf("plan.pdf"))).toEqual({ line: 2, words: "Print the plan before we go", said: "- [ ] Print **the** [plan](plan.pdf) before we go" });
  expect(lineAt(text, text.indexOf("a.pdf |")).words).toBe("a.pdf · Rent");
  const long = lineAt(`${"early words ".repeat(20)}HERE${" later words".repeat(20)}`, 240).words;
  expect(long).toContain("HERE"); expect(long.length).toBeLessThan(114); expect(long).toMatch(/^….*…$/);
});

describe("the record of where a file came from", () => {
  it("only keeps a web address, and a title without what cannot be seen", () => {
    expect(readOrigin({ path: "a.pdf", at: 5, url: "https://a.example/x?p=1#top", title: "Lease\u202e\u0000 of\nflat", by: "dev.mini.browser" })).toEqual({ path: "a.pdf", at: 5, url: "https://a.example/x?p=1", title: "Lease of flat", by: "dev.mini.browser" });
    for (const url of ["javascript:alert(1)", "file:///etc/passwd", "https://a.example/\njavascript:x", "data:text/html,x", " https://a.example", "https://", "https://a b.example/", 7]) expect(webAddress(url)).toBeUndefined();
    expect(webAddress("https://me:secret@a.example/x")).toBe("https://a.example/x");
    expect(readOrigin({ path: "a.pdf", at: 5, url: "javascript:alert(1)", title: "Press me" })).toEqual({ path: "a.pdf", at: 5 });
  });
  it("lets go of what is not shaped like one", () => {
    for (const bad of [null, 4, "x", {}, { path: "../x" }, { path: "/etc/passwd" }, { path: "a\u0000b" }]) expect(readOrigin(bad)).toBeNull();
    expect(readOrigin({ path: "a", at: -1, how: "stolen", of: ["b"], was: [{ path: "../c", until: 4 }, null, { path: "d", until: "x" }], more: 1e99, size: NaN })).toEqual({ path: "a" });
  });
  it("goes along with a move, also where it names the file it was made from", () => {
    const row = madeFrom("Trip/small.jpg", "ready", ["Trip/big.jpg"], 5), move = (path: string) => path.replace(/^Trip\//, "Lisbon/");
    expect(followed(row, move)).toMatchObject({ path: "Lisbon/small.jpg", of: ["Lisbon/big.jpg"] });
    expect(followed(row, (path) => path)).toBe(row);
  });
  it("remembers the names a file had, and forgets one that it has again", () => {
    const once = renamed(null, "a.pdf", "b.pdf", 5) as Origin, twice = renamed({ ...once, path: "c.pdf" }, "b.pdf", "c.pdf", 6) as Origin;
    expect(twice.was).toEqual([{ path: "a.pdf", until: 5 }, { path: "b.pdf", until: 6 }]);
    expect(renamed({ ...once, path: "a.pdf" }, "b.pdf", "a.pdf", 6)?.was).toEqual([{ path: "b.pdf", until: 6 }]);
  });
  it("reads the note that came with files saved from a page", () => {
    const at = new Date(2026, 11, 12, 9), page = { title: "Course *materials* [week 3] | Fernhill", url: "https://www.fernhill.example/course_(3)", at };
    const first = noteText("Course", page, [{ name: "Slides_3.pdf", said: "Slides, week 3", leaf: "s3.pdf" }]);
    expect(savedNote(first, "Slides_3.pdf")).toEqual({ url: "https://www.fernhill.example/course%5F%283%29", title: page.title, said: "Slides, week 3", at: new Date(2026, 11, 12, 12).getTime() });
    expect(savedNote(first, "Other.pdf")).toBeNull();
    const more = noteWith(first, { ...page, at: new Date(2026, 11, 20) }, [{ name: "Slides 4.pdf", said: "", leaf: "" }]);
    expect(new Date(savedNote(more, "Slides 4.pdf")?.at ?? 0).getDate()).toBe(20);
    expect(savedNote("# Mine\n\n| Slides_3.pdf | x |", "Slides_3.pdf")).toBeNull();
    expect(savedNote(first.replace(/\]\(https[^)]+\)/, "](javascript:alert)"), "Slides_3.pdf")).toBeNull();
  });
});

const NOW = new Date(2026, 11, 24, 15).getTime(), ago = (days: number, hours = 0) => NOW - days * 86_400_000 - hours * 3_600_000;
const known = (more: Partial<Known>): Known => ({ path: "Trip/plan.pdf", now: NOW, origin: null, uses: [], versions: [], shared: [], copies: [], made: [], there: () => true, ...more });
const said = (more: Partial<Known>) => linesOf(known(more)).map((line) => [line.parts.map((part) => (typeof part === "string" ? part : part.strong)).join(""), line.sub].filter(Boolean).join(" | "));

describe("the sentences", () => {
  it("says days the way people do", () => {
    expect([0, 1, 3, 7, 40, 400].map((days) => dayWords(ago(days), NOW))).toEqual(["today", "yesterday", "on Monday", "on 17 December", "on 14 November", "on 19 November 2025"]);
  });
  it("tells a whole story: what uses it, then what happened, newest first", () => {
    expect(said({
      size: 10, mtime: ago(2), versions: [ago(2), ago(3), ago(5)], shared: [{ id: "f", team: "Fernhill", at: ago(3) }], copies: ["Archive/plan.pdf"], made: [{ path: "Trip/plan 1.pdf", at: ago(1) }],
      origin: { path: "Trip/plan.pdf", at: ago(12), url: "https://www.fernhill.example/x", title: "Course materials", size: 10, was: [{ path: "Trip/plan-final-2.pdf", until: ago(4) }] },
      uses: [{ kind: "note", id: "n", title: "Lisbon plan", words: "Print the plan" }, { kind: "task", id: "t", title: "Send lease", column: "To do", done: false }, { kind: "file", path: "Trip/list.md", words: "" }],
    })).toEqual([
      "In the note “Lisbon plan” | Print the plan", "On the task “Send lease” | To do", "In “list.md”", "One of 2 copies that are the same. The other is in Archive",
      "“plan 1.pdf” was made from it yesterday", "Last changed on Tuesday | 3 earlier versions are kept, the last from Tuesday", "Shared with Fernhill on Monday", "It was called “plan-final-2.pdf” until Sunday", "Saved from “Course materials” on 12 December | fernhill.example",
    ]);
  });
  it("says only what is known, and whether it changed since", () => {
    expect(said({})).toEqual([]);
    expect(said({ mtime: ago(3) })).toEqual(["Last changed on Monday"]);
    const origin = { path: "Trip/plan.pdf", at: ago(3), how: "keep" as const, of: ["Lease.pdf"], size: 10 };
    expect(said({ size: 10, mtime: ago(3), origin })).toEqual(["Made from “Lease.pdf” on Monday | Not changed since"]);
    expect(said({ size: 12, mtime: ago(1), origin })).toEqual(["Last changed yesterday", "Made from “Lease.pdf” on Monday | It has changed since"]);
    expect(said({ origin, there: () => false })).toEqual(["Made from “Lease.pdf” on Monday | That file is no longer there"]);
    expect(linesOf(known({ origin, there: () => false }))[0]?.go).toBeUndefined();
    expect(said({ origin: { path: "x", at: ago(0), how: "photos", of: ["1.jpg", "2.jpg", "3.jpg", "4.jpg"], more: 3 } })).toEqual(["Made from “1.jpg”, “2.jpg” and 5 more today"]);
    expect(said({ origin: { path: "x", at: ago(0), by: "dev.other.thing" } })).toEqual([]);
  });
  it("answers what uses it, and never more than it looked at", () => {
    const looked: Looked = { files: 38, left: 0, notes: "yes", tasks: "yes", disk: true }, note: Use = { kind: "note", id: "n", title: "x", words: "" };
    expect(verdictOf([], looked)).toEqual({ used: false, said: "Nothing Mini knows of uses it", sub: "Looked in your notes, your tasks and 38 text files." });
    expect(verdictOf([note, { ...note, id: "m" }, { kind: "task", id: "t", title: "x", column: "", done: false }], looked).said).toBe("2 notes and 1 task point to it");
    expect(verdictOf([note], looked).said).toBe("1 note points to it");
    expect(verdictOf([{ ...note, unsure: 2 }], looked).said).toBe("One place names a file called this");
    expect(verdictOf([], { ...looked, notes: "no", tasks: "none", left: 12 })).toEqual({ used: false, said: "Nothing found that uses it", sub: "Looked in 38 text files. Could not look in your notes and 12 more text files." });
    for (const v of [verdictOf([], looked), verdictOf([note], looked)]) expect(`${v.said} ${v.sub}`).not.toMatch(/safe/i);
  });
  it("says in one line what lost its link", () => {
    const note: Broken = { kind: "note", id: "n", title: "Lisbon plan", count: 1, can: true, word: "plan.pdf" }, file: Broken = { kind: "file", path: "Trip/list.md", count: 2, can: true }, task: Broken = { kind: "task", id: "t", title: "Send lease", count: 1, can: false };
    expect(brokenWords([note], [{ from: "plan-2.pdf", to: "plan.pdf" }])).toBe("“Lisbon plan” links to “plan.pdf” by its old name.");
    expect(brokenWords([note, file], [{ from: "plan.pdf", to: "Trip/plan.pdf" }])).toBe("“Lisbon plan” and “list.md” link to “plan.pdf” by its old place.");
    expect(brokenWords([task], [{ from: "plan.pdf", to: null }])).toBe("The task “Send lease” links to “plan.pdf”, which is in Trash now.");
    expect(brokenWords([note, file, task], [{ from: "a", to: "b" }, { from: "c", to: "d" }])).toBe("“Lisbon plan” and 2 more link to files you just moved by its old place.".replace("its", "their"));
    expect(mendedWords([note], [])).toBe("Updated the link in “Lisbon plan”.");
    expect(mendedWords([note], [{ what: file, why: "It has edits that are not saved." }])).toBe("Updated the link in “Lisbon plan”. “list.md” is as it was. It has edits that are not saved.");
  });
});

// ---- looking and putting right, over a small made-up disk and notebook
function world(files: Record<string, string>, notes: NoteFound[] = [], tasks: Record<string, { id: string; title: string }[]> = {}) {
  const reads: string[] = [];
  const io: LookIo = {
    async list(folder) {
      const names = new Map<string, { path: string; kind: string }>();
      for (const path of Object.keys(files)) if (!folder || path.startsWith(`${folder}/`)) { const rest = path.slice(folder ? folder.length + 1 : 0), [name = ""] = rest.split("/"); names.set(name, { path: folder ? `${folder}/${name}` : name, kind: rest.includes("/") ? "dir" : "file" }); }
      return { entries: [...names].map(([name, { path, kind }]) => ({ name, path, kind, size: files[path]?.length ?? 0, mtime: 5, hidden: false, blocked: false })) };
    },
    text: async (path) => { reads.push(path); return files[path] ?? ""; },
    piece: async (path) => ({ data: files[path] ?? "", size: files[path]?.length ?? 0 }),
    notes: async (words) => notes.filter((n) => words.toLowerCase().split(" ").every((w) => n.text.toLowerCase().includes(w))),
    tasks: async (path) => (tasks[path] ?? []).map((t) => ({ ...t, column: "To do", done: false })),
  };
  return { io, reads, looker: createLooker(io) };
}
const go = () => false;

describe("looking", () => {
  it("finds the notes, texts and tasks that point to a file, its copies and nothing else", async () => {
    const w = world({ "Trip/plan (2).pdf": "same bytes", "Archive/p.pdf": "same bytes", "Trip/list.md": "- [Plan](plan%20%282%29.pdf)", "Trip/other.md": "[x](plan.pdf)", "costs.csv": "file,cost\nTrip/plan (2).pdf,4" },
      [{ id: "n", title: "Lisbon plan", text: "Lisbon plan\nSee [it](Trip/plan%20%282%29.pdf)", updatedAt: 1 }, { id: "m", title: "Else", text: "plan 2 .pdf", updatedAt: 1 }], { "Trip/plan (2).pdf": [{ id: "t", title: "Send it" }], "old.pdf": [{ id: "t", title: "Send it" }, { id: "u", title: "Older" }] });
    const out = await w.looker.uses("Trip/plan (2).pdf", ["old.pdf"], go);
    expect(out.uses).toMatchObject([{ kind: "note", id: "n", words: "See it", line: "1:See [it](Trip/plan%20%282%29.pdf)" }, { kind: "task", id: "t" }, { kind: "task", id: "u", old: "old.pdf" }, { kind: "file", path: "Trip/list.md" }, { kind: "file", path: "costs.csv", words: "Trip/plan (2).pdf,4" }]);
    expect(out.uses[1]).not.toHaveProperty("old");
    expect(out.copies).toEqual(["Archive/p.pdf"]);
    expect(out.looked).toEqual({ files: 3, left: 0, notes: "yes", tasks: "yes", disk: true });
  });
  it("says it is not sure where a bare name fits more than one file", async () => {
    const w = world({ "A/plan.pdf": "1", "B/plan.pdf": "2", "x.md": "see plan.pdf" });
    expect((await w.looker.uses("A/plan.pdf", [], go)).uses).toMatchObject([{ kind: "file", path: "x.md", unsure: 2 }]);
  });
  it("does not take the note that came with saved files for something that uses them", async () => {
    const readme = noteText("Course", { title: "Course", url: "https://a.example/c", at: new Date(NOW) }, [{ name: "a.pdf", said: "A", leaf: "a.pdf" }]);
    const out = await world({ "Course/a.pdf": "1", "Course/README.md": readme }).looker.uses("Course/a.pdf", [], go);
    expect(out.uses).toEqual([]); expect(out.note?.url).toBe("https://a.example/c");
  });
  it("reads a text again only when it changed, and says when an app could not be asked", async () => {
    const w = world({ "a.pdf": "1", "x.md": "[a](a.pdf)" });
    await w.looker.uses("a.pdf", [], go); w.looker.stale(); await w.looker.uses("a.pdf", [], go);
    expect(w.reads).toEqual(["x.md"]);
    w.io.notes = async () => { throw new Error("no"); }; w.io.tasks = async () => null;
    expect((await w.looker.uses("a.pdf", [], go)).looked).toMatchObject({ notes: "no", tasks: "none" });
  });
  it("splits a name into the words a coded link still holds", () => { expect(wordsFor("Trip/Floor plan (2).png")).toBe("Floor plan 2 .png"); expect(wordsFor("屋台.pdf")).toBe("屋台.pdf"); });
});

describe("putting links right in the texts", () => {
  const setup = () => {
    const files: Record<string, string> = { "new.pdf": "1", "x.md": "[a](old.pdf)", "y.md": "[a](old.pdf) [b](old.pdf)" }, notes = [{ id: "n", title: "Lisbon", text: "Lisbon\n[a](old.pdf)", updatedAt: 7 }];
    const w = world(files, notes), drafts = new Set<string>();
    const io: MendIo = {
      holdsDraft: (path) => drafts.has(path), words: (e) => (e as Error).message,
      readFile: async (path) => ({ text: files[path] ?? "", mark: files[path] ?? "" }),
      writeFile: async (path, text, mark) => { if (files[path] !== mark) throw Object.assign(new Error("stale"), { code: "conflict" }); files[path] = text; return text; },
      readNote: async (id) => { const n = notes.find((one) => one.id === id); return n ? { text: n.text, mark: String(n.updatedAt) } : null; },
      writeNote: async (id, text, mark) => { const n = notes.find((one) => one.id === id); if (!n || String(n.updatedAt) !== mark) throw Object.assign(new Error("stale"), { code: "conflict" }); n.text = text; n.updatedAt++; return String(n.updatedAt); },
    };
    return { files, notes, w, io, drafts, moves: movesOf([{ from: "old.pdf", to: "new.pdf" }]) };
  };
  it("changes each, and Undo puts back only what nobody changed since", async () => {
    const s = setup(), broken = await s.w.looker.broken(s.moves, go);
    expect(broken).toMatchObject([{ kind: "note", id: "n", count: 1, can: true, word: "old.pdf" }, { kind: "file", path: "x.md", count: 1 }, { kind: "file", path: "y.md", count: 2 }]);
    const out = await mendAll(broken, await s.w.looker.places(), s.moves, s.io);
    expect(out.left).toEqual([]);
    expect([s.notes[0]?.text, s.files["x.md"], s.files["y.md"]]).toEqual(["Lisbon\n[a](new.pdf)", "[a](new.pdf)", "[a](new.pdf) [b](new.pdf)"]);
    s.files["x.md"] = "written since";
    expect(await unmend(out.done, s.io)).toEqual({ back: 2, left: 1 });
    expect([s.notes[0]?.text, s.files["x.md"], s.files["y.md"]]).toEqual(["Lisbon\n[a](old.pdf)", "written since", "[a](old.pdf) [b](old.pdf)"]);
  });
  it("leaves a file with unsaved edits and one that no longer links there, and says why", async () => {
    const s = setup(), broken = await s.w.looker.broken(s.moves, go);
    s.drafts.add("x.md"); s.files["y.md"] = "nothing here"; (s.notes[0] as NoteFound).text = "gone";
    const out = await mendAll(broken, await s.w.looker.places(), s.moves, s.io);
    expect(out.done).toEqual([]);
    expect(out.left.map((l) => l.why)).toEqual(["It changed in the meantime.", "It has edits that are not saved.", "It changed in the meantime."]);
    expect(s.files["x.md"]).toBe("[a](old.pdf)");
  });
});

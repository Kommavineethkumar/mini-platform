// @vitest-environment happy-dom
// Files from other tools read into notes: made-up exports in each tool's shape, the round trip of Notes' own, and hostile files.
import { zipFile } from "@mini/bring/zip";
import { describe, expect, it, vi } from "vitest";
import { MAX_TEXT, extractTags, type Note } from "../src/core";
import { miniFile, readMiniFile } from "../src/bring/miniFile";
import { markOf } from "../src/bring/model";
import { behindWords, marksOf, planImport, prepare } from "../src/bring/plan";
import { readNotes, type Reading } from "../src/bring/read";
import { allNotes } from "../src/bring/desk";
import { enex, enml, EVERNOTE, file, KEEP, NOTION, OBSIDIAN, PNG, zip } from "./bring.files";

const texts = (r: Reading, folderTags = true): Record<string, string> => Object.fromEntries(prepare(r, folderTags).notes.map((n) => [n.title, n.note.text]));
const draft = (r: Reading, title: string) => prepare(r, true).notes.find((n) => n.title === title)?.note;

describe("Obsidian", () => {
  it("brings the notes of a vault with their links, tags, properties and folders, and says what stays behind", async () => {
    const r = await readNotes([zip("Vault.zip", OBSIDIAN)]);
    expect(r.tool).toBe("obsidian");
    const t = texts(r);
    expect(t["Garden plan"]).toBe("# Garden plan\n\naliases: Plot\nstatus: draft\n\nBeds along the fence. See [[Seeds]] and [[Kitchen refit|the tiles]].\n\n(Picture: bed layout.png)\n[[Seeds]]\n`[[not a link]]`\n\nTags: 2026/spring\n#garden");
    // The file's name is the title others link to, so it goes above another heading.
    expect(t.Seeds).toBe("# Seeds\n\n# What to sow\n\n- [ ] Beans\n- [x] Peas #garden");
    expect(t["Kitchen refit"]).toContain("Quote (File: quote.pdf) and [[Garden plan|the plan]], [shop](https://example.com/shop).");
    expect(t["Kitchen refit"]).toMatch(/\n\n#Projects$/);
    expect(texts(r, false)["Kitchen refit"]).not.toContain("#Projects");
    expect(draft(r, "Garden plan")?.createdAt).toBe(new Date(2025, 2, 1).getTime());
    expect(behindWords(r.behind)).toEqual(["1 picture and 1 other file do not come along. The text says where they were."]);
    expect(r.left).toEqual([]);
  });

  it("reads a dropped folder as it reads the ZIP, with the files' own dates", async () => {
    const r = await readNotes(OBSIDIAN.map(([path, body]) => file(path, body as string)));
    expect(Object.keys(texts(r)).sort()).toEqual(["Garden plan", "Kitchen refit", "Seeds"]);
    expect(draft(r, "Seeds")?.updatedAt).toBe(Date.UTC(2025, 2, 4));
  });
});

describe("Notion", () => {
  it("takes the ids off the names, links the pages, makes a small database a table and keeps the pages in order", async () => {
    const r = await readNotes([zip("Export.zip", NOTION)]);
    expect(r.tool).toBe("notion");
    const t = texts(r);
    expect(t.Home).toBe("# Home\n\nWelcome. [[Trips: the long title that Notion cuts in the name|Trips]] and [[Reading list]]\n\n💡 Remember");
    expect(t["Reading list"]).toBe("# Reading list\n\n| Name | Status |\n| --- | --- |\n| [[Dune]] | Read |\n| Emma \\| notes | =1+1 |\n\n#Home");
    expect(t.Dune).toMatch(/#Home\/Reading-list$/);
    const trips = draft(r, "Trips: the long title that Notion cuts in the name");
    expect(trips?.text).toContain("(Picture: Untitled)");
    expect(trips?.createdAt).toBe(new Date(2025, 7, 16, 15, 22).getTime());
    expect(r.behind).toMatchObject({ pictures: 1, files: 0 });
  });

  it("opens the ZIP inside the ZIP that a large export is", async () => {
    const r = await readNotes([zip("Export-abc.zip", [["Export-abc-Part-1.zip", zipFile(NOTION)]])]);
    expect(Object.keys(texts(r))).toContain("Home");
  });

  it("names a database that is too large for a table", async () => {
    const id = "f".repeat(32);
    const r = await readNotes([zip("e.zip", [[`People ${id}.csv`, `Name,Age\n${"a,1\n".repeat(300)}`], [`Page ${id}.md`, "# Page\n\nx"]])]);
    expect(r.left).toEqual([{ name: "People", reason: "It is a database with more than 200 rows, too large for a table in a note" }]);
  });
});

describe("Evernote", () => {
  it("brings the words, boxes, tags and dates, and never what the DOCTYPE or a script says", async () => {
    const r = await readNotes([file("My notes.enex", EVERNOTE)]);
    expect(r.tool).toBe("evernote");
    const note = draft(r, "Shopping & errands");
    expect(note?.text).toBe("# Shopping & errands\n\n- [ ] Milk and bread\n- [x] Stamps\n\n## Later\n\n- [x] Call **Ada**\n- [ ] Post\n\n(Picture) (File)\n\nSource: https://example.com/list\n\n#home #To-Do");
    expect(note).toMatchObject({ createdAt: Date.UTC(2025, 0, 2, 3, 4, 5), updatedAt: Date.UTC(2025, 1, 3, 4, 5, 6) });
    expect(draft(r, "Locked")?.text).toBe("# Locked\n\nSafe: (Locked words, left in Evernote)\n\npress");
    expect(r.behind).toMatchObject({ pictures: 1, files: 1, reminders: 1, locked: 1 });
    expect(r.left).toEqual([]);
  });

  it("makes each notebook a tag when there are several", async () => {
    const one = (title: string) => enex(`<note><title>${title}</title>${enml("<div>x</div>")}</note>`);
    const r = await readNotes([file("Work.enex", one("A")), file("Home life.enex", one("B"))]);
    expect(texts(r)).toEqual({ A: "# A\n\nx\n\n#Work", B: "# B\n\nx\n\n#Home-life" });
  });

  it("does not open a file that declares its own parts, and names a damaged end", async () => {
    const bomb = enex(`<note><title>&lol9;</title>${enml("x")}</note>`, '<!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol9 "&lol;&lol;">]>');
    expect((await readNotes([file("bomb.enex", bomb)])).left[0]?.reason).toMatch(/declares parts of its own/);
    const cut = EVERNOTE.slice(0, EVERNOTE.indexOf("<title>Locked") + 20);
    const r = await readNotes([file("cut.enex", cut)]);
    expect(Object.keys(texts(r))).toEqual(["Shopping & errands"]);
    expect(r.left).toEqual([{ name: "The last note", reason: "This part of the file is damaged" }]);
    expect((await readNotes([file("fake.enex", "<note>x</note>")])).left[0]?.reason).toBe("It is not an Evernote export");
  });
});

describe("Google Keep", () => {
  it("brings text, lists, labels, pins and dates, leaves the trash, and says archived ones are ordinary here", async () => {
    const r = await readNotes([zip("takeout.zip", KEEP)]);
    expect(r.tool).toBe("keep");
    expect(texts(r)).toEqual({ "Gift ideas": "# Gift ideas\n\nA kite\nA book\n\n#home #Ideas", "Untitled list": "# Untitled list\n\n- [ ] Milk\n- [x] Eggs", "Our door": "Our door" });
    expect(draft(r, "Gift ideas")).toMatchObject({ pinned: true, createdAt: 1_730_000_000_000, updatedAt: 1_740_000_000_000 });
    expect(behindWords(r.behind)).toEqual([
      "1 picture does not come along.",
      "1 archived note comes in as an ordinary note, as Notes has no archive.",
      "1 note in the trash is left there.",
    ]);
  });
});

describe("several exports at once", () => {
  it("reads each on its own terms, and calls them the person's files", async () => {
    const r = await readNotes([zip("Vault.zip", OBSIDIAN), zip("takeout.zip", KEEP), file("My notes.enex", EVERNOTE)]);
    expect(r.tool).toBe("files");
    expect(r.drafts).toHaveLength(8);
    // The vault's own folder is no tag, whatever stands beside it.
    expect(r.drafts.map((d) => d.folders.join("/")).filter(Boolean)).toEqual(["Projects"]);
  });
});

describe("plain files", () => {
  it("reads text, Markdown and web pages, as Apple Notes and others give them", async () => {
    const r = await readNotes([
      file("Trip.txt", "Trip\nPack the tent"), file("List.txt", "one\ntwo"),
      file("Page.html", "<html><head><title>Bread</title><style>p{}</style></head><body><h1>Bread</h1><p>Flour <img src='https://example.com/a.png' alt='loaf'></p><script>x()</script><img src='data:image/png;base64,AAAA'></body></html>"),
      file("a.docx", "PK"), file("empty.md", "  \n"),
    ]);
    expect(texts(r)).toEqual({ Trip: "Trip\nPack the tent", List: "# List\n\none\ntwo", Bread: "# Bread\n\nFlour [loaf](https://example.com/a.png)\n\n(Picture)" });
    expect(r.left).toEqual([{ name: "a.docx", reason: "Notes can't read this kind of file" }, { name: "empty.md", reason: "It is empty" }]);
  });

  it("keeps properties it has no place for as words, and what is not simple as it was written", async () => {
    const r = await readNotes([file("x.md", "---\ntitle: \"A: b\"\ntags: work, home office\n__proto__: hi\nplaces:\n  home:\n    street: Elm\n---\nBody")]);
    expect(texts(r)["A: b"]).toBe("# A: b\n\n__proto__: hi\n\n```yaml\nplaces:\n  home:\n    street: Elm\n```\n\nBody\n\n#work #home #office");
    expect(({} as { hi?: unknown }).hi).toBeUndefined();
    const plain = "---\njust words\n---\nmore";
    expect(texts(await readNotes([file("y.md", plain)])).y).toBe(`# y\n\n${plain}`);
  });
});

describe("Mini's own files", () => {
  const T = Date.UTC(2026, 1, 1, 9, 30, 15, 123);
  const NOTES: Note[] = [
    { id: "n_1", text: "# Plan\n\nLine with \"quotes\" #work\n\n---\nends with breaks\n\n", pinned: true, createdAt: T - 5, updatedAt: T },
    { id: "n_2", text: "---\ntitle: mine\n---\n\n# Not a header [[Plan]] ![x](Pictures/x.png)\r\nwindows line", pinned: false, createdAt: T, updatedAt: T, kind: "recipe" },
    { id: "n_3", text: "# Plan", pinned: false, createdAt: T, updatedAt: T, agentAccess: "read" },
    { id: "n_4", text: "  <b>é 日本 \u2028</b>\n```\nmini: note\n---\n```", pinned: false, createdAt: T, updatedAt: T },
  ];
  it("say which pictures and recordings are not in the file", async () => {
    const say = async (...texts: string[]) => (await allNotes({ exportAll: vi.fn() }, texts.map((text, i) => ({ id: `n_${i}`, text, pinned: false, createdAt: T, updatedAt: T }))))?.stays;
    expect(await say("# Plan\n![web](https://example.com/a.png)")).toBe("");
    expect(await say("![a](Pictures/a.png)")).toBe("1 picture stays in your Pictures folder.");
    expect(await say("![a](Pictures/a.png) ![b](Pictures/b.png)", "again ![a](Pictures/a.png)\n![Talk](Recordings/Talk.webm)")).toBe("2 pictures and 1 voice recording stay in your Pictures and Recordings folders.");
    expect((await allNotes({ exportAll: vi.fn() }, [{ id: "n_1", text: "# Plan", pinned: false, createdAt: T, updatedAt: T, look: { cover: "Pictures/top.png" } }]))?.stays).toBe("1 picture stays in your Pictures folder.");
  });
  it("say how many could not be read, and are never called none", async () => {
    const page = (n: number, notRead: number, cursor?: string) => ({ files: Array.from({ length: n }, (_, i) => ({ name: `N${i}.md`, content: "x" })), count: n, text: "", ...(notRead ? { notRead } : {}), ...(cursor ? { cursor } : {}) });
    const all = async (...pages: ReturnType<typeof page>[]) => allNotes({ exportAll: async () => { const p = pages.shift(); if (!p) throw new Error("asked too often"); return p; } });
    expect((await all(page(2, 1, "c"), page(1, 2)))).toMatchObject({ count: 3, stays: "3 notes could not be read, so they are not here. They stay in Mini." });
    await expect(all(page(0, 1))).rejects.toThrow("1 note could not be read, so it is not here. It stays in Mini.");
    expect(await all(page(0, 0))).toBeNull();
  });
  it("come back exactly as they were", async () => {
    const out = await allNotes({ exportAll: vi.fn() }, NOTES);
    expect(out).toMatchObject({ count: 4, name: expect.stringMatching(/^Notes \d{4}-\d\d-\d\d\.zip$/) });
    if (!out) throw new Error("nothing exported");
    const r = await readNotes([file(out.name, out.bytes)]);
    expect(r.tool).toBe("mini");
    expect(r.left).toEqual([]);
    const back = prepare(r, true).notes.map((n) => n.note);
    expect(back).toEqual(NOTES.map(({ id: _id, pinned, ...n }) => ({ ...n, ...(pinned ? { pinned } : {}) })));
  });
  it("survive an editor that changes the line ends, and are nobody else's files", () => {
    const [first] = NOTES;
    if (!first) throw new Error("no note");
    expect(readMiniFile(miniFile(first).content.replace(/\n/g, "\r\n"))?.text).toBe(first.text);
    expect(readMiniFile("---\ntitle: x\n---\n\nmini: note")).toBeNull();
  });
});

describe("hostile files", () => {
  it("refuses what is too large before reading it", async () => {
    const huge = { path: "a.zip", file: { name: "a.zip", size: 300 * 1024 * 1024, arrayBuffer: vi.fn() } as unknown as File };
    await expect(readNotes([huge])).rejects.toThrow("This file is larger than 200 MB.");
    expect(huge.file.arrayBuffer).not.toHaveBeenCalled();
    const long = { path: "a.md", file: { name: "a.md", size: 50 * 1024 * 1024, arrayBuffer: vi.fn() } as unknown as File };
    expect((await readNotes([long])).left).toEqual([{ name: "a.md", reason: "It is longer than a note can be (200,000 characters)" }]);
    expect((await readNotes([file("b.md", "x".repeat(MAX_TEXT + 1))])).left).toHaveLength(1);
  });

  it("refuses a damaged ZIP, names one among others, and drops a path that climbs out", async () => {
    await expect(readNotes([file("bad.zip", "not a zip")])).rejects.toThrow("This file is damaged, so it could not be opened.");
    const r = await readNotes([file("bad.zip", "not a zip"), zip("ok.zip", [["../../evil.md", "# Evil"], ["ok.md", "# Ok"]])]);
    expect(Object.keys(texts(r))).toEqual(["Ok"]);
    expect(r.left.map((l) => l.reason)).toEqual(["This file is damaged, so it could not be opened.", "Its place in the ZIP file is not a safe one"]);
  });

  it("keeps words as words: scripts, script links and binary files", async () => {
    const r = await readNotes([file("a.md", "# A\n<script>x()</script>\n[go](javascript:alert(1)) [db](data:text/html,x) ![p](data:image/png;base64,AAAA) [ok](mailto:a@b.co)"), file("b.md", new Uint8Array([1, 0, 2, 0]))]);
    expect(texts(r).A).toBe("# A\n<script>x()</script>\ngo db (Picture: p) [ok](mailto:a@b.co)");
    expect(r.left).toEqual([{ name: "b.md", reason: "This is not a text file." }]);
  });

  it("is not held up by a line made to be slow", async () => {
    const began = Date.now();
    await readNotes([file("a.md", `# A\n${"`".repeat(7_000)}[x\n${"[".repeat(40_000)}](\n${"[[a#".repeat(10_000)}`), file("b.html", `${"<a ".repeat(50_000)}`), file("c.enex", enex(`<note><title>x</title>${enml("<a '".repeat(30_000))}</note>`))]);
    expect(Date.now() - began).toBeLessThan(5_000);
  });

  it("counts the same note once, and goes past 5,000 only in a second import", async () => {
    const r = await readNotes([zip("a.zip", [["a.md", "# Same"], ["b/a.md", "# Same"], ...Array.from({ length: 5_010 }, (_, i) => [`n${i}.md`, `# N ${i}`] as const)])]);
    const ready = prepare(r, false);
    expect(ready.left).toEqual([{ name: "Same", reason: "The same note is in these files more than once" }]);
    const first = planImport(ready.notes, new Set(), false);
    expect([first.adds.length, first.over]).toEqual([5_000, 11]);
    expect(planImport(ready.notes, new Set(first.adds.map((n) => n.mark)), false)).toMatchObject({ known: 5_000, over: 0 });
  });

  it("makes no tag Notes could not read back", async () => {
    const r = await readNotes([zip("a.zip", [["日本/a.md", "# A"], ["1. Work & play/Q3 (new)/b.md", "# B"], ["Über/c.md", "# C"], ["Top/d.md", "# D"]])]);
    const ready = prepare(r, true);
    expect(ready.notes.map((n) => [n.title, extractTags(n.note.text)])).toEqual([["A", ["日本"]], ["B", []], ["C", ["über"]], ["D", ["top"]]]);
    expect(ready.folders).toEqual({ example: "日本", without: 1 });
  });
  it("never shows a picture as text", async () => {
    expect((await readNotes([file("p.png", PNG)])).behind.pictures).toBe(1);
  });
});

describe("a file that was brought in by an earlier version of Notes", () => {
  it("is known again, though its properties are read more fully now", async () => {
    const pages = [file("Work/Trip.md", "---\n# ask Ben\ndate: 2026-01-05\ncreated: 2025-12-30\nstatus: draft # not yet\ntags: [travel]\n---\n# Trip\nTickets, see [[Costs]]"), file("Work/Home/Costs.md", "---\ndate: 2026-01-05\ncreated: 2025-12-30\n---\n120")];
    const now = prepare(await readNotes(pages), true).notes;
    expect(now.map((n) => n.note.text)).toEqual(["# Trip\n\ndate: 2026-01-05\nstatus: draft\n\n```yaml\n# ask Ben\n# status: not yet\n```\n\nTickets, see [[Costs]]\n\n#travel", "# Costs\n\ndate: 2026-01-05\n\n120\n\n#Home"]);
    // The texts of these two files from before the second date was kept, and from before the comments were.
    for (const was of [["# Trip\n\nstatus: draft\n\nTickets, see [[Costs]]\n\n#travel", "# Costs\n\n120\n\n#Home"], ["# Trip\n\ndate: 2026-01-05\nstatus: draft\n\nTickets, see [[Costs]]\n\n#travel", "# Costs\n\n120"]]) {
      const here = new Set(was.map(markOf).filter((m) => marksOf(now).includes(m)));
      expect(planImport(now, here, false)).toMatchObject({ adds: [], known: 2 });
    }
  });
});

describe("a file made to hold the window up", () => {
  // Each of these took minutes while a pattern looked through the same long run again and again.
  const long = (s: string): string => s.repeat(300_000);
  it.each([
    ["blank space in a property", "a.md", `---\nstatus: a${long(" ")}b\n---\n\nHi`],
    ["dashes in a tag", "a.md", `---\ntags: a${long("-")}b\n---\n\nHi`],
    ["empty lines in code", "a.html", `<pre>a${long("\n")}b</pre>`],
    ["a name without an end in an Evernote page", "a.enex", enex(`<note><title>T</title>${enml(`Hi <${long("a")} `)}</note>`)],
  ])("is read at once: %s", async (_what, name, text) => {
    const began = performance.now();
    prepare(await readNotes([file(name, text)]), true);
    expect(performance.now() - began).toBeLessThan(3_000);
  });
  it("still takes a remark off a property", async () => {
    const r = await readNotes([file("a.md", "---\nstatus: draft   # not yet\nchannel: a#b\n---\n\nHi")]);
    expect(Object.values(texts(r))[0]).toContain("status: draft\nchannel: a#b");
  });
});

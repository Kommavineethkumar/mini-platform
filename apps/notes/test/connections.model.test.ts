// "How your notes connect" (labs), the rules: which links a note holds and the sentence each sits in, what leads nowhere and
// the title clearly meant, notes with one title, notes on their own, renamed notes, changing links, and 500 notes in good time.
import { describe, expect, it } from "vitest";
import { extractWikiLinks, findNoteByTitle, titleOf, view, type Note } from "../src/core";
import { digestOf, relatedTo } from "../src/related/model";
import { aroundOf, buildLibrary, canMake, findTitles, keptOf, leftBehind, linksIn, loneNotes, readNote, relink, startAt, withLeft, withOld, type OldTitle } from "../src/connections/model";

let at = 1_000;
const note = (id: string, text: string, more: Partial<Note> = {}): Note => ({ id, text, pinned: false, createdAt: 1, updatedAt: at--, ...more });
const lib = (notes: Note[], old: OldTitle[] = []) => buildLibrary(notes.map(readNote), old);
const said = (text: string) => linksIn(text).map((l) => `${l.before}<${l.words}>${l.after}`);

describe("the links of a note", () => {
  it("finds the ones Notes opens, with their own words, line and place", () => {
    const text = "Plan\n\nAsk [[ Caterer ]] today. See [[Budget 2025|the budget]].";
    const links = linksIn(text);
    expect(links.map((l) => [l.key, l.label, l.line, text.slice(l.start, l.end)])).toEqual([["caterer", undefined, 2, "[[ Caterer ]]"], ["budget 2025", "the budget", 2, "[[Budget 2025|the budget]]"]]);
    expect(links.map((l) => l.title)).toEqual(extractWikiLinks(text));
  });

  it("gives the sentence each sits in, as it reads", () => {
    expect(said("Plan\n- [ ] We met Ana. Ask **the [[Caterer]]** about [[Nuts|the nut list]] by Friday! Then rest.")).toEqual([
      "Ask the <Caterer> about the nut list by Friday!", "Ask the Caterer about <the nut list> by Friday!"]);
    const long = said(`Plan\n${"word ".repeat(60)}[[Caterer]]${" more".repeat(60)}`)[0] ?? "";
    expect(long.startsWith("…word")).toBe(true); expect(long.endsWith("more…")).toBe(true); expect(long.length).toBeLessThan(240);
  });

  it("says where a link stands when it has a line to itself", () => {
    const links = linksIn("# Plan\n\n[[A]]\n\n## Sources\n- [[B]] [[C]]\n1. [[D]] first");
    expect(links.map((l) => l.alone)).toEqual(["", "Sources", "Sources", undefined]);
  });

  it("skips code, keeps places right after it, and with Windows line ends", () => {
    const text = "Plan\r\n```\r\n[[Not this]]\r\n```\r\nuse `[[nor this]]` and [[This]]\r\n~~~\n[[x]]\n~~~";
    const links = linksIn(text);
    expect(links.map((l) => l.title)).toEqual(["This"]);
    expect(text.slice(links[0]?.start, links[0]?.end)).toBe("[[This]]");
    expect(links[0]?.before).toBe("use nor this and ");
  });
});

describe("the library", () => {
  it("ties notes whatever the capitals, both ways, and never to themselves", () => {
    const l = lib([note("n_a", "Plan\nSee [[the CATERER]] and [[the caterer|her]]. Also [[plan]]."), note("n_b", "The caterer\nFor the [[Plan]]."), note("n_c", "Budget\nFrom the [[Plan]].")]);
    const a = aroundOf(l, "n_a");
    expect(a?.into.map((n) => [n.note.id, n.both])).toEqual([["n_b", true], ["n_c", false]]);
    expect(a?.out.map((n) => [n.note.id, n.links.length])).toEqual([["n_b", 2]]);
    expect(l.missing).toEqual([]);
  });

  it("agrees with what a press on the link opens, also with two notes of one title", () => {
    const notes = [note("n_a", "Plan\n[[Menu]]"), note("n_old", "Menu\nold", { updatedAt: 5 }), note("n_new", "menu\nnew", { updatedAt: 50 })];
    const l = lib(notes);
    expect(aroundOf(l, "n_a")?.out[0]?.note.id).toBe(findNoteByTitle(notes.map(view), "Menu")?.id);
    expect(l.twins).toMatchObject([{ title: "menu", links: 1 }]);
    expect(l.twins[0]?.notes.map((n) => n.id)).toEqual(["n_new", "n_old"]);
  });

  it("does not call empty notes, or two clips of one page, notes with the same title", () => {
    expect(lib([note("n_a", ""), note("n_b", " "), note("n_c", "Page", { kind: "clip" }), note("n_d", "Page", { kind: "clip" })]).twins).toEqual([]);
    expect(lib([note("n_e", "x [[Page]]"), note("n_c", "Page", { kind: "clip" }), note("n_d", "Page", { kind: "clip" })]).twins).toHaveLength(1);
  });

  it("gathers the notes that name one missing title", () => {
    const l = lib([note("n_a", "A\nto [[Lost]] and [[lost]]"), note("n_b", "B\n[[LOST]]"), note("n_c", "C\n[[Gone]]")]);
    expect(l.missing.map((m) => [m.title, m.places.map((p) => p.links.length)])).toEqual([["Lost", [2, 1]], ["Gone", [1]]]);
    expect(aroundOf(l, "n_a")?.nowhere).toBe(1);
  });

  it("begins at the note last open, else the most linked, else the newest", () => {
    const notes = [note("n_a", "A"), note("n_b", "B\n[[C]]"), note("n_c", "C"), note("n_d", "D\n[[C]]")];
    expect(startAt(lib(notes), "n_d")).toBe("n_d"); expect(startAt(lib(notes), "n_gone")).toBe("n_c");
    expect(startAt(lib([note("n_x", ""), note("n_y", "Y")]))).toBe("n_y"); expect(startAt(lib([]))).toBeUndefined();
  });

  it("finds notes by title, the ones that start with it first", () => {
    const l = lib([note("n_a", "Budget for the café"), note("n_b", "Café budget"), note("n_c", "Other")]);
    expect(findTitles(l, "cafe").map((n) => n.id)).toEqual(["n_b", "n_a"]); expect(findTitles(l, "  ")).toEqual([]);
  });
});

describe("the title clearly meant", () => {
  const near = (link: string, titles: string[], old: OldTitle[] = []) => lib([note("n_from", `From here\nsee [[${link}]]`), ...titles.map((t, i) => note(`n_${i}`, t))], old).missing[0]?.near;
  it.each([
    ["Team  off-site", "Team offsite", "spacing"], ["Cafe list", "Café list", "spacing"], ["Website refresh", "Website refresh #design", "tag"],
    ["Supplier notes", "Supplier note", "ending"], ["Notes from Lisbon", "Lisbon: notes from", "order"], ["Budgte", "Budget", "One letter"],
    ["Kitchn plam", "Kitchen plan", "Two letters"], ["Team offsite", "Team offsite packing list", "starts"],
  ])("%s: %s", (link, title, why) => { const n = near(link, [title, "Something else"]); expect(n?.title).toBe(title); expect(n?.why).toContain(why); });

  it("a renamed note wins over a look-alike", () => {
    expect(near("Caterer", ["Caterers", "Food for the day"], [{ id: "n_1", title: "Caterer" }])).toMatchObject({ id: "n_1", why: "That note was renamed." });
  });

  it.each([
    ["another number", "Week 12", ["Week 13"]], ["a year", "Budget 2025", ["Budget 2026"]], ["a short word", "Plan", ["Play"]], ["two that fit", "Budged", ["Budget", "Budges"]],
    ["a dated page", "Weekly meeting", ["Weekly meeting 12 May"]], ["a title two notes have", "Budgte", ["Budget", "Budget"]], ["a title a link cannot say", "Budgte", ["Budget [old]"]],
    ["nothing near", "Zebra crossing", ["Budget"]],
  ])("offers none for %s", (_what, link, titles) => { expect(near(link, titles)).toBeUndefined(); });
});

describe("changing links", () => {
  it("gives a link a new title, keeps its own words, and leaves the rest and code alone", () => {
    const text = "A\n[[Old]] and [[ old |her]] and [[Older]] `[[Old]]`";
    expect(relink(text, "old", "New")).toBe("A\n[[New]] and [[New|her]] and [[Older]] `[[Old]]`");
    expect(relink(text, "old", null)).toBe("A\nOld and her and [[Older]] `[[Old]]`");
    expect(relink(text, "nothing", "New")).toBeNull();
  });
  it("a title that only looks like a list or a heading cannot be made as it is", () => {
    expect(["Menu", "1. Intro", "# One", "- x"].map(canMake)).toEqual([true, false, false, false]);
  });
  it("says which notes a new title left behind, when a link can say it", () => {
    const l = lib([note("n_a", "New title"), note("n_b", "B\n[[Old title]]"), note("n_c", "C\n[[old title|it]]")]);
    expect(leftBehind(l, "n_a", "Old title").map((n) => n.id)).toEqual(["n_b", "n_c"]);
    expect(leftBehind(lib([note("n_a", "New [x]"), note("n_b", "[[Old]]")]), "n_a", "Old")).toEqual([]);
    expect(leftBehind(lib([note("n_a", "New"), note("n_o", "Old"), note("n_b", "[[Old]]")]), "n_a", "Old")).toEqual([]);
  });
  it("keeps short lists, and reads back anything", () => {
    let old: OldTitle[] = [], left: string[] = [];
    for (let i = 0; i < 400; i++) { old = withOld(old, "n_a", `T ${i}`); left = withLeft(left, `k${i}`); }
    expect([old.length, left.length, old.at(-1)?.title]).toEqual([100, 300, "T 399"]);
    expect(withOld(old, "n_b", "Untitled")).toHaveLength(100); expect(withOld([{ id: "n_a", title: "X" }], "n_b", "x")).toEqual([{ id: "n_b", title: "x" }]);
    expect(keptOf(null)).toEqual({ old: [], left: [] }); expect(keptOf({ old: [1, { id: "a" }], left: [2, "k"] })).toEqual({ old: [], left: ["k"] });
  });
});

describe("notes on their own", () => {
  it("only written ones with no link in or out and no shared tag", () => {
    const l = lib([note("n_a", "A\n[[B]]"), note("n_b", "B"), note("n_c", "C #x"), note("n_d", "D #x"), note("n_e", "E #only"), note("n_f", "F", { kind: "clip" }), note("n_g", "")]);
    expect(loneNotes(l).map((n) => n.id)).toEqual(["n_e"]);
  });
});

/** 500 notes of a realistic size: 40 to 400 words, two in three with links, some of them to a title mistyped or gone. */
function manyNotes(count = 500): Note[] {
  const words = "amber basil cedar delta ember fable grove hazel inlet joust karma lemon maple nectar onyx pearl quartz raven sable thyme umber velvet willow yarrow zephyr supplier kitchen budget harbour ticket museum garden bridge letter photo print market window".split(" ");
  let seed = 7; const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const title = (i: number) => `${words[i % 38]} ${words[(i * 7 + 3) % 37]} ${words[(i * 11) % 35]} page ${i}`;
  return Array.from({ length: count }, (_, i) => {
    const lines = Array.from({ length: 4 + rnd(16) }, () => { const s = Array.from({ length: 10 + rnd(12) }, () => words[rnd(38)]).join(" "); return `${s.charAt(0).toUpperCase()}${s.slice(1)}.`; });
    for (let k = rnd(5) - 1; k > 0; k--) { const t = title(rnd(count)), to = rnd(12) ? t : `${t.slice(0, 4)}${t.slice(5)}`; lines[rnd(lines.length)] += ` It goes with [[${to}]] for now.`; }
    return note(`n_${i}`, `# ${title(i)}\n\n${lines.join("\n\n")}${rnd(4) ? "" : ` #${words[rnd(38)]}`}`);
  });
}

describe("a page pasted as one line", () => {
  const said = (i: number) => `${"Some words of a sentence with (marks) and `code`. ".repeat(10)}Then it goes with [[Note ${i}]] for now. `;
  const line = Array.from({ length: 600 }, (_, i) => said(i)).join("");
  it("has each of its links read with its own sentence, in good time", () => {
    const text = `# Page\n\n${line}\n\nAlso [[Last]].`, t0 = performance.now(), links = linksIn(text), took = performance.now() - t0;
    expect(line.length).toBeGreaterThan(300_000);
    expect(links).toHaveLength(601);
    expect(links[300]).toMatchObject({ title: "Note 300", before: "Then it goes with ", after: " for now." });
    expect(text.slice(links[300]?.start, links[300]?.end)).toBe("[[Note 300]]");
    // Each link had the whole line read for it: 3.5 s for this page.
    expect(took).toBeLessThan(1_000);
  });
});

describe("500 notes", () => {
  it("are read and tied in good time", () => {
    const notes = manyNotes(), t0 = performance.now(), reads = notes.map(readNote), t1 = performance.now(), l = buildLibrary(reads), t2 = performance.now();
    const about = notes.map((n) => ({ id: n.id, updatedAt: n.updatedAt, digest: digestOf({ title: titleOf(n.text), text: n.text, tags: [], links: extractWikiLinks(n.text) }) })), t3 = performance.now();
    // The most work there can be: no note links anywhere, so each one is compared with all the others (in the app, a few at a time).
    const alone = notes.map((n) => ({ ...n, text: n.text.replace(/\[\[|\]\]| #\w+$/g, "") })), lone = loneNotes(lib(alone));
    let longest = 0; const t4 = performance.now();
    for (const n of lone) { const s = performance.now(), d = about.find((a) => a.id === n.id); if (d) relatedTo(n.id, d.digest, about); longest = Math.max(longest, performance.now() - s); }
    console.log(`500 notes: read ${(t1 - t0).toFixed(0)} ms, tied ${(t2 - t1).toFixed(0)} ms (${l.missing.length} missing), digests ${(t3 - t2).toFixed(0)} ms, ${lone.length} on their own ${(performance.now() - t4).toFixed(0)} ms (longest one ${longest.toFixed(1)} ms)`);
    expect(l.missing.length).toBeGreaterThan(10); expect(l.missing.every((m) => m.near)).toBe(true);
    expect(t2 - t0).toBeLessThan(1_000);
  });
});

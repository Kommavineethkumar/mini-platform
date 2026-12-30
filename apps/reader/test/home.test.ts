// A PDF's home (home/home.ts, carry.ts, folderPdfs.ts): what is kept of where it came from, telling the same file at a new path,
// taking what was kept there along without losing any of it, and looking for one that is missing.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { carryOver, mergeStudies, movePin } from "../src/home/carry";
import { carryMarks, keepsMarks } from "../src/home/carryMarks";
import { matching, pdfsUnder, rank, theSame, type Entry } from "../src/home/folderPdfs";
import { arrivedFrom, EMPTY_HOME, homeKey, homeOf, loadHome, MAX_PDFS, movedTo, printOf, readHome, readPrint, relinked, sameFile, sizeOf, unlinked, updateHome, withPrint, withWeb, type Home } from "../src/home/home";
import { carriedLine, renamedLine } from "../src/home/useHome";
import { datesKey, readDates, writeDates, type KeptDate } from "../src/dates/model";
import { docOf, paperKey, readKept } from "../src/paper/store";
import { LIMITS as PASS_LIMITS, passKey, readMarks, writeMarks, type Mark } from "../src/passon/model";
import { readSittings, sitKey, writeSittings, type Sitting } from "../src/sitting/model";
import { placesKey, readPlaces, spotAt, withPin, type Places } from "../src/place";
import { addExcerpt, readStudy, setNote, studyKey, writeStudy, STUDY_LIMITS, type Study } from "../src/study/model";
import { recallKey, readRecall, writeRecall } from "../src/study/recall";
import { must } from "./labs-kit";

const WS = "local:ws_1", T = 1_700_000_000_000;
const id = (n: number) => `x${n.toString(36).padStart(10, "0")}`;
const study = (...list: [number, number, string][]): Study => list.reduce((s, [n, page, quote]) => addExcerpt(s, { page, quote, chapter: "", rects: [], rot: 0 }, id(n), T + n), { excerpts: [] } as Study);
const store = (init: Record<string, unknown> = {}) => {
  const m = new Map(Object.entries(init));
  return { m, get: async (k: string) => structuredClone(m.get(k)), set: async (k: string, v: unknown) => { m.set(k, structuredClone(v)); }, delete: async (k: string) => { m.delete(k); } };
};
const quotes = (raw: unknown) => readStudy(raw).excerpts.map((e) => e.quote);

describe("where a PDF came from", () => {
  it("is read from the Browser's hand-off, without what an address can carry", () => {
    const source = { kind: "page", url: "https://me:pw@example.org/a.pdf?token=abc&v=2#p3", title: "A paper" };
    expect(arrivedFrom({ intent: "open.file", data: { path: "a.pdf", source } })).toEqual({ url: "https://example.org/a.pdf?v=2", title: "A paper" });
    expect(arrivedFrom({ path: "a.pdf", source })).toMatchObject({ title: "A paper" });
  });
  it("refuses anything that is not a page of the web", () => {
    for (const source of [undefined, "https://example.org", { kind: "page", url: "file:///etc/passwd" }, { kind: "page", url: "javascript:alert(1)" }, { kind: "document", path: "b.pdf" }, { kind: "note", id: "n1" }]) {
      expect(arrivedFrom({ data: { path: "a.pdf", source } })).toBeNull();
    }
    expect(arrivedFrom(null)).toBeNull();
  });
  it("is kept per PDF, bounded, and taken off again", () => {
    let h: Home = withWeb(EMPTY_HOME, "a.pdf", { url: "https://example.org/a.pdf" }, 1);
    expect(withWeb(h, "a.pdf", { url: "https://example.org/a.pdf" }, 9)).toBe(h);
    for (let i = 0; i < MAX_PDFS + 20; i++) h = withPrint(h, `p${i}.pdf`, "a.b", 10 + i);
    expect(h.pdfs).toHaveLength(MAX_PDFS);
    // The oldest go first, but not the one with something a person can't get back.
    expect(homeOf(h, "a.pdf")?.web?.url).toBe("https://example.org/a.pdf");
    expect(homeOf(h, "p0.pdf")).toBeUndefined();
    expect(homeOf(withWeb(h, "a.pdf", null, 1), "a.pdf")?.web).toBeUndefined();
  });
  it("still knows a PDF after hundreds of others, and never grows past what storage holds", () => {
    let h = withPrint(EMPTY_HOME, "marked.pdf", "mm.mm", 1);
    for (let i = 0; i < 600; i++) h = withPrint(h, `p${i}.pdf`, `a.b${i}`, 10 + i);
    expect(sameFile(h, "elsewhere/marked.pdf", "mm.mm").copies).toEqual(["marked.pdf"]);
    for (let i = 0; i < 600; i++) { const at = `${"資料/".repeat(200)}${i}.pdf`; h = withPrint(h, at, `c.d${i}`, 1000 + i); h = relinked(h, at, `${at.slice(0, -4)}b.pdf`, 1000 + i); }
    expect(new TextEncoder().encode(JSON.stringify({ v: 1, ...h })).length).toBeLessThan(1024 * 1024);
    expect(homeOf(h, `${"資料/".repeat(200)}599b.pdf`)?.print).toBe("c.d599");
    expect(readHome({ v: 1, ...h })).toEqual(h);
  });
  it("reads what is stored entry by entry", () => {
    expect(readHome({ v: 2, pdfs: [] })).toBe(EMPTY_HOME);
    expect(readHome({ v: 1, pdfs: [null, { path: 3 }, { path: "a.pdf", print: "no spaces please", web: { url: "ftp://x" }, at: 4 }], moved: [{ from: "a" }, { from: "a", to: "b" }], apart: "x" }))
      .toEqual({ pdfs: [{ path: "a.pdf", at: 4 }], moved: [{ from: "a", to: "b" }], apart: [] });
  });
  it("is written on top of what another pane wrote, and not at all when nothing changed", async () => {
    const kv = store({ [homeKey(WS)]: { v: 1, ...withPrint(EMPTY_HOME, "a.pdf", "a.b", T) } });
    let writes = 0, first = true;
    const swap = { ...kv, compareExchange: async (k: string, was: unknown, next: unknown) => {
      if (first) { first = false; await kv.set(k, { v: 1, ...withPrint(readHome(was), "other.pdf", "c.d", T) }); return false; }
      writes++; await kv.set(k, next); return true;
    } };
    await updateHome(swap, WS, (h) => withPrint(h, "b.pdf", "e.f", T));
    expect((await loadHome(kv, WS)).pdfs.map((p) => p.path).sort()).toEqual(["a.pdf", "b.pdf", "other.pdf"]);
    await updateHome(swap, WS, (h) => withPrint(h, "b.pdf", "e.f", T + 5));
    expect(writes).toBe(1);
  });
});

describe("the same file", () => {
  it("is told by its size and both ends, and a big one is never read whole", async () => {
    const big = new Uint8Array(900_000).fill(7), read: number[] = [];
    const of = (b: Uint8Array) => readPrint(b.length, async (a, z) => { read.push(z - a); return b.subarray(a, z); });
    const print = await of(big);
    expect(Math.max(...read)).toBeLessThanOrEqual(65_536);
    expect(sizeOf(print)).toBe(900_000);
    expect(await of(big.slice())).toBe(print);
    const tail = big.slice(); tail[899_999] = 8;
    expect(await of(tail)).not.toBe(print);
    expect(await of(big.slice(1))).not.toBe(print);
    expect(readHome({ v: 1, pdfs: [{ path: "a.pdf", print, at: 1 }] }).pdfs[0]?.print).toBe(print);
    expect(printOf(0, new Uint8Array(), new Uint8Array())).toMatch(/^0\./);
  });
  it("leads from every path it had to the one it has", () => {
    let h = withWeb(withPrint(EMPTY_HOME, "a.pdf", "p.1", 1), "a.pdf", { url: "https://example.org/a.pdf" }, 1);
    h = relinked(relinked(h, "a.pdf", "b.pdf", 2), "b.pdf", "c/b.pdf", 3);
    expect([movedTo(h, "a.pdf"), movedTo(h, "b.pdf"), movedTo(h, "c/b.pdf")]).toEqual(["c/b.pdf", "c/b.pdf", undefined]);
    expect(h.pdfs).toEqual([{ path: "c/b.pdf", at: 3, print: "p.1", web: { url: "https://example.org/a.pdf" } }]);
    // Named back: no path leads round to itself.
    h = relinked(h, "c/b.pdf", "a.pdf", 4);
    expect(movedTo(h, "a.pdf")).toBeUndefined();
    expect(movedTo(h, "b.pdf")).toBe("a.pdf");
  });
  it("is not put together again once the person undid it", () => {
    const before = withPrint(withPrint(EMPTY_HOME, "a.pdf", "p.1", 1), "b.pdf", "p.1", 2);
    expect(sameFile(before, "b.pdf", "p.1")).toEqual({ copies: ["a.pdf"], known: [] });
    const h = unlinked(relinked(before, "a.pdf", "b.pdf", 3), before, "a.pdf", "b.pdf");
    expect(movedTo(h, "a.pdf")).toBeUndefined();
    expect(h.pdfs.map((p) => p.path).sort()).toEqual(["a.pdf", "b.pdf"]);
    expect(sameFile(h, "b.pdf", "p.1").copies).toEqual([]);
  });
});

describe("what was kept goes along", () => {
  const spot = (page: number) => spotAt({ page, y: 0.2, view: "page" }, { fit: "width", zoom: 1 }, { size: 10, mtime: 1, pages: 9 }, "words of the page", T);
  const pinned = (...list: [string, number][]): Places => list.reduce<Places>((p, [path, page]) => withPin(p, { path, title: path }, spot(page), T), { v: 1, pins: [] });
  const full = () => store({
    [studyKey(WS, "old.pdf")]: writeStudy(setNote(study([1, 1, "One."], [2, 2, "Two."]), id(1), "mine"), "Old"),
    [recallKey(WS, "old.pdf")]: writeRecall({ [id(1)]: { due: T, ivl: 3, ease: 2.5, reps: 2, lapses: 0, last: T } }),
    [placesKey(WS)]: pinned(["old.pdf", 4], ["else.pdf", 1]),
  });

  it("excerpts, when they are due, and the pin; and Undo puts each back", async () => {
    const kv = full(), before = structuredClone([...kv.m]);
    const c = await carryOver(kv, WS, "old.pdf", "new.pdf", { study: true, title: "New" });
    expect(c).toMatchObject({ excerpts: 2, pin: true, left: 0 });
    expect(quotes(kv.m.get(studyKey(WS, "new.pdf")))).toEqual(["One.", "Two."]);
    expect(Object.keys(readRecall(kv.m.get(recallKey(WS, "new.pdf"))))).toEqual([id(1)]);
    expect(kv.m.has(studyKey(WS, "old.pdf"))).toBe(false);
    expect(readPlaces(kv.m.get(placesKey(WS))).pins.map((p) => [p.path, p.spot?.page])).toEqual([["new.pdf", 4], ["else.pdf", 1]]);
    await c.undo();
    expect(Object.fromEntries([...kv.m].filter(([k]) => !k.startsWith(placesKey(WS))))).toEqual(Object.fromEntries(before.filter(([k]) => !k.startsWith(placesKey(WS)))));
    expect(readPlaces(kv.m.get(placesKey(WS))).pins.map((p) => p.path).sort()).toEqual(["else.pdf", "old.pdf"]);
  });
  it("adds to what is there, and Undo keeps a card made since", async () => {
    const kv = full();
    await kv.set(studyKey(WS, "new.pdf"), writeStudy(setNote(study([7, 1, "One."], [8, 5, "Five."]), id(7), "theirs"), "New"));
    const c = await carryOver(kv, WS, "old.pdf", "new.pdf", { study: true, title: "" });
    const now = readStudy(kv.m.get(studyKey(WS, "new.pdf")));
    expect(now.excerpts.map((e) => [e.quote, e.note])).toEqual([["One.", "theirs\n\nmine"], ["Five.", ""], ["Two.", ""]]);
    await kv.set(studyKey(WS, "new.pdf"), writeStudy(addExcerpt(now, { page: 6, quote: "Since.", chapter: "", rects: [], rot: 0 }, id(9), T), "New"));
    await c.undo();
    expect(readStudy(kv.m.get(studyKey(WS, "new.pdf"))).excerpts.map((e) => [e.quote, e.note])).toEqual([["One.", "theirs"], ["Five.", ""], ["Since.", ""]]);
    expect(quotes(kv.m.get(studyKey(WS, "old.pdf")))).toEqual(["One.", "Two."]);
  });
  it("leaves everything where it was when it would not all fit", async () => {
    const many = (from: number, n: number) => study(...Array.from({ length: n }, (_, i): [number, number, string] => [from + i, 1, `Words ${from + i}.`]));
    expect(mergeStudies(many(0, STUDY_LIMITS.excerpts), many(5000, 1))).toBeNull();
    const kv = full();
    await kv.set(studyKey(WS, "new.pdf"), writeStudy(many(100, STUDY_LIMITS.excerpts - 1)));
    const before = structuredClone(kv.m.get(studyKey(WS, "new.pdf")));
    expect(await carryOver(kv, WS, "old.pdf", "new.pdf", { study: true, title: "" })).toMatchObject({ excerpts: 0, left: 2 });
    expect(kv.m.get(studyKey(WS, "new.pdf"))).toEqual(before);
    expect(quotes(kv.m.get(studyKey(WS, "old.pdf")))).toHaveLength(2);
  });
  it("does not touch excerpts while Study is off", async () => {
    const kv = full();
    expect(await carryOver(kv, WS, "old.pdf", "new.pdf", { study: false, title: "" })).toMatchObject({ excerpts: 0, pin: true });
    expect(quotes(kv.m.get(studyKey(WS, "old.pdf")))).toHaveLength(2);
  });
  it("joins two pins as places in one, or leaves both", () => {
    const joined = must(movePin(pinned(["old.pdf", 4], ["new.pdf", 2]), "old.pdf", "new.pdf", ""));
    expect(joined.pins).toHaveLength(1);
    expect([joined.pins[0]?.spot?.page, joined.pins[0]?.more?.map((m) => m.spot.page)]).toEqual([2, [4]]);
    expect(movePin(pinned(["new.pdf", 2]), "old.pdf", "new.pdf", "")).toBeNull();
    const p = pinned(["old.pdf", 9], ["new.pdf", 1]);
    const crowded: Places = { ...p, pins: p.pins.map((x) => (x.path === "new.pdf" ? { ...x, more: [2, 3, 4].map((n) => ({ id: `m${n}`, spot: spot(n) })) } : x)) };
    expect(movePin(crowded, "old.pdf", "new.pdf", "")).toBeNull();
  });
  it("says it in one line, by names a person can tell apart", () => {
    const none = { excerpts: 0, pin: false, page: 0, bookmarks: 0 };
    expect(carriedLine({ ...none, excerpts: 12 }, "a/quay-old.pdf", "a/quay.pdf")).toBe("Your 12 excerpts from quay-old.pdf are here now.");
    expect(carriedLine({ ...none, excerpts: 1 }, "in/quay.pdf", "done/quay.pdf")).toBe("Your excerpt from in/quay.pdf is here now.");
    expect(carriedLine({ ...none, pin: true, page: 3 }, "a.pdf", "b.pdf")).toBe("Your pin and your places from a.pdf are here now.");
    expect(carriedLine({ ...none, page: 3 }, "a.pdf", "b.pdf")).toBe("Back at page 3, where you were in a.pdf.");
    expect(carriedLine({ ...none, bookmarks: 1, page: 3 }, "a.pdf", "b.pdf")).toBe("Your bookmark from a.pdf is here now.");
    expect(carriedLine({ ...none, bookmarks: 2 }, "a.pdf", "b.pdf")).toBe("Your 2 bookmarks from a.pdf are here now.");
    expect(carriedLine({ ...none, marks: 2, page: 3 }, "a.pdf", "b.pdf")).toBe("What you kept on a.pdf is here now.");
    expect(carriedLine({ ...none, page: 1 }, "a.pdf", "b.pdf")).toBe("");
    expect(renamedLine("a.pdf", "b.pdf")).toBe("This PDF was renamed. It is b.pdf now.");
    expect(renamedLine("a.pdf", "x/y/a.pdf")).toBe("This PDF was moved. It is in x/y now.");
    expect(renamedLine("x/a.pdf", "a.pdf")).toBe("This PDF was moved. It is in your workspace folder now.");
  });
});

describe("what the other Labs tools keep goes along", () => {
  const ALL = { passed: true, sitting: true, paper: true, dates: true };
  const mark = (n: number): Mark => ({ id: `p${String(n).padStart(10, "0")}`, kind: "task", page: 1, quote: `Words ${n}.`, nth: 0, title: "T", item: `t${n}`, board: "", at: n });
  const ribbon = (path: string, id = "aaaaaaaaaaaa"): Sitting => ({ id, path, title: "T", from: 1, stop: 4, at: T, far: 1 });
  const stamp = (path: string, thing = "bill1") => ({ doc: docOf(path, ""), at: T, mark: { place: "bills", thing, within: "", title: "Power", at: T } });
  const date = (n: number, path: string, day: string): KeptDate => ({ id: `d${String(n).padStart(10, "0")}`, path, pdf: "Lease", page: 1, quote: "Ends on 1 May 2090.", mark: [8, 18], nth: 0, day, label: "Ends", at: n });
  const full = () => store({
    [passKey(WS, "old.pdf")]: writeMarks([mark(1), mark(2)]), [sitKey(WS)]: writeSittings([ribbon("old.pdf"), ribbon("else.pdf", "bbbbbbbbbbbb")]),
    [paperKey(WS)]: [stamp("old.pdf"), stamp("else.pdf", "bill2")], [datesKey(WS)]: writeDates({ told: true, items: [date(1, "old.pdf", "2090-05-01"), date(2, "else.pdf", "2090-06-01")] }),
  });
  const at = (kv: ReturnType<typeof store>, path: string) => ({
    marks: readMarks(kv.m.get(passKey(WS, path))).map((m) => m.item), ribbon: readSittings(kv.m.get(sitKey(WS))).some((s) => s.path === path),
    stamp: readKept(kv.m.get(paperKey(WS))).some((k) => k.doc === docOf(path, "")), dates: readDates(kv.m.get(datesKey(WS))).items.filter((d) => d.path === path).map((d) => d.day),
  });
  const NOTHING = { marks: [], ribbon: false, stamp: false, dates: [] }, OLD = { marks: ["t1", "t2"], ribbon: true, stamp: true, dates: ["2090-05-01"] };

  it("marks, the ribbon, the stamp and the dates; another PDF's stay, and Undo gives all of them back", async () => {
    const kv = full(), elsewhere = at(kv, "else.pdf"), c = await carryMarks(kv, WS, "old.pdf", "new.pdf", ALL);
    expect(c.count).toBe(4);
    expect([at(kv, "old.pdf"), at(kv, "new.pdf"), at(kv, "else.pdf")]).toEqual([NOTHING, OLD, elsewhere]);
    expect(await keepsMarks(kv, WS, "old.pdf", ALL)).toBe(false);
    await c.undo();
    expect([at(kv, "old.pdf"), at(kv, "new.pdf"), at(kv, "else.pdf")]).toEqual([OLD, NOTHING, elsewhere]);
  });
  it("moves and reads only what a tool that is on keeps", async () => {
    const kv = full(), asked: string[] = [], only = { ...kv, get: async (k: string) => { asked.push(k); return kv.get(k); } };
    expect((await carryMarks(only, WS, "old.pdf", "new.pdf", { ...ALL, passed: false, sitting: false, paper: false })).count).toBe(1);
    expect(new Set(asked)).toEqual(new Set([datesKey(WS)]));
    expect(at(kv, "old.pdf")).toEqual({ ...OLD, dates: [] });
    // Turned on later, the rest comes then, once.
    expect((await carryMarks(kv, WS, "old.pdf", "new.pdf", ALL)).count).toBe(3);
    expect((await carryMarks(kv, WS, "old.pdf", "new.pdf", ALL)).count).toBe(0);
    expect(at(kv, "new.pdf")).toEqual(OLD);
  });
  it("replaces nothing at the new path, and leaves marks that would be too many where they are", async () => {
    const kv = full(), many = Array.from({ length: PASS_LIMITS.marks - 1 }, (_, i) => mark(100 + i));
    kv.m.set(passKey(WS, "new.pdf"), writeMarks(many));
    kv.m.set(sitKey(WS), writeSittings([ribbon("old.pdf"), ribbon("new.pdf", "cccccccccccc")]));
    kv.m.set(paperKey(WS), [stamp("old.pdf"), stamp("new.pdf", "bill9")]);
    expect((await carryMarks(kv, WS, "old.pdf", "new.pdf", { ...ALL, dates: false })).count).toBe(0);
    expect(at(kv, "old.pdf")).toEqual(OLD);
    expect(readMarks(kv.m.get(passKey(WS, "new.pdf")))).toHaveLength(many.length);
  });
  it("keeps a mark made since when it is undone", async () => {
    const kv = full(), c = await carryMarks(kv, WS, "old.pdf", "new.pdf", ALL);
    kv.m.set(passKey(WS, "new.pdf"), writeMarks([...readMarks(kv.m.get(passKey(WS, "new.pdf"))), mark(3)]));
    await c.undo();
    expect([at(kv, "old.pdf").marks, at(kv, "new.pdf").marks]).toEqual([["t1", "t2"], ["t3"]]);
  });
  it("is written on top of what another pane wrote meanwhile", async () => {
    const kv = full();
    let first = true;
    const swap = { ...kv, compareExchange: async (k: string, _was: unknown, next: unknown) => {
      if (first) { first = false; kv.m.set(datesKey(WS), writeDates({ told: true, items: [...readDates(kv.m.get(datesKey(WS))).items, date(7, "third.pdf", "2091-01-01")] })); return false; }
      kv.m.set(k, structuredClone(next)); return true;
    } };
    await carryMarks(swap, WS, "old.pdf", "new.pdf", { passed: false, sitting: false, paper: false, dates: true });
    expect(readDates(kv.m.get(datesKey(WS))).items.map((d) => d.path)).toEqual(["new.pdf", "else.pdf", "third.pdf"]);
  });
});

describe("looking for a missing PDF", () => {
  const file = (name: string, size = 10): Entry => ({ name, kind: "file", size, mtime: 1 }), dir = (name: string): Entry => ({ name, kind: "dir", size: 0, mtime: 1 });
  const TREE: Record<string, Entry[]> = {
    "": [file("zebra.pdf"), file("notes.txt"), dir("papers"), dir("node_modules"), dir(".ssh"), dir("locked"), { ...file("link.pdf"), kind: "symlink" }],
    papers: [file("Quay walls 2026.pdf", 44), file("tides.PDF"), dir("old")], "papers/old": [file("quay.pdf", 44)], node_modules: [file("no.pdf")], ".ssh": [file("id.pdf")],
  };
  const list = async (f: string) => { const l = TREE[f]; if (!l) throw new Error("refused"); return l; };
  it("lists the folder's PDFs, passing over what it can't or shouldn't read", async () => {
    const { pdfs, cut } = await pdfsUnder(list);
    expect(pdfs.map((p) => p.path)).toEqual(["zebra.pdf", "papers/Quay walls 2026.pdf", "papers/tides.PDF", "papers/old/quay.pdf"]);
    expect(cut).toBe(false);
    expect((await pdfsUnder(async (f) => [dir(`${f.length}`)])).cut).toBe(true);
  });
  it("offers the same file first, then names like the old one", async () => {
    const { pdfs } = await pdfsUnder(list), read: string[] = [];
    const want = printOf(44, new Uint8Array([1]), new Uint8Array([2]));
    const same = await theSame(pdfs, want, async (p) => { read.push(p.path); return p.path === "papers/old/quay.pdf" ? want : "zz.1"; });
    expect(same).toBe("papers/old/quay.pdf");
    expect(read).toEqual(["papers/Quay walls 2026.pdf", "papers/old/quay.pdf"]); // only files of its size are opened
    expect(rank(pdfs, "quay walls.pdf", same).map((p) => p.path)).toEqual(["papers/old/quay.pdf", "papers/Quay walls 2026.pdf", "papers/tides.PDF", "zebra.pdf"]);
    expect(await theSame(pdfs, undefined, async () => want)).toBeNull();
    expect(matching(pdfs, "papers QUAY").map((p) => p.path)).toEqual(["papers/Quay walls 2026.pdf", "papers/old/quay.pdf"]);
  });
});

it("styles a page's thumbnail only in the Pages list: the kit's segmented control and switch have a .thumb too", () => {
  const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const bare = [...css.matchAll(/([^{}]+)\{/g)].flatMap((m) => (m[1] ?? "").split(",")).map((x) => x.trim()).filter((x) => /(^|\s)\.thumb(?![-\w])/.test(x) && !x.startsWith(".thumbs > ") && !x.endsWith(" canvas"));
  expect(bare).toEqual([]);
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../pages", async () => { const { signal } = await import("@preact/signals"); return { evalIn: vi.fn(), onPageClosed: vi.fn(), pages: signal({ t1: { wvId: "w1", loading: false, loadStart: 1, loadCompletion: 1 } }) }; });
vi.mock("../tabActions", () => ({ openTab: vi.fn() }));
import { mini } from "../mini";
import { pages } from "../pages";
import { orgPolicy } from "../orgPolicy";
import { tabs } from "../state";
import type { Tab } from "../core/types";
import { backToList, closeCollect, collect, knownFrom, nameFolder, namesFor, noteMoved, openCollect, picked, save, stopSaving, tick, tryAgain, undoSave, wantsNumbers, type CollectDeps } from "./live";
import { findAll } from "./found";
import { file, picture, scan } from "./rows.fixture";
import type { Raw } from "./scan";

const b64 = (s: string) => Buffer.from(s, "latin1").toString("base64");
/** A page, its site and Files, as far as this asks them. */
function world(items: Raw[], site: Record<string, { body?: string; type?: string; status?: number; no?: true; parts?: number }>) {
  const disk = new Map<string, string>(), kv = new Map<string, unknown>(), jobs = new Map<number, { u: string; at: number }>(), asked: string[] = [], calls: { action: string; input: Record<string, unknown> }[] = [], said: string[] = [];
  let batch = 0, now = Date.UTC(2026, 11, 24, 12), refuse = "";
  const made = new Map<string, { folder: string; files: string[]; fresh: boolean }>(), parts = new Map<string, string>();
  const at = (u: string) => site[u.replace("https://a.example/", "")] ?? { status: 404 };
  const d: CollectDeps = {
    run: async (_t, s) => {
      if (s.includes("out.url") || s.includes("url: String(location.href)")) return JSON.stringify(scan(items));
      if (s.includes("Object.defineProperty(window")) return true;
      const call = /JSON\.stringify\(h\.(\w+)\((.*)\) \?\? null\)/s.exec(s);
      if (!call) return null;
      const args = JSON.parse(`[${call[2]}]`) as unknown[];
      if (call[1] === "take") return JSON.stringify({ f: [], t: [], left: 0 });
      if (call[1] === "get") { jobs.set(args[0] as number, { u: args[1] as string, at: 0 }); asked.push((args[1] as string).replace("https://a.example/", "")); return null; }
      if (call[1] !== "read") return null;
      const j = jobs.get(args[0] as number);
      if (!j) return null;
      const r = at(j.u);
      if (r.no) return JSON.stringify({ s: "no", h: null, got: 0, left: 0, b: "" });
      const head = { st: r.status ?? 200, ok: !r.status || r.status < 400, t: r.type ?? "application/pdf", n: r.body?.length ?? 0, m: 0, d: "" };
      if (!head.ok) return JSON.stringify({ s: "bad", h: head, got: 0, left: 0, b: "" });
      j.at++;
      return JSON.stringify({ s: j.at < (r.parts ?? 1) ? "go" : "end", h: head, got: j.at, left: 0, b: b64(r.body ?? "") });
    },
    invoke: async (action, input) => {
      const i = input as Record<string, unknown>;
      calls.push({ action, input: i });
      if (refuse) throw { code: "conflict", message: refuse };
      if (action === "files.list.v1") return { entries: [...new Set([...disk.keys()].map((k) => k.split("/")[0]))].map((name) => ({ name })) };
      if (action === "files.read.v1") { const t = disk.get(i.path as string); if (t === undefined) throw { code: "not_found" }; return { preview: { kind: "markdown", content: t }, revision: "0123456789abcdef" }; }
      if (action === "files.write.v1") { disk.set(i.path as string, i.content as string); return {}; }
      if (action === "files.write.many.undo.v1") { const m = made.get(i.id as string); for (const f of m?.files ?? []) disk.delete(f); return { putAway: m?.files.length ?? 0, leftCount: 0 }; }
      if (action !== "files.page.keep.v1") throw new Error(action);
      let id = i.id as string | undefined;
      if (!id) { id = `many_${++batch}`; made.set(id, { folder: i.folder as string, files: [], fresh: i.fresh === true }); }
      const m = made.get(id);
      if (!m) throw { code: "not_found" };
      if (i.drop) { parts.delete(i.part as string); return { id, folder: m.folder }; }
      const body = Buffer.from(i.data as string, "base64").toString("utf8"), part = i.part as string | undefined ?? (i.more ? `p${parts.size + 1}` : undefined);
      if (part) { parts.set(part, (parts.get(part) ?? "") + body); if (i.more) return { id, folder: m.folder, part }; }
      const path = `${m.folder}/${i.name}`;
      disk.set(path, part ? parts.get(part) ?? "" : body); if (part) parts.delete(part);
      m.files.push(path);
      return { id, folder: m.folder, path, name: i.name, bytes: body.length };
    },
    kv: { get: async (k) => kv.get(k), set: async (k, v) => { kv.set(k, structuredClone(v)); }, delete: async (k) => { kv.delete(k); }, list: async (p) => [...kv.keys()].filter((k) => k.startsWith(p)) },
    now: () => now, say: (t) => { said.push(t); }, pause: async () => {},
  };
  return { d, disk, kv, asked, calls, said, made, parts, later: (ms: number) => { now += ms; }, refuse: (s: string) => { refuse = s; } };
}
const tab = (o: Partial<Tab> = {}) => ({ id: "t1", url: "https://a.example/course", title: "Course", ...o }) as Tab;
const put = (t: Tab) => { tabs.value = { ...tabs.peek(), tabs: [t], activeId: "t1" }; };
const settled = () => vi.waitFor(() => { expect(collect.value?.phase).not.toBe("reading"); });
const open = async (w: ReturnType<typeof world>) => { closeCollect(); openCollect("t1", w.d); await settled(); };
const names = (w: ReturnType<typeof world>) => [...w.disk.keys()].sort();
const course = [file("w1.pdf", "Week 1: Tides"), file("w2.pdf", "Week 2"), file("book.pdf", "Handbook")];
const PDF = { body: "%PDF one" };
beforeEach(() => { vi.spyOn(mini, "context", "get").mockReturnValue({ workspace: "ws" } as never); put(tab()); pages.value = { t1: { wvId: "w1", loading: false, loadStart: 1, loadCompletion: 1 } } as never; });
afterEach(() => { if (collect.peek()?.phase === "saving") stopSaving(); collect.value = null; orgPolicy.value = { ...orgPolicy.peek(), downloads: "allow", blockedDomains: [] }; });

describe("saving", () => {
  it("puts what was ticked in a folder named after the page, with a note, and one undo takes it all back", async () => {
    const w = world(course, { "w1.pdf": PDF, "w2.pdf": PDF, "book.pdf": PDF });
    await open(w);
    expect(collect.value).toMatchObject({ phase: "pick", folder: "Course" });
    await save();
    expect(names(w)).toEqual(["Course/Handbook.pdf", "Course/README.md", "Course/Week 1 - Tides.pdf", "Course/Week 2.pdf"]);
    expect(w.disk.get("Course/README.md")).toContain("| Week 1 - Tides.pdf | Week 1: Tides | w1.pdf |");
    expect(collect.value).toMatchObject({ phase: "done", saved: { folder: "Course", count: 3, missed: 0 } });
    expect(w.kv.size).toBe(1);
    await undoSave();
    expect(names(w)).toEqual([]);
    expect(w.kv.size).toBe(0);
    expect(collect.value).toMatchObject({ phase: "pick", told: "Moved 3 files to Trash" });
    expect(collect.value?.ticks.size).toBe(3);
  });
  it("a folder of that name that has nothing to do with it is left alone", async () => {
    const w = world(course, { "w1.pdf": PDF, "w2.pdf": PDF, "book.pdf": PDF });
    w.disk.set("course/mine.txt", "x");
    await open(w);
    expect(collect.value?.folder).toBe("Course 2");
    await save();
    expect(w.calls.find((c) => c.action === "files.page.keep.v1")?.input).toMatchObject({ folder: "Course 2", fresh: true, source: { url: expect.stringContaining("a.example") } });
  });
  it("says for each file why it did not arrive, and Try again brings those into the same save", async () => {
    const site: Parameters<typeof world>[1] = { "w1.pdf": PDF, "w2.pdf": { body: "<!doctype html><title>Sign in</title>", type: "text/html" }, "book.pdf": { status: 500 } };
    const w = world(course, site);
    await open(w); await save();
    const key = (n: number) => collect.value?.found.documents[n]?.key as string;
    expect(collect.value?.rows[key(1)]).toMatchObject({ state: "bad", why: expect.stringContaining("sign-in"), open: true });
    expect(collect.value?.rows[key(2)]).toMatchObject({ state: "bad", why: "The site did not send it." });
    expect(collect.value?.saved).toMatchObject({ count: 1, missed: 2 });
    site["w2.pdf"] = PDF; site["book.pdf"] = PDF;
    await tryAgain();
    expect(collect.value?.saved).toMatchObject({ count: 3, missed: 0 });
    expect(w.made.size).toBe(1);
    const note = w.disk.get("Course/README.md") ?? "";
    expect(note.match(/\| .*\.pdf \|/g)).toHaveLength(3);
    expect(note).not.toContain("## Added");
    await undoSave();
    expect(names(w)).toEqual([]);
  });
  it("never keeps a program that calls itself a document", async () => {
    const w = world([file("w1.pdf", "Week 1"), file("w2.pdf", "Week 2")], { "w1.pdf": { body: "MZ\x90\x00 this program" }, "w2.pdf": { body: "%PDF", type: "application/x-msdownload" } });
    await open(w); await save();
    expect(names(w)).toEqual([]);
    expect(Object.values(collect.value?.rows ?? {}).map((r) => r.state === "bad" && r.why)).toEqual(Array(2).fill("It is a program, although its name says otherwise. It was not saved."));
  });
  it("a large file goes over in parts; stopping forgets the half of it and keeps the ones before", async () => {
    const big = { body: "x".repeat(720 * 1024), parts: 20 };
    const w = world([file("w1.pdf", "Week 1"), file("big.zip", "Data")], { "w1.pdf": PDF, "big.zip": { ...big, type: "application/zip" } });
    await open(w);
    const invoke = w.d.invoke;
    w.d.invoke = async (a, i) => { const r = await invoke(a, i); if ((i as { more?: boolean }).more) stopSaving(); return r; };
    await save();
    expect(w.parts.size).toBe(0);
    expect(names(w)).toEqual(["Course/README.md", "Course/Week 1.pdf"]);
    expect(collect.value).toMatchObject({ phase: "done", saved: { count: 1, stopped: true } });
    w.d.invoke = invoke;
    closeCollect(); await open(w);
    // What was stopped is new again.
    expect(picked(collect.value as never).map((x) => x.words)).toEqual(["Data"]);
    await save();
    expect(w.disk.get("Course/Data.zip")).toHaveLength(720 * 1024 * 20);
  });
  it.each(["stopped", "broke off"])("a first large file that %s leaves no folder behind, and the next try goes where the person says", async (how) => {
    const site: Parameters<typeof world>[1] = { "big.zip": { body: "x".repeat(720 * 1024), parts: 20, type: "application/zip" } };
    const w = world([file("big.zip", "Data")], site);
    await open(w);
    const invoke = w.d.invoke;
    w.d.invoke = async (a, i) => { const r = await invoke(a, i); if ((i as { more?: boolean }).more) { if (how === "stopped") stopSaving(); else site["big.zip"] = { no: true }; } return r; };
    await save();
    expect(names(w)).toEqual([]);
    expect(w.calls.filter((c) => c.action === "files.write.many.undo.v1").map((c) => c.input)).toEqual([{ id: "many_1" }]);
    w.d.invoke = invoke; site["big.zip"] = { body: "PK", type: "application/zip" };
    if (how === "broke off") backToList();
    expect(collect.value?.phase).toBe("pick");
    nameFolder("Term papers");
    await save();
    expect(names(w)).toEqual(["Term papers/Data.zip", "Term papers/README.md"]);
    expect(collect.value?.saved).toMatchObject({ folder: "Term papers", count: 1 });
  });
  it("when Files says no, it ends there, with the reason, and the list stays", async () => {
    const w = world(course, { "w1.pdf": PDF });
    await open(w);
    w.refuse("“Course” is a file, so nothing can be saved in it. Choose another name.");
    await save();
    expect(collect.value).toMatchObject({ phase: "pick", trouble: "“Course” is a file, so nothing can be saved in it. Choose another name." });
    expect(w.asked).toEqual(["w1.pdf"]);
  });
  it("a larger picture that is not there gives way to the next size, and is named for what it is", async () => {
    const w = world([picture("s.jpg", "The market", { link: "https://a.example/full.jpg", from: [{ u: "https://a.example/m.jpg", w: 1200 }] })], { "m.jpg": { body: "RIFF....WEBP", type: "image/webp" } });
    await open(w); await save();
    expect(w.asked).toEqual(["full.jpg", "m.jpg"]);
    expect(names(w)).toContain("Course/The market.webp");
  });
  it("leaving the page ends it: the rest says so", async () => {
    const w = world(course, { "w1.pdf": PDF, "w2.pdf": PDF, "book.pdf": PDF });
    await open(w);
    const invoke = w.d.invoke;
    w.d.invoke = async (a, i) => { const r = await invoke(a, i); if (a === "files.page.keep.v1") put(tab({ url: "https://b.example/" })); return r; };
    await save();
    expect(w.asked).toEqual(["w1.pdf"]);
    expect(collect.value?.saved).toMatchObject({ count: 1, missed: 2 });
  });
});

describe("coming back", () => {
  it("ticks only what is new, saves it beside the rest, and adds to the note, which an undo puts back", async () => {
    const items = [...course], w = world(items, { "w1.pdf": PDF, "w2.pdf": PDF, "book.pdf": PDF, "w3.pdf": PDF });
    await open(w); await save();
    const note = `${w.disk.get("Course/README.md")}\nMy words.\n`;
    w.disk.set("Course/README.md", note);
    w.later(12 * 24 * 3600_000); items.push(file("w3.pdf", "Week 3"));
    await open(w);
    expect(picked(collect.value as never).map((x) => x.words)).toEqual(["Week 3"]);
    expect(collect.value?.folder).toBe("Course");
    await save();
    expect(names(w)).toContain("Course/Week 3.pdf");
    expect(w.disk.get("Course/README.md")).toMatch(/My words\.\n\n## Added on 5 January 2027/);
    await undoSave();
    expect(w.disk.get("Course/README.md")).toBe(note);
    expect(names(w)).toHaveLength(4);
    await open(w);
    expect(picked(collect.value as never)).toHaveLength(1);
  });
  it("a changed file is kept beside the old one, with the day in its name", () => {
    const f = findAll(scan(course)), c = { found: f, known: {}, news: { [f.documents[0]?.key as string]: "changed" }, was: { n: 0 }, ticks: new Set() } as never;
    expect(namesFor(c, f.documents.slice(0, 1), 0, new Date(2027, 0, 5))).toEqual(["Week 1 - Tides 2027-01-05.pdf"]);
  });
  it("numbers an album, not a course, and goes on counting where it stopped", () => {
    const album = findAll(scan(["The market", "At the stall", "Boats"].map((t, i) => picture(`${i}.jpg`, t)))), docs = findAll(scan(course));
    const base = { known: {}, news: null, was: null, ticks: new Set() };
    expect(wantsNumbers({ ...base, found: album } as never, album.pictures)).toBe(true);
    expect(wantsNumbers({ ...base, found: docs } as never, docs.documents)).toBe(false);
    expect(namesFor({ ...base, found: album, was: { n: 12 } } as never, album.pictures, 12, new Date())).toEqual(["13 The market.jpg", "14 At the stall.jpg", "15 Boats.jpg"]);
  });
});

describe("what it leaves alone", () => {
  it("an agent's tab, and a place where downloads are not allowed", () => {
    const w = world(course, {});
    put(tab({ agent: true }));
    expect(openCollect("t1", w.d)).toBe(false);
    put(tab()); orgPolicy.value = { ...orgPolicy.peek(), downloads: "block" };
    expect(openCollect("t1", w.d)).toBe(false);
    expect(w.said).toEqual([expect.stringContaining("agent’s"), "Your organisation doesn't allow downloads in the Browser."]);
    expect(collect.value).toBeNull();
  });
  it("a private tab: the files are saved, and nothing says where they are from", async () => {
    put(tab({ private: true }));
    const w = world(course, { "w1.pdf": PDF, "w2.pdf": PDF, "book.pdf": PDF });
    await open(w);
    expect(collect.value?.folder).toBe("Saved files");
    await save();
    expect(names(w)).toEqual(["Saved files/Handbook.pdf", "Saved files/Week 1 - Tides.pdf", "Saved files/Week 2.pdf"]);
    expect(w.kv.size).toBe(0);
    expect(JSON.stringify(w.calls)).not.toContain("a.example");
  });
  it("a page that moved on while the list showed", async () => {
    const w = world(course, {});
    await open(w);
    put(tab({ url: "https://b.example/" }));
    noteMoved();
    expect(collect.value).toMatchObject({ phase: "problem", problem: "changed" });
  });
  it("sites the organisation blocks", async () => {
    orgPolicy.value = { ...orgPolicy.peek(), blockedDomains: ["library.example"] };
    const w = world([...course, { ...file("", "Atlas"), u: "https://library.example/atlas.pdf" }], {});
    await open(w);
    expect(collect.value?.found.documents).toHaveLength(3);
  });
});

it("what a site says about a file before it is saved", () => {
  const [x, y] = findAll(scan([file("w1.pdf", "Week 1"), { ...file("", "Atlas"), u: "https://b.example/a.pdf" }, ])).documents as [never, never];
  const head = { status: 200, ok: true, type: "application/pdf", size: 5, at: 9, name: "" };
  expect(knownFrom(x, head)).toEqual({ size: 5, at: 9 });
  expect(knownFrom(x, { ...head, type: "text/html" })).toEqual({ bad: "page" });
  expect(knownFrom(x, { ...head, ok: false, status: 404 })).toEqual({ bad: "gone" });
  expect(knownFrom(x, { ...head, ok: false, status: 405 })).toEqual({});
  expect([knownFrom(x, null), knownFrom(y, null)]).toEqual([{}, { bad: "away" }]);
  const named = findAll(scan([file("get?id=4", "Rota", { d: "x" })])).documents[0] as never;
  expect(knownFrom(named, { ...head, type: "application/octet-stream", name: "rota.exe" })).toMatchObject({ ext: "exe" });
});
it("ticks what the person says", async () => {
  const w = world(course, {});
  await open(w);
  tick(collect.value?.found.documents.map((x) => x.key) ?? [], false);
  expect(collect.value).toMatchObject({ touched: true });
  expect(collect.value?.ticks.size).toBe(0);
  await save();
  expect(collect.value?.phase).toBe("pick");
});

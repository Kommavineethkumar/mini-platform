// All PDFs (study/library.ts): which excerpts are read, how they are found, and Notes' rows for them (keptExcerpts.ts, worker.ts).
import { describe, expect, it } from "vitest";
import { parseKeptAbout, parseKeptDetail, parseKeptList } from "@mini/sdk/kept";
import worker, { docKey } from "../src/worker";
import { RECENT_KEY } from "../src/core";
import { loadStudies, pathOfKey, pickKey, pickedFrom, searchStudies, withOpen } from "../src/study/library";
import { addExcerpt, setNote, studyKey, writeStudy, type NewExcerpt, type Study } from "../src/study/model";
import { must } from "./labs-kit";

const WS = "local:ws_1", T = 1_700_000_000_000;
const id = (n: number) => `x${n.toString(36).padStart(10, "0")}`;
const n = (page: number, quote: string): NewExcerpt => ({ page, quote, chapter: "", rects: [{ x: 0.1, y: 0.2, w: 0.5, h: 0.02 }], rot: 0 });
const study = (at: number, ...list: NewExcerpt[]): Study => list.reduce((s, e, i) => addExcerpt(s, e, id(i), at + i), { excerpts: [] } as Study);
const STORE: Record<string, unknown> = {
  [studyKey(WS, "a/cells.pdf")]: writeStudy(setNote(study(T, n(12, "Mitosis has four phases."), n(3, "Cells divide.")), id(0), "for the exam"), "Cells"),
  [studyKey(WS, "über: 2.pdf")]: writeStudy(study(T + 100, n(1, "Café society."))),
  [studyKey(WS, "empty.pdf")]: writeStudy({ excerpts: [] }, "Empty"),
  [studyKey("local:ws_10", "theirs.pdf")]: writeStudy(study(T, n(1, "Another workspace."))),
  [studyKey(WS, "notes.txt")]: writeStudy(study(T, n(1, "Not a PDF."))),
  [studyKey(WS, ".ssh/id.pdf")]: writeStudy(study(T, n(1, "Blocked."))),
  [`mini.reader.study.v1:${encodeURIComponent(WS)}:%E0%A4%A`]: writeStudy(study(T, n(1, "A broken key."))),
};
const kv = {
  getPrefix: async <V,>(prefix = "") => Object.entries(STORE).filter(([k]) => k.startsWith(prefix)).map(([key, value]) => ({ key, value: value as V })),
  get: async <V,>(key: string) => STORE[key] as V | undefined,
};

describe("loadStudies", () => {
  it("reads this workspace's PDFs only, the one excerpted from last first, named by its title or file", async () => {
    const got = await loadStudies(kv, WS);
    expect(got.map((d) => [d.path, d.title, d.excerpts.map((e) => e.page)])).toEqual([["über: 2.pdf", "über: 2", [1]], ["a/cells.pdf", "Cells", [3, 12]]]);
  });
  it("works on a host without getPrefix, and passes on any other failure", async () => {
    const list = async (prefix = "") => Object.keys(STORE).filter((k) => k.startsWith(prefix));
    expect(await loadStudies({ get: kv.get, list }, WS)).toHaveLength(2);
    expect(await loadStudies({ get: kv.get, list, getPrefix: async () => { throw new Error("storage.kv has no operation `getPrefix`"); } }, WS)).toHaveLength(2);
    await expect(loadStudies({ get: kv.get, list, getPrefix: async () => { throw new Error("disk"); } }, WS)).rejects.toThrow("disk");
  });
  it("names no PDF from another workspace's key", () => {
    expect(pathOfKey(studyKey("local:ws_10", "a.pdf"), WS)).toBeNull();
    expect(pathOfKey(studyKey(WS, "../a.pdf"), WS)).toBeNull();
    expect(pathOfKey(studyKey(WS, "a b:c.pdf"), WS)).toBe("a b:c.pdf");
  });
});

describe("searching and picking", () => {
  it("looks in the passage, the person's own words and the PDF's title, whatever the accents", async () => {
    const all = await loadStudies(kv, WS);
    const quotes = (q: string) => searchStudies(all, q).flatMap((d) => d.excerpts.map((e) => e.quote));
    expect(quotes("EXAM mitosis")).toEqual(["Mitosis has four phases."]);
    expect(quotes("cafe")).toEqual(["Café society."]);
    expect(quotes("cells")).toEqual(["Cells divide.", "Mitosis has four phases."]);
    expect(quotes("nowhere")).toEqual([]);
    expect(quotes(" ")).toHaveLength(3);
  });
  it("shows the open PDF as it is on screen, and drops it with its last excerpt", async () => {
    const all = await loadStudies(kv, WS);
    const open = { path: "a/cells.pdf", title: "Cells", excerpts: study(T + 900, n(5, "Just now.")).excerpts };
    expect(withOpen(all, open).map((d) => d.excerpts.map((e) => e.quote))).toEqual([["Just now."], ["Café society."]]);
    expect(withOpen(all, { ...open, excerpts: [] })).toHaveLength(1);
    expect(withOpen(all, null)).toHaveLength(2);
  });
  it("two PDFs with the same excerpt id are picked apart", async () => {
    const all = await loadStudies(kv, WS);
    expect(pickedFrom(all, new Set([pickKey("a/cells.pdf", id(0))])).map((d) => [d.path, d.excerpts.length])).toEqual([["a/cells.pdf", 1]]);
  });
});

// ---------------------------------------------------------------- in Notes

const NOTES = { kind: "app", appId: "dev.mini.notes" };
function ctxOf(o: { actor?: unknown; task?: string; settings?: unknown } = {}) {
  const store: Record<string, unknown> = { ...STORE, [RECENT_KEY]: ["a/cells.pdf"], [docKey("a/cells.pdf")]: { path: "a/cells.pdf", title: "Cells", page: 4, pages: 40, progress: 0.1, updatedAt: T + 50 } };
  const calls: { op: string; key?: string }[] = [];
  const ctx = {
    actor: "actor" in o ? o.actor : NOTES, ...(o.task ? { task: o.task } : {}), context: { workspace: WS }, settings: o.settings ?? { labsStudy: true }, log() {},
    async invoke() { throw new Error("no"); },
    async cap(cap: string, op: string, a: { key?: string; keys?: string[]; prefix?: string }) {
      calls.push({ op, key: a.key ?? a.prefix });
      if (cap !== "storage.kv") throw new Error(`undeclared ${cap}`);
      if (op === "get") return { value: store[a.key ?? ""] ?? null };
      if (op === "getMany") return { values: Object.fromEntries((a.keys ?? []).filter((k) => k in store).map((k) => [k, store[k]])) };
      if (op === "getPrefix") return { entries: Object.entries(store).filter(([k]) => k.startsWith(a.prefix ?? "")).map(([key, value]) => ({ key, value })) };
      throw new Error(`no writes: ${op}`);
    },
  };
  return { ctx: ctx as never, calls };
}
const list = async (input: unknown, ctx: never) => { const raw = await worker["reader.kept.list.v1"](input as never, ctx); expect(parseKeptList(JSON.parse(JSON.stringify(raw)))).toEqual(raw); return raw; };
const item = async (input: unknown, ctx: never) => { const raw = await worker["reader.kept.item.v1"](input as never, ctx); expect(parseKeptDetail(JSON.parse(JSON.stringify(raw)))).toEqual(raw); return raw; };
const about = async (path: string, ctx: never) => { const raw = await worker["reader.kept.about.v1"]({ subject: { kind: "document", path } } as never, ctx); expect(parseKeptAbout(JSON.parse(JSON.stringify(raw)))).toEqual(raw); return raw; };

describe("excerpts in Notes", () => {
  it("are a second private source, each opening at its passage", async () => {
    const got = await list({}, ctxOf().ctx);
    expect(got.sources).toEqual([expect.objectContaining({ id: "recent", count: 1 }), { id: "excerpts", label: "Excerpts", icon: "bookmark", private: true, count: 3 }]);
    expect(got.items.map((i) => [i.source, i.title])).toEqual([["excerpts", "Café society."], ["recent", "Cells"], ["excerpts", "Cells divide."], ["excerpts", "Mitosis has four phases."]]);
    expect(got.items[3]).toEqual({ id: `${docKey("a/cells.pdf")}:${id(0)}`, source: "excerpts", title: "Mitosis has four phases.", snippet: "for the exam", badge: "Page 12", scope: "Cells", updatedAt: T, open: { view: "main", params: { path: "a/cells.pdf", page: 12, quote: "Mitosis has four phases." } } });
    expect((await list({ source: "excerpts", query: "exam" }, ctxOf().ctx)).items).toHaveLength(1);
    expect((await list({ source: "recent" }, ctxOf().ctx)).items).toHaveLength(1);
  });
  it("about a PDF, its own excerpts in reading order, whether or not it was read lately", async () => {
    const got = await about("a/cells.pdf", ctxOf().ctx);
    expect(got.sections.map((x) => [x.label, x.items.map((i) => i.title)])).toEqual([["Where you stopped reading", ["Cells"]], ["Your excerpts", ["Cells divide.", "Mitosis has four phases."]]]);
    expect((await about("über: 2.pdf", ctxOf().ctx)).sections.map((x) => x.id)).toEqual(["excerpts"]);
    expect((await about("empty.pdf", ctxOf().ctx)).sections).toEqual([]);
  });
  it("a long passage still opens: what goes back fits, and starts as the passage does", async () => {
    const quote = "長い引用文です。".repeat(140), key = studyKey(WS, "長.pdf");
    STORE[key] = writeStudy(study(T, n(2, quote)));
    try {
      const { params } = must((await about("長.pdf", ctxOf().ctx)).sections[0]?.items[0]).open as unknown as { params: { quote: string } };
      expect(quote.startsWith(params.quote)).toBe(true);
      expect(params.quote.length).toBeGreaterThan(40);
    } finally { delete STORE[key]; }
  });
  it("a search finds words the row has no room for, and the person's own, and says where they stand", async () => {
    const quote = `${"The harbour sleeps in winter. ".repeat(12)}Only the limestone wall is awake.`, key = studyKey(WS, "quay.pdf");
    STORE[key] = writeStudy(setNote(study(T, n(2, quote)), id(0), "Ask Mira"), "Quays");
    try {
      const [found] = (await list({ query: "limestone" }, ctxOf().ctx)).items;
      expect(found?.title).not.toContain("limestone");
      expect(found?.match).toMatch(/^….*limestone wall is awake/);
      expect((await list({ query: "mira" }, ctxOf().ctx)).items.map((i) => i.match)).toEqual(["Your note: Ask Mira"]);
      expect((await list({ query: "quays harbour" }, ctxOf().ctx)).items[0]).not.toHaveProperty("match");
      // Added to a note it is whole.
      expect(await item({ source: "excerpts", id: found?.id }, ctxOf().ctx)).toEqual({ item: expect.objectContaining({ id: found?.id }), text: quote, facts: [{ label: "PDF", value: "Quays" }, { label: "Page", value: "2" }, { label: "Your note", value: "Ask Mira" }] });
      for (const c of [{ settings: {} }, { actor: { kind: "agent" } }, { actor: NOTES, task: "run_1" }, { actor: { kind: "user" } }]) expect(await item({ source: "excerpts", id: found?.id }, ctxOf(c).ctx)).toEqual({ item: null });
    } finally { delete STORE[key]; }
    expect(await item({ source: "recent", id: docKey("a/cells.pdf") }, ctxOf().ctx)).toMatchObject({ item: { title: "Cells" } });
    for (const bad of [undefined, { source: "excerpts", id: "nope" }, { source: "recent", id: "nope" }, { source: "other", id: "x" }]) expect(await item(bad, ctxOf().ctx)).toEqual({ item: null });
  });
  it("are not read with Study off, nor for an agent run, another app or the shell", async () => {
    for (const settings of [{}, { labsStudy: "true" }]) {
      const f = ctxOf({ settings });
      expect((await list({}, f.ctx)).sources.map((x) => x.id)).toEqual(["recent"]);
      expect((await about("a/cells.pdf", f.ctx)).sections.map((x) => x.id)).toEqual(["reading"]);
      expect(f.calls.some((c) => String(c.key).startsWith("mini.reader.study"))).toBe(false);
    }
    for (const c of [{ actor: { kind: "agent" } }, { actor: NOTES, task: "run_1" }, { actor: { kind: "app", appId: "dev.mini.agent" } }, { actor: { kind: "external" } }, { actor: { kind: "user" } }]) {
      const f = ctxOf(c);
      expect(await list({}, f.ctx)).toEqual({ sources: [], items: [], total: 0 });
      expect(await about("a/cells.pdf", f.ctx)).toEqual({ sections: [] });
      expect(f.calls).toEqual([]);
    }
  });
});

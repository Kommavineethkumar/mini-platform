// Find in all PDFs (findall/): what counts as found and what is shown of it, the text kept between searches, and one search
// through the folder: as they come, a few at a time, ended by the next. The reading of real PDFs goes through the real engine.
import { describe, expect, it } from "vitest";
import { checkLauncherScreen, launcherActionAllowed, type LauncherItem } from "@mini/types/launcher";
import { createTestHost } from "@mini/sdk/testing";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import { foldText, inside, pageText, saysAll, termsOf } from "../src/findall/match";
import { wordsOf } from "../src/findall/read";
import { AllPdfs, type Progress } from "../src/findall/run";
import { loadHeads, loadPages, savePages, WORDS_PREFIX, type Words, type WordsKv } from "../src/findall/saved";
import { placeOn } from "../src/passageSeek";
import worker from "../src/worker";
import { bytesModel } from "./pdf-node";
import { synthPdf } from "./synth-pdf";

const lines = (...strs: string[]) => ({ strs, eol: strs.map(() => true) });
const find = (typed: string, ...pages: string[]) => inside(pages, pages.map(foldText), termsOf(typed));
const marked = (typed: string, page: string) => find(typed, page).passages.flatMap((p) => p.marks.map(([a, b]) => p.text.slice(a, b)));

describe("a page's words", () => {
  it("makes a word cut at a line's end whole, opens ligatures, and keeps a hyphen that belongs", () => {
    expect(pageText(lines("The har-", "bour of Saint-", "Malo is \ufb01ne."))).toBe("The harbour of Saint-Malo is fine.");
    expect(pageText({ strs: ["Ti", "des ", "", "rise"], eol: [false, false, false, true] })).toBe("Tides rise");
  });
  it("goes on without a space where the script has none", () => {
    expect(pageText(lines("今日の潮", "位は高い。", "Mini で見る"))).toBe("今日の潮位は高い。 Mini で見る");
    expect(find("潮位", pageText(lines("今日の潮", "位は高い"))).pages).toBe(1);
    // As it was kept before, or set wide.
    expect(marked("潮位", "今日の潮 位は高い")).toEqual(["潮 位"]);
    expect(find("合同", "合 同 第一条").pages).toBe(1);
  });
  it("keeps a title of larger letters apart from the text under it", () => {
    const text = pageText(lines("Tides", "A harbour keeps time."), [18, 12]);
    expect(find("harbour", text).passages[0]).toMatchObject({ text: "A harbour keeps time.", before: false, after: false });
    expect(find("tides", text).passages[0]?.text).toBe("Tides");
    const both = pageText(lines("Tides", "The tides rise."), [18, 12]);
    expect(find("tides", both).passages[0]?.text).toBe("The tides rise.");
  });
});

describe("what is found", () => {
  it("passes over case and accents, on either side", () => {
    expect(marked("cafe ECOLE", "Le Café de l’École")).toEqual(["Café", "École"]);
    expect(marked("émigré", "An emigre wrote")).toEqual(["emigre"]);
  });
  it("needs every word on one page, each as the start of a word", () => {
    expect(find("tide wall", "The tides rose.", "A wall stood.").pages).toBe(0);
    expect(find("tide wall", "The tides rose over the walls.").pages).toBe(1);
    expect(find("ide", "The tides rose.").pages).toBe(0);
    expect(find("潮位", "今日の潮位は高い").pages).toBe(1);
  });
  it("takes words in quotes in their order only, over a line break too", () => {
    const page = pageText(lines("They raised the quay", "wall by one metre."));
    expect(find('"quay wall"', page).pages).toBe(1);
    expect(find('"wall quay"', page).pages).toBe(0);
    expect(find("wall quay", page).pages).toBe(1);
  });
  it("finds a hyphened word however the line cut it, and never takes 64 for 6.4", () => {
    expect(marked("well-known", pageText(lines("a well-", "known port")))).toEqual(["wellknown"]);
    expect(find("6.4", "at 6.4 metres").pages).toBe(1);
    expect(find("6.4", "at 64 metres").pages).toBe(0);
  });
  it("makes no pattern of what is typed", () => {
    for (const typed of [".*", "((", "[a-z]+", '"', "\\", "   "]) expect(() => find(typed, "Plain words (here) [a]")).not.toThrow();
    expect(find(".*", "anything").pages).toBe(0);
  });
  it("shows three passages, the ones where the words stand closest, in page order, and counts the rest", () => {
    const far = `tide ${"and so on ".repeat(30)} wall`, near = "The tide met the wall.";
    const r = find("tide wall", far, near, far, near, near);
    expect(r.passages.map((p) => p.page)).toEqual([2, 4, 5]);
    expect(r.pages).toBe(5);
  });
  it("cuts a long page between words around the find, with marks where the words are", () => {
    const [p] = find("lighthouse", `${"before the storm ".repeat(40)}lighthouse${" after the storm".repeat(40)}`).passages;
    expect(p).toMatchObject({ before: true, after: true });
    expect(p?.text.length).toBeLessThan(260);
    expect(p?.text).toMatch(/^(before|the|storm)\b.*\b(after|the|storm)$/);
    expect(p?.marks.map(([a, b]) => p.text.slice(a, b))).toEqual(["lighthouse"]);
  });
  it("gives words that the Reader finds on the page again", () => {
    const items = lines("The spring tide in March was the high-", "est of the year, at 6.4 metres.");
    const [p] = find("highest", pageText(items)).passages;
    expect(placeOn(p?.text ?? "", 1, (n) => (n === 1 ? items : undefined))).toMatchObject({ page: 1 });
  });
  it("finds a PDF by its name in the same way", () => {
    expect(saysAll("papers/Résumé 2026", termsOf("resume 2026"))).toBe(true);
    expect(saysAll("papers/Résumé 2026", termsOf("resume 2025"))).toBe(false);
  });
});

function store(): WordsKv & { data: Map<string, unknown>; gets: string[] } {
  const data = new Map<string, unknown>(), gets: string[] = [];
  return {
    data, gets,
    get: async <T,>(k: string) => { gets.push(k); return structuredClone(data.get(k)) as T; },
    getPrefix: async <T,>(p = "") => [...data].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value: value as T })),
    set: async (k, v) => { data.set(k, structuredClone(v)); },
    delete: async (k) => { data.delete(k); },
  };
}
const file = (path: string, mtime = 1) => ({ path, size: 10, mtime });
const words = (...pages: string[]): Words => ({ outcome: "text", title: "", pages });

describe("the kept text", () => {
  it("comes back whole in parts the storage can hold, by workspace", async () => {
    const kv = store(), pages = Array.from({ length: 40 }, (_, i) => `${i} ${"字".repeat(20_000)}`);
    const head = await savePages(kv, "ws-a", file("a.pdf"), words(...pages), undefined);
    expect(head.parts).toBeGreaterThan(3);
    for (const v of kv.data.values()) expect(new TextEncoder().encode(JSON.stringify(v)).length).toBeLessThan(1024 * 1024);
    expect(await loadPages(kv, "ws-a", head)).toEqual(pages);
    expect((await loadHeads(kv, "ws-b")).size).toBe(0);
    await savePages(kv, "ws-a", file("a.pdf", 2), words("short"), head);
    expect(kv.data.size).toBe(2);
  });
  it("is not used with a part missing or of another version, nor for a path the Reader does not open", async () => {
    const kv = store(), head = await savePages(kv, "ws", file("a.pdf"), words("one"), undefined);
    expect(await loadPages(kv, "ws", { ...head, mtime: 2 })).toBeNull();
    kv.data.set(`${WORDS_PREFIX}ws:h:x`, { ...head, path: ".ssh/key.pdf" });
    kv.data.set(`${WORDS_PREFIX}ws:h:y`, "damaged");
    expect([...(await loadHeads(kv, "ws")).keys()]).toEqual(["a.pdf"]);
  });
});

function folder(texts: Record<string, Words | Error>, kv = store()) {
  const reads: string[] = [], files = new Map(Object.keys(texts).map((p) => [p, file(p)]));
  let at = 0, most = 0, clock = 0;
  const gate: { wait: Promise<void> | null } = { wait: null };
  const make = () => new AllPdfs({
    kv, workspace: "ws", now: () => (clock += 100_000), list: async () => ({ pdfs: [...files.values()], cut: false }),
    read: async (path) => {
      reads.push(path); most = Math.max(most, ++at);
      try { await gate.wait; await Promise.resolve(); const t = texts[path]; if (!t || t instanceof Error) throw t; return t; } finally { at--; }
    },
  });
  const ask = async (all: AllPdfs, typed: string) => { const heard: Progress[] = []; const whole = await all.search(typed, [], (p) => heard.push(p)); return { whole, heard, end: heard[heard.length - 1] }; };
  return { kv, reads, files, gate, make, ask, most: () => most };
}

describe("one search through the folder", () => {
  const texts = { "a.pdf": words("The tide rose."), "b.pdf": words("Nothing here."), "c.pdf": words("A tide table."), "tide.pdf": words("Other words."), "scan.pdf": { outcome: "none", title: "", pages: [] } as Words, "locked.pdf": { outcome: "locked", title: "", pages: [] } as Words, "bad.pdf": new Error("damaged") };
  it("says names first, passages as they come, and which PDFs could not be looked in", async () => {
    const f = folder(texts), { heard, end } = await f.ask(f.make(), "tide");
    expect(heard[0]?.found.map((d) => d.path)).toEqual(["tide.pdf"]);
    expect(heard.some((p) => !p.done && p.found.some((d) => d.passages.length))).toBe(true);
    expect(end).toMatchObject({ done: true, total: 7, looked: 7 });
    expect(end?.found.map((d) => d.path).sort()).toEqual(["a.pdf", "c.pdf", "tide.pdf"]);
    expect(Object.fromEntries(end?.unread.map((u) => [u.path, u.why]) ?? [])).toEqual({ "scan.pdf": "none", "locked.pdf": "locked", "bad.pdf": "bad" });
    expect(f.most()).toBeLessThanOrEqual(3);
  });
  it("opens no PDF again for the next search, even in another Reader, but one that changed", async () => {
    const f = folder(texts);
    await f.ask(f.make(), "tide");
    f.reads.length = 0;
    f.files.set("b.pdf", file("b.pdf", 2));
    const { end } = await f.ask(f.make(), "table");
    expect(end?.found.map((d) => d.path)).toEqual(["c.pdf"]);
    expect(f.reads.sort()).toEqual(["b.pdf", "bad.pdf"]); // what failed may have been the moment, so a new Reader tries it again
  });
  it("ends at the next question, which uses what was being read", async () => {
    const f = folder(texts), all = f.make();
    let go = () => {};
    f.gate.wait = new Promise((r) => { go = r; });
    const first = f.ask(all, "tide");
    await new Promise((r) => setTimeout(r, 5));
    const second = f.ask(all, "table");
    await new Promise((r) => setTimeout(r, 5));
    go();
    expect((await first).whole).toBe(false);
    expect((await second).end?.found.map((d) => d.path)).toEqual(["c.pdf"]);
    expect((await first).end?.done).toBe(false);
    expect(new Set(f.reads).size).toBe(f.reads.length);
  });
  it("lets the text of a PDF go with the PDF", async () => {
    const f = folder(texts);
    await f.ask(f.make(), "tide");
    f.files.delete("a.pdf");
    await f.ask(f.make(), "tide");
    expect(JSON.stringify([...f.kv.data.values()])).not.toContain("The tide rose.");
  });
  it("stops when the Reader opens a PDF, and marks nothing as damaged for it", async () => {
    const f = folder({ "a.pdf": Object.assign(new Error("put away"), { name: "AbortError" }) }), { whole, end } = await f.ask(f.make(), "tide");
    expect(whole).toBe(false);
    expect(end?.unread ?? []).toEqual([]);
  });
});

describe("reading a PDF", () => {
  it("takes the words of each page, and knows a scan", async () => {
    const { doc } = await bytesModel(synthPdf([{ lines: ["Durable queues keep every au-", "dit write."] }, { lines: ["Second page."] }]));
    expect((await wordsOf(doc)).pages).toEqual(["Durable queues keep every audit write.", "Second page."]);
    await doc.destroy();
    const { doc: scan } = await bytesModel(synthPdf([{ lines: [""] }]));
    expect((await wordsOf(scan)).outcome).toBe("none");
    await scan.destroy();
  });
});

describe("in Mini's launcher", () => {
  const start = async () => {
    const { ctx } = createTestHost({ manifest }), cap = ctx.cap.bind(ctx), disk = new Map([["a.pdf", file("a.pdf")], ["b.pdf", file("b.pdf")]]);
    const person = { ...ctx, actor: { kind: "user" }, cap: (async (c: string, op: string, args: { path?: string }) => {
      if (c !== "host.fs") return cap(c, op, args);
      const f = disk.get(args.path?.replace(/^\$\{workspace\}\//, "") ?? "");
      if (!f) throw Object.assign(new Error("gone"), { code: "not_found" });
      return f;
    }) as WorkerCtx["cap"] } as WorkerCtx;
    const kv: WordsKv = { get: async () => undefined, set: (key, value) => cap("storage.kv", "set", { key, value }) };
    for (const p of disk.values()) await savePages(kv, ctx.context.workspace, p, words("Front matter.", `The spring tide of ${p.path}.`), undefined);
    const ask = async (query: string, c = person) => {
      const s = await worker["reader.launcher.find.v1"]({ query }, c) as unknown as { items: LauncherItem[]; empty: { title: string } };
      expect(checkLauncherScreen(s)).toBeNull();
      for (const a of s.items.flatMap((i) => i.actions ?? [])) expect(launcherActionAllowed(manifest, a)).toBe(true);
      return s;
    };
    return { ask, disk, person };
  };
  it("finds passages in what was read before, and opens at them", async () => {
    const { ask } = await start(), { items } = await ask("spring");
    expect(items.map((i) => i.subtitle)).toEqual(["a · Page 2", "b · Page 2"]);
    expect(items[0]?.actions?.[0]).toMatchObject({ do: "open", params: { path: "a.pdf", page: 2, quote: "The spring tide of a.pdf." } });
    expect((await ask("zebra")).items).toEqual([]);
  });
  it("shows no word of a PDF that is gone or changed, and none to an agent or another app", async () => {
    const { ask, disk, person } = await start();
    disk.delete("a.pdf");
    disk.set("b.pdf", file("b.pdf", 9));
    expect((await ask("spring")).items).toEqual([]);
    disk.set("a.pdf", file("a.pdf"));
    expect((await ask("spring")).items).toHaveLength(1);
    expect((await ask("spring", { ...person, actor: { kind: "agent" } as WorkerCtx["actor"] })).items).toEqual([]);
    expect((await ask("spring", { ...person, actor: { kind: "app", appId: "dev.mini.notes" } as WorkerCtx["actor"] })).items).toEqual([]);
    expect((await ask("spring", { ...person, task: "run_1" })).items).toEqual([]);
  });
});

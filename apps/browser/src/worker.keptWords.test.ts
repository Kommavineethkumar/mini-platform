// `kept.items`: finding what a person kept by the words in it, and one highlight whole (core/kept.ts, keptCopies.ts), as Notes' "Your
// sources" asks for them. Every answer goes through Notes' own boundary.
import { describe, expect, it } from "vitest";
import { parseKeptDetail, parseKeptList } from "@mini/sdk/kept";
import worker from "./worker";
import { laterCopyKey } from "./core/laterCopy";
import { lineIn, searchCopies } from "./keptCopies";
import { KV } from "./core/types";

const NOTES = { kind: "app", appId: "dev.mini.notes" };
const LONG = `${"The harbour sleeps in winter and nobody walks there. ".repeat(12)}Only the limestone wall is awake.`;
const part = (block: number, text: string) => ({ block, start: 0, end: text.length, text });
const STORE: Record<string, unknown> = {
  [KV.bookmarks]: { folders: [], items: [{ id: "b", url: "https://b.example/", title: "Bees", folder: null, addedAt: 1 }] },
  [KV.highlights]: { "https://quay.example/a": { url: "https://quay.example/a", title: "Quays", updatedAt: 9, items: [
    { id: "h1", color: "yellow", parts: [part(0, LONG), part(1, "A second paragraph.")], at: 5 },
    { id: "h2", color: "blue", parts: [part(4, "Boats lie still.")], at: 6, note: "Ask Mira about the granite" },
  ] } },
  [KV.readLater]: { v: 1, items: [
    { id: "l1", url: "https://tides.example/story", title: "Tides", addedAt: 7, copyAt: 8 },
    { id: "l2", url: "https://plain.example/", title: "No copy", addedAt: 6 },
    { id: "l3", url: "https://read.example/", title: "Read already", addedAt: 5, copyAt: 5, readAt: 6 },
  ] },
  [laterCopyKey("l1")]: { v: 1, url: "https://tides.example/story", blocks: [{ t: "p", text: "The moon pulls." }, { t: "p", text: "A basalt column stood in the bay." }, { t: "img" }, null] },
  [laterCopyKey("l3")]: { v: 1, blocks: [{ t: "p", text: "basalt again" }] },
};
function ctx(o: { actor?: unknown; task?: string; labs?: boolean } = {}) {
  const asked: string[] = [];
  return { asked, actor: o.actor ?? NOTES, ...(o.task ? { task: o.task } : {}), settings: { labsGathered: o.labs !== false }, cap: async (cap: string, op: string, a: { key?: string; keys?: string[] }) => {
    asked.push(...(a.keys ?? [a.key ?? ""]));
    if (cap === "storage.kv" && op === "get") return { value: STORE[a.key ?? ""] ?? null };
    if (cap === "storage.kv" && op === "getMany") return { values: Object.fromEntries((a.keys ?? []).filter((k) => k in STORE).map((k) => [k, STORE[k]])) };
    throw new Error(`no writes: ${op}`);
  } };
}
const list = async (query: string, c = ctx(), source?: string) => { const raw = await worker["browser.kept.list.v1"]({ query, ...(source ? { source } : {}) } as never, c as never); expect(parseKeptList(JSON.parse(JSON.stringify(raw)))).toEqual(raw); return raw; };
const item = async (input: unknown, c = ctx()) => { const raw = await worker["browser.kept.item.v1"](input as never, c as never); expect(parseKeptDetail(JSON.parse(JSON.stringify(raw)))).toEqual(raw); return raw; };

describe("a search finds what is in it", () => {
  it("a highlight by words its row has no room for, as a row of its own that says where they stand", async () => {
    const { items, total } = await list("limestone");
    expect(items).toHaveLength(1); expect(total).toBe(1);
    expect(items[0]).toMatchObject({ source: "highlights", snippet: "Quays", match: expect.stringMatching(/^….*limestone wall is awake/) });
    expect(items[0]?.title).not.toContain("limestone");
  });
  it("a highlight by the person's note on it, which says whose words they are", async () => {
    const { items } = await list("mira granite");
    expect(items.map((i) => [i.title, i.match])).toEqual([["Boats lie still.", "Your note: Ask Mira about the granite"]]);
    // Without a search for it, the note stays where it was written.
    expect(JSON.stringify(await worker["browser.kept.list.v1"]({}, ctx() as never))).not.toContain("Mira");
  });
  it("a word it shows needs no line, and a word of the page's title may be the other one", async () => {
    expect((await list("quays boats")).items.map((i) => [i.title, i.match])).toEqual([["Boats lie still.", undefined]]);
    // By the page's name alone it is the page, once.
    expect((await list("quays")).items.map((i) => i.badge)).toEqual(["2 highlights"]);
  });
  it("a page on Read later by the words of its saved copy, never the copy itself; a page read already is not listed", async () => {
    const { items } = await list("basalt");
    expect(items.map((i) => [i.id, i.match])).toEqual([["l1", "A basalt column stood in the bay."]]);
    expect(JSON.stringify(items)).not.toContain("moon");
    expect((await list("basalt", ctx(), "bookmarks")).items).toEqual([]);
  });
  it("reads no copy without a search, for a page found by its name, or for another source", async () => {
    for (const run of [(c: ReturnType<typeof ctx>) => list("", c), (c: ReturnType<typeof ctx>) => list("tides", c), (c: ReturnType<typeof ctx>) => list("basalt", c, "highlights")]) { const c = ctx(); await run(c); expect(c.asked.join()).not.toContain("readLater.copy"); }
  });
  it("tells an agent run, another app or a guest nothing, and with Labs off no highlight", async () => {
    for (const who of [{ task: "run_1" }, { actor: { kind: "agent", appId: "dev.mini.agent" } }, { actor: { kind: "app", appId: "dev.other" } }, { actor: { kind: "external" } }]) for (const q of ["limestone", "mira", "basalt"]) {
      const c = ctx(who);
      expect((await list(q, c)).items, `${JSON.stringify(who)} ${q}`).toEqual([]);
      expect(c.asked).toEqual([KV.bookmarks]);
    }
    expect((await list("limestone", ctx({ labs: false }))).items).toEqual([]);
  });
});

describe("the saved copies", () => {
  it("the words may be in different paragraphs; the line is from the one with the most of them", () => {
    const raw = STORE[laterCopyKey("l1")];
    expect(lineIn(raw, ["moon", "basalt", "bay"])).toBe("A basalt column stood in the bay.");
    expect(lineIn(raw, ["moon", "granite"])).toBe("");
    for (const bad of [null, 4, {}, { blocks: "x" }, { blocks: [{ text: 5 }] }]) expect(lineIn(bad, ["a"])).toBe("");
  });
  it("stops when its time is up, and passes over copies that cannot be read", async () => {
    let t = 0; const read: string[][] = [];
    const ids = Array.from({ length: 20 }, (_, i) => `x${i}`);
    await searchCopies(ids, "a", async (keys) => { read.push(keys); t += 600; if (read.length === 1) throw new Error("no"); return {}; }, 1200, () => t);
    expect(read.map((k) => k.length)).toEqual([6, 6]);
  });
});

describe("browser.kept.item.v1", () => {
  it("gives a highlight's whole words, paragraphs kept, with its page and the person's note", async () => {
    const [one] = (await list("limestone")).items, [two] = (await list("mira")).items;
    expect(await item({ source: "highlights", id: one?.id })).toMatchObject({ item: { id: one?.id }, text: `${LONG}\n\nA second paragraph.`, facts: [{ label: "Page", value: "Quays" }] });
    expect(await item({ source: "highlights", id: two?.id })).toMatchObject({ text: "Boats lie still.", facts: [{ label: "Page", value: "Quays" }, { label: "Your note", value: "Ask Mira about the granite" }] });
    // The page's own row is listed by its first highlight.
    const page = (await list("quays")).items[0];
    expect(await item({ source: "highlights", id: page?.id })).toMatchObject({ item: { id: page?.id }, text: `${LONG}\n\nA second paragraph.` });
  });
  it("gives a bookmark and a page on Read later as their rows, and never a saved copy", async () => {
    expect(await item({ source: "bookmarks", id: "b" })).toMatchObject({ item: { title: "Bees" } });
    const later = await item({ source: "later", id: "l1" });
    expect(later).toEqual({ item: expect.objectContaining({ title: "Tides" }) });
  });
  it("answers the same nothing for what is not there, for nonsense, and for a caller the list would not tell", async () => {
    const [one] = (await list("limestone")).items;
    for (const input of [undefined, {}, { source: "highlights" }, { source: "highlights", id: "hl-nope" }, { source: "later", id: "l3" }, { source: "history", id: "b" }]) expect(await item(input), JSON.stringify(input)).toEqual({ item: null });
    for (const who of [{ task: "run_1" }, { actor: { kind: "agent" } }, { actor: { kind: "app", appId: "dev.other" } }, { labs: false }]) expect(await item({ source: "highlights", id: one?.id }, ctx(who))).toEqual({ item: null });
    expect(await item({ source: "later", id: "l1" }, ctx({ actor: { kind: "external" } }))).toEqual({ item: null });
  });
});

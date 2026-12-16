// Kept in Notes (`kept.items` v1, provider side): `reader.kept.list.v1` and `reader.kept.about.v1` list the PDFs a person
// has been reading (the library), for Notes alone. Shapes and limits as the spec has them (every reply through
// `meetsContract`), who may call, what is never listed (pins and spots, blocked paths, document text), the way back to the
// page, and that neither action writes anything.
import { describe, expect, it } from "vitest";
import { parseKeptAbout, parseKeptList } from "@mini/sdk/kept";
import manifest from "../manifest.json";
import worker, { docKey } from "../src/worker";
import { RECENT_KEY } from "../src/core";
import { PLACES_PREFIX } from "../src/place";
import { documentCapture, keptAboutView, NOTES_APP } from "../src/notesHandoff";
import { KEPT_LIMITS, listsLibrary, readsLibrary } from "../src/kept";

const NOTES = { kind: "app", appId: "dev.mini.notes" };
const T = 1_700_000_000_000;
const rec = (path: string, o: Record<string, unknown> = {}) => ({ path, title: path.split("/").pop()?.replace(/\.pdf$/, ""), page: 3, pages: 40, progress: 0.05, updatedAt: T, ...o });

/** A ctx on a plain map that records every capability call and refuses any write. */
function ctxOf(o: { actor?: unknown; task?: string; records?: unknown[]; extra?: Record<string, unknown> } = {}) {
  const store = new Map<string, unknown>();
  const records = o.records ?? [
    rec("papers/attention.pdf", { title: "Attention is all you need", page: 12, pages: 15, updatedAt: T - 1_000 }),
    rec("books/sicp.pdf", { title: "SICP", updatedAt: T }),
    rec("reports/q3.pdf", { title: "Q3 report", updatedAt: T - 5_000 }),
  ];
  // A broken record is kept under a path of its own, as a damaged store would hold it.
  const pathOf = (r: unknown, i: number) => (typeof (r as { path?: unknown })?.path === "string" ? (r as { path: string }).path : `broken${i}.pdf`);
  store.set(RECENT_KEY, records.map(pathOf));
  for (const [i, r] of records.entries()) store.set(docKey(pathOf(r, i)), r);
  for (const [k, v] of Object.entries(o.extra ?? {})) store.set(k, v);
  const calls: { cap: string; op: string; args: { key?: string; keys?: string[] } }[] = [];
  const ctx = {
    actor: "actor" in o ? o.actor : NOTES,
    ...(o.task ? { task: o.task } : {}),
    context: { workspace: "local:ws_1" }, settings: {}, log() {},
    async invoke() { throw new Error("no"); },
    async cap(cap: string, op: string, args: { key?: string; keys?: string[] }) {
      calls.push({ cap, op, args });
      if (cap !== "storage.kv") throw new Error(`undeclared ${cap}`);
      if (op === "get") return { value: args.key !== undefined && store.has(args.key) ? structuredClone(store.get(args.key)) : null };
      if (op === "getMany") return { values: Object.fromEntries((args.keys ?? []).filter((k) => store.has(k)).map((k) => [k, structuredClone(store.get(k))])) };
      throw Object.assign(new Error(`no writes: ${op}`), { code: "forbidden" });
    },
  };
  return { ctx: ctx as never, calls };
}

function meetsContract<T>(kind: "list" | "about", raw: T): T {
  const json = JSON.parse(JSON.stringify(raw));
  expect(kind === "list" ? parseKeptList(json) : parseKeptAbout(json), `${kind} reply against @mini/sdk/kept`).toEqual(json);
  return raw;
}
const list = async (input: unknown, ctx: never) => meetsContract("list", await worker["reader.kept.list.v1"](input as never, ctx));
const about = async (input: unknown, ctx: never) => meetsContract("about", await worker["reader.kept.about.v1"](input as never, ctx));

describe("who may read the library through kept.items", () => {
  it("only the Notes app itself, with no run attached", () => {
    expect(readsLibrary(NOTES, undefined)).toBe(true);
    expect(readsLibrary(NOTES, "run_1")).toBe(false);
    for (const a of [{ kind: "agent" }, { kind: "external" }, { kind: "user" }, { kind: "app", appId: "dev.mini.agent" }, { kind: "app", appId: "dev.mini.reader" }, undefined]) expect(readsLibrary(a as never, undefined)).toBe(false);
  });
  it("any other caller hears nothing, and storage is not read", async () => {
    for (const c of [{ actor: { kind: "agent" } }, { actor: { kind: "external" } }, { actor: { kind: "user" } }, { actor: { kind: "app", appId: "dev.mini.browser" } }, { actor: NOTES, task: "run_2" }]) {
      const f = ctxOf(c);
      expect(await list({}, f.ctx)).toEqual({ sources: [], items: [], total: 0 });
      expect(await about({ subject: { kind: "document", path: "books/sicp.pdf" } }, f.ctx)).toEqual({ sections: [] });
      expect(f.calls).toEqual([]);
    }
  });
});

describe("who may list the library through reader.library.list.v1", () => {
  it("the Reader itself, the person and Mini, with no run attached; nobody else", () => {
    for (const a of [{ kind: "app", appId: "dev.mini.reader" }, { kind: "user" }, { kind: "system" }]) expect(listsLibrary(a as never, undefined)).toBe(true);
    for (const a of [{ kind: "app", appId: "dev.mini.reader" }, { kind: "user" }]) expect(listsLibrary(a as never, "run_1")).toBe(false);
    for (const a of [{ kind: "agent", appId: "dev.mini.agent", runId: "r" }, { kind: "external" }, NOTES, { kind: "app", appId: "dev.mini.agent" }, undefined]) expect(listsLibrary(a as never, undefined)).toBe(false);
  });
  it("the Reader's own view keeps its recents; another app, Notes outside the kept actions, or an agent hears an empty library and storage is not read", async () => {
    const own = ctxOf({ actor: { kind: "app", appId: "dev.mini.reader" } });
    expect((await worker["reader.library.list.v1"]({ limit: 20 }, own.ctx)).documents.map((d) => d.title)).toEqual(["Attention is all you need", "SICP", "Q3 report"]);
    expect((await worker["reader.library.list.v1"](undefined, ctxOf({ actor: { kind: "user" } }).ctx)).documents).toHaveLength(3);
    for (const c of [{ actor: { kind: "agent", appId: "dev.mini.agent", runId: "r" }, task: "r" }, { actor: { kind: "external" } }, { actor: NOTES }, { actor: { kind: "app", appId: "dev.mini.browser" } }, { actor: { kind: "user" }, task: "run_3" }]) {
      const f = ctxOf(c);
      expect(await worker["reader.library.list.v1"]({ limit: 20 }, f.ctx)).toEqual({ documents: [] });
      expect(f.calls).toEqual([]);
    }
  });
});

describe("reader.library.search.v1 (Mini's search)", () => {
  const search = (input: unknown, c = ctxOf({ actor: { kind: "user" } })) => worker["reader.library.search.v1"](input as never, c.ctx);
  it("finds recent PDFs by words in the title or the path, newest first, with where the person stopped", async () => {
    expect((await search({ query: "attention" })).results).toEqual([{ path: "papers/attention.pdf", title: "Attention is all you need", where: "Page 12 of 15 · papers" }]);
    expect((await search({ query: "PDF" })).results.map((r) => r.title)).toEqual(["SICP", "Attention is all you need", "Q3 report"]);
    expect((await search({ query: "reports q3" })).results.map((r) => r.path)).toEqual(["reports/q3.pdf"]);
    expect((await search({ query: "nothing like it" })).results).toEqual([]);
  });
  it("is bounded: an empty query finds nothing, a long one is cut, and the limit is kept small", async () => {
    expect((await search({ query: "  " })).results).toEqual([]);
    expect((await search(undefined)).results).toEqual([]);
    expect((await search({ query: 7 })).results).toEqual([]);
    expect((await search({ query: "pdf", limit: 1 })).results).toHaveLength(1);
    const many = Array.from({ length: 60 }, (_, i) => rec(`lib/paper-${i}.pdf`, { updatedAt: T - i }));
    expect((await search({ query: "paper", limit: 5000 }, ctxOf({ actor: { kind: "user" }, records: many }))).results).toHaveLength(20);
    expect((await search({ query: `${"x".repeat(5000)} paper` }, ctxOf({ actor: { kind: "user" }, records: many }))).results).toEqual([]);
  });
  it("answers the person and the Reader only: an agent, a run or another app hears nothing and storage is not read", async () => {
    for (const c of [{ actor: { kind: "agent", appId: "dev.mini.agent", runId: "r" }, task: "r" }, { actor: { kind: "external" } }, { actor: NOTES }, { actor: { kind: "app", appId: "dev.mini.browser" } }, { actor: { kind: "user" }, task: "run_3" }]) {
      const f = ctxOf(c);
      expect(await search({ query: "pdf" }, f)).toEqual({ results: [] });
      expect(f.calls).toEqual([]);
    }
  });
  it("never lists a blocked path or a damaged record, and writes nothing", async () => {
    const f = ctxOf({ actor: { kind: "user" }, records: [rec("a/ok.pdf"), rec(".ssh/keys.pdf"), { title: "no path" }, rec("b/ok2.pdf", { title: 7 })] });
    expect((await search({ query: "pdf" }, f)).results.map((r) => r.path)).toEqual(["a/ok.pdf", "b/ok2.pdf"]);
    expect(f.calls.every((c) => c.op === "get" || c.op === "getMany")).toBe(true);
  });
  it("is declared as the Reader's search provider", () => {
    expect((manifest as { search?: unknown }).search).toEqual({ action: "reader.library.search.v1", label: "Recent PDFs", limit: "limit", fields: { id: "path", title: "title", snippet: "where" }, open: { view: "main", param: "path" } });
    expect(manifest.actions.find((a) => a.id === "reader.library.search.v1")).toMatchObject({ sideEffect: "none", handler: "worker" });
  });
});

describe("reader.kept.list.v1", () => {
  it("lists the recent PDFs, newest first, as a private source, opening the Reader at the page reached", async () => {
    const out = await list({}, ctxOf().ctx);
    expect(out.sources).toEqual([{ id: "recent", label: "Recent PDFs", icon: "reader", private: true, count: 3 }]);
    expect(out.items.map((i) => i.title)).toEqual(["SICP", "Attention is all you need", "Q3 report"]);
    expect(out.items[1]).toEqual({ id: docKey("papers/attention.pdf"), source: "recent", title: "Attention is all you need", snippet: "papers/attention.pdf", badge: "Page 12 of 15", updatedAt: T - 1_000, open: { view: "main", params: { path: "papers/attention.pdf", page: 12 } } });
    expect(out.total).toBe(3);
  });

  it("reads only the library: never pins, spots or preferences, and writes nothing", async () => {
    const f = ctxOf({ extra: { [`${PLACES_PREFIX}local%3Aws_1`]: { pins: [{ path: "secret/pinned.pdf" }] } } });
    const out = await list({}, f.ctx);
    expect(JSON.stringify(out)).not.toContain("pinned.pdf");
    const keys = f.calls.flatMap((c) => c.args.keys ?? [c.args.key]);
    expect(keys.some((k) => String(k).startsWith(PLACES_PREFIX))).toBe(false);
    expect(f.calls.every((c) => c.op === "get" || c.op === "getMany")).toBe(true);
  });

  it("leaves out records it cannot trust: blocked, absolute or escaping paths, non-PDFs, broken records", async () => {
    const out = await list({}, ctxOf({ records: [
      rec(".ssh/id.pdf"), rec("/etc/x.pdf"), rec("a/../b.pdf"), rec("notes.txt"), { path: 5 }, "junk",
      rec("ok/fine.pdf", { title: "Fine\n\u202etitle", page: 99, pages: 10, updatedAt: "soon" }),
      rec(`long/${"x".repeat(950)}.pdf`),
    ] }).ctx);
    expect(out.items.map((i) => i.title)).toEqual(["Fine title"]);
    // A page beyond the document is not offered, and an unknown date is left out.
    expect(out.items[0]).not.toHaveProperty("badge");
    expect(out.items[0]).not.toHaveProperty("updatedAt");
    expect(out.items[0]?.open).toEqual({ view: "main", params: { path: "ok/fine.pdf" } });
  });

  it("filters by words over title and path, pages with a cursor, and checks its input", async () => {
    const f = ctxOf();
    expect((await list({ query: "ATTENTION" }, f.ctx)).items.map((i) => i.title)).toEqual(["Attention is all you need"]);
    expect((await list({ query: "reports" }, f.ctx)).items.map((i) => i.title)).toEqual(["Q3 report"]);
    expect((await list({ source: "other" }, f.ctx)).items).toEqual([]);
    const p1 = await list({ limit: 2 }, f.ctx);
    expect(p1.nextCursor).toBe("2");
    expect((await list({ limit: 2, cursor: "2" }, f.ctx)).items.map((i) => i.title)).toEqual(["Q3 report"]);
    for (const bad of [{ limit: 0 }, { limit: 101 }, { cursor: "x" }, { source: 1 }, { query: [] }])
      await expect(worker["reader.kept.list.v1"](bad as never, f.ctx)).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("an empty library is an empty shelf", async () => {
    expect(await list({}, ctxOf({ records: [] }).ctx)).toEqual({ sources: [{ id: "recent", label: "Recent PDFs", icon: "reader", private: true, count: 0 }], items: [], total: 0 });
  });
});

describe("reader.kept.about.v1", () => {
  it("a document in the library: where the person stopped reading it", async () => {
    const out = await about({ subject: { kind: "document", path: "papers/attention.pdf", title: "Attention" } }, ctxOf().ctx);
    expect(out.sections).toEqual([{ id: "reading", label: "Where you stopped reading", total: 1, items: [expect.objectContaining({ title: "Attention is all you need", badge: "Page 12 of 15", open: { view: "main", params: { path: "papers/attention.pdf", page: 12 } } })] }]);
  });
  it("another document, a page, a chat, a blocked path or nonsense: no sections", async () => {
    const f = ctxOf();
    for (const subject of [{ kind: "document", path: "papers/other.pdf" }, { kind: "document", path: "./papers/attention.pdf" }, { kind: "document", path: ".ssh/x.pdf" }, { kind: "page", url: "https://x.example" }, { kind: "chat", chatId: "c" }, null])
      expect(await about({ subject }, f.ctx), JSON.stringify(subject)).toEqual({ sections: [] });
    await expect(worker["reader.kept.about.v1"]({ subject: { kind: "document", path: "a.pdf" }, limit: 0 } as never, f.ctx)).rejects.toMatchObject({ code: "invalid_input" });
  });
  it("every text field stays within the spec's limits", async () => {
    const out = await list({}, ctxOf({ records: [rec("a/b.pdf", { title: "t".repeat(400) })] }).ctx);
    expect(out.items[0]?.title.length).toBe(KEPT_LIMITS.title);
  });
});

describe("manifest", () => {
  it("declares both actions as read-only worker actions and provides kept.items with list and about", () => {
    for (const id of ["reader.kept.list.v1", "reader.kept.about.v1"]) expect(manifest.actions.find((a) => a.id === id), id).toMatchObject({ sideEffect: "none", handler: "worker" });
    expect((manifest as { provides?: unknown }).provides).toEqual([{ id: "kept.items", version: "1.0.0", features: ["list", "about"] }]);
  });
  it("declares shell.views because Save PDF to Notes and Notes about this PDF open Notes views", () => {
    const doc = { title: "a", path: "a.pdf", page: 1 };
    const targets = [documentCapture(doc), keptAboutView(doc)];
    expect(targets.every((t) => t?.app === NOTES_APP)).toBe(true);
    expect(manifest.capabilities.map((c) => c.id)).toContain("shell.views");
  });
});

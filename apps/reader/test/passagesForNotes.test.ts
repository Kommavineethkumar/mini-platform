// "Find support for this" in Notes, the Reader's side (findall/forNotes.ts): who is answered, only from kept text, a part at a time.
import { describe, expect, it } from "vitest";
import { createTestHost } from "@mini/sdk/testing";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import { passagesForNotes, type PassagesInput, type PdfPassages } from "../src/findall/forNotes";
import { savePages, type WordsKv } from "../src/findall/saved";
import worker from "../src/worker";

const file = (path: string, mtime = 1) => ({ path, name: path, size: 10, mtime });
const TIDE = "The spring tide in March was the highest of the year, at 6.4 metres above the harbour datum.";
const store = (): WordsKv & { map: Map<string, unknown> } => {
  const map = new Map<string, unknown>();
  return { map, get: async <T>(k: string) => map.get(k) as T, set: async (k, v) => { map.set(k, v); }, getPrefix: async <T>(p = "") => [...map].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value: value as T })) };
};
const words = (...pages: string[]) => ({ outcome: "text" as const, title: "Tides", pages });

describe("passages for a sentence", () => {
  it("are whole sentences with their page, the closest of each PDF, and say how many PDFs were looked in", async () => {
    const kv = store();
    await savePages(kv, "ws", file("a.pdf", 5), words("Front matter.", `A short winter. ${TIDE} Nobody was hurt.`), undefined);
    await savePages(kv, "ws", file("b.pdf"), words("The committee met."), undefined);
    await savePages(kv, "ws", file("scan.pdf"), { outcome: "none", title: "", pages: [] }, undefined);
    const got = await passagesForNotes({ words: "spring tide March reached 5.1 metres" }, { kv, workspace: "ws", stat: async (p) => file(p, p === "a.pdf" ? 5 : 1) });
    expect(got).toEqual({ passages: [{ path: "a.pdf", title: "Tides", page: 2, text: TIDE, at: 5 }], pdfs: 2 });
  });
  it("go on where a part ended, also half way through a long PDF, and end", async () => {
    const kv = store(), pages = Array.from({ length: 9 }, (_, i) => (i === 7 ? TIDE : `Page ${i}.`));
    for (const n of ["a", "b", "c"]) await savePages(kv, "ws", file(`${n}.pdf`), words(...pages), undefined);
    let clock = 0;
    const all: string[] = [], cursors: string[] = [];
    let input: PassagesInput = { words: "spring tide March" };
    for (let i = 0; i < 50; i++) {
      const r: PdfPassages = await passagesForNotes(input, { kv, workspace: "ws", stat: async (p) => file(p), now: () => { clock += 200; return clock; } });
      all.push(...r.passages.map((p) => `${p.path} ${p.page}`));
      if (!r.next) break;
      cursors.push(r.next);
      input = { ...input, cursor: r.next };
    }
    expect(all).toEqual(["a.pdf 8", "b.pdf 8", "c.pdf 8"]);
    expect(cursors.some((c) => c.includes("."))).toBe(true);
    expect(new Set(cursors).size).toBe(cursors.length);
  });
  it("are none for no words, and strange input is no error", async () => {
    const kv = store(), d = { kv, workspace: "ws", stat: async (p: string) => file(p) };
    await savePages(kv, "ws", file("a.pdf"), words(TIDE), undefined);
    for (const input of [undefined, {}, { words: 5 }, { words: "" }, { words: "(*" }, { words: "spring tide", cursor: "99" }]) expect(await passagesForNotes(input, d)).toEqual({ passages: [], pdfs: 1 });
    expect((await passagesForNotes({ words: "spring tide", cursor: "../x" }, d)).passages).toHaveLength(1);
  });
});

describe("reader.passages.find.v1", () => {
  const start = async () => {
    const { ctx } = createTestHost({ manifest }), cap = ctx.cap.bind(ctx), disk = new Map([["a.pdf", file("a.pdf")]]);
    const kv: WordsKv = { get: async () => undefined, set: (key, value) => cap("storage.kv", "set", { key, value }) };
    await savePages(kv, ctx.context.workspace, file("a.pdf"), words(TIDE), undefined);
    const ask = (over: object) => worker["reader.passages.find.v1"]({ words: "spring tide March" }, { ...ctx, task: undefined, actor: { kind: "app", appId: "dev.mini.notes" }, cap: (async (c: string, op: string, args: { path?: string }) => {
      if (c !== "host.fs") return cap(c, op, args);
      const f = disk.get(args.path?.replace(/^\$\{workspace\}\//, "") ?? "");
      if (!f) throw Object.assign(new Error("gone"), { code: "not_found" });
      return f;
    }) as WorkerCtx["cap"], ...over } as unknown as WorkerCtx);
    return { ask, disk };
  };
  it("answers Notes for the person, and an agent, another app, a run of Notes and the person's shell nothing", async () => {
    const { ask } = await start();
    expect((await ask({})).passages).toHaveLength(1);
    for (const who of [{ actor: { kind: "agent" } }, { actor: { kind: "user" } }, { actor: { kind: "app", appId: "dev.mini.browser" } }, { task: "run_1" }]) expect(await ask(who)).toEqual({ passages: [], pdfs: 0 });
    expect(manifest.actions.find((a) => a.id === "reader.passages.find.v1")).toMatchObject({ sideEffect: "none", handler: "worker" });
  });
  it("gives no word of a PDF that was changed or is gone", async () => {
    const { ask, disk } = await start();
    disk.set("a.pdf", file("a.pdf", 9));
    expect((await ask({})).passages).toEqual([]);
    disk.delete("a.pdf");
    expect((await ask({})).passages).toEqual([]);
  });
});

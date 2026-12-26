// What Reader's PDFs are called, for links from other apps (developer/linked-items.md): the title and the length, for the person alone.
import { expect, it } from "vitest";
import manifest from "../manifest.json";
import { docKey, KEPT_KEY, RECENT_KEY } from "../src/core";
import worker from "../src/worker";

const PERSON = { kind: "app", appId: "dev.mini.platform" };
const DEEP = `${"private folder/".repeat(20)}lease.pdf`;
const rec = (path: string, title: string, pages = 40) => ({ path, title, page: 3, pages, progress: 0.05, updatedAt: 1 });

function setUp() {
  const store = new Map<string, unknown>([[RECENT_KEY, [DEEP, "note.pdf", ".ssh/key.pdf"]], [KEPT_KEY, ["shelf.pdf", DEEP]]]), calls: string[] = [];
  for (const r of [rec(DEEP, "The lease"), rec("note.pdf", "A note", 1), rec(".ssh/key.pdf", "Lease keys"), rec("shelf.pdf", "On a project's shelf")]) store.set(docKey(r.path), r);
  const ctx = {
    actor: PERSON, context: { workspace: "local:ws_1" }, settings: {}, log() {}, async invoke() { throw new Error("no"); },
    async cap(cap: string, op: string, args: { key?: string; keys?: string[]; entries?: Record<string, unknown>; deleteKeys?: string[] }) {
      calls.push(`${cap} ${op}`);
      if (op === "getMany") return { values: Object.fromEntries((args.keys ?? []).filter((k) => store.has(k)).map((k) => [k, structuredClone(store.get(k))])) };
      if (op !== "compareExchangeMany") throw new Error(`not expected: ${op}`);
      for (const [k, v] of Object.entries(args.entries ?? {})) store.set(k, v);
      for (const k of args.deleteKeys ?? []) store.delete(k);
      return { swapped: true };
    },
  };
  return { ctx, calls, ask: (input: object, more: object = {}) => worker["reader.linked.items.v1"](input, { ...ctx, ...more } as never) };
}
const key = (path: string) => `mine:${docKey(path)}`;
const LEASE = { key: key(DEEP), title: "The lease", kind: "PDF", detail: "40 pages" };

it("names a PDF by a short key or by words, never by its folder, and leaves out one that was removed", async () => {
  const { ctx, ask } = setUp();
  expect(manifest.provides).toContainEqual({ id: "linked.items", version: "1.0.0" });
  expect(DEEP.length).toBeGreaterThan(120);
  expect(LEASE.key.length).toBeLessThan(120);
  expect(await ask({ keys: [LEASE.key, docKey(DEEP), key("gone.pdf"), key(".ssh/key.pdf")] })).toEqual({ items: [LEASE] });
  expect(await ask({ query: "lease" })).toEqual({ items: [LEASE] });
  expect(await ask({ query: "private" })).toEqual({ items: [] });
  expect((await ask({ keys: [key("note.pdf"), key("shelf.pdf")] })).items.map((i) => [i.title, i.detail])).toEqual([["A note", "1 page"], ["On a project's shelf", "40 pages"]]);
  await worker["reader.forget.v1"]({ path: DEEP }, ctx as never);
  expect(await ask({ keys: [LEASE.key] })).toEqual({ items: [] });
});

it("tells an assistant of none, without reading anything, and refuses another app", async () => {
  const { ask, calls } = setUp();
  for (const who of [{ actor: { kind: "agent", appId: "dev.mini.agent" }, task: "r" }, { actor: { kind: "external" } }, { actor: { kind: "user" }, task: "r" }]) expect(await ask({ keys: [LEASE.key] }, who)).toEqual({ items: [] });
  expect(calls).toEqual([]);
  await expect(ask({ query: "lease" }, { actor: { kind: "app", appId: "dev.acme.spy" } })).rejects.toMatchObject({ code: "forbidden" });
});

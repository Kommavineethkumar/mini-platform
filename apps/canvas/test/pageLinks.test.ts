// `canvas.page.links.v1`: which boards name a web page, and who may ask.
import { parsePageLinks } from "@mini/sdk/page-links";
import type { WorkerCtx } from "@mini/sdk/worker";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { linkOfParams } from "../src/links";
import { ownBoardsKey } from "../src/widgets";
import worker from "../src/worker";

const BROWSER = { kind: "app", appId: "dev.mini.browser" };
const shape = (at: number, over: Record<string, unknown>) => ({ value: { kind: "sticky", x: 0, y: 0, w: 1, h: 1, rot: 0, fill: "neutral", stroke: "none", parent: { id: "root", pos: "a" }, ...over }, seq: 1, by: "me", at });
const page = (url: string) => ({ source: { kind: "page", url, title: "A page" } });

/** The host's storage: key order, `getPrefix` at most 2000 rows, `getMany` at most 500 keys, and nothing that writes. */
function host(kv: Record<string, unknown>, over: Partial<{ actor: unknown; task: string; context: unknown }> = {}) {
  const calls: string[] = [];
  const keys = (prefix: string) => Object.keys(kv).filter((k) => k.startsWith(prefix)).sort();
  const ctx = {
    actor: BROWSER, context: { workspace: "local:ws_1" }, settings: {}, log: () => {}, invoke: async () => { throw new Error("no"); }, ...over,
    async cap(capability: string, op: string, a: { key: string; prefix: string; limit: number; keys: string[] }) {
      calls.push(op);
      if (capability !== "storage.kv") throw new Error(`capability ${capability} was not declared`);
      if (op === "get") return { value: kv[a.key] ?? null };
      if (op === "list") return { keys: keys(a.prefix) };
      if (op === "getPrefix") return { entries: keys(a.prefix).slice(0, Math.min(2000, a.limit)).map((key) => ({ key, value: kv[key] })) };
      if (op === "getMany" && a.keys.length <= 500) return { values: Object.fromEntries(a.keys.map((k) => [k, kv[k]])) };
      throw new Error(`may not ${op}`);
    },
  } as unknown as WorkerCtx;
  return { ctx, calls };
}
const ask = async (ctx: WorkerCtx) => {
  const out = await worker["canvas.page.links.v1"](undefined, ctx);
  expect(parsePageLinks(out)).toEqual(out); // nothing is cut or dropped on the way
  return out;
};

const mine = {
  [ownBoardsKey("local:ws_1")]: { v: 1, boards: [{ id: "canvas.copy.a1", title: "Kitchen plan", at: 50 }, { id: "canvas.copy.b2", title: "No pages", at: 60 }], gone: [{ id: "canvas.copy.c3", title: "Deleted", at: 95 }] },
  "collab/v1/p/canvas/e/me:1": shape(1000, { text: "See https://example.com/a." }),
  "collab/v1/p/canvas/e/me:2": { tomb: true, seq: 2, by: "me", at: 9000 },
  "collab/v1/p/canvas/e/me:3": shape(2000, { source: { kind: "document", path: "a.pdf" }, text: "plain words" }),
  "collab/v1/p/canvas/e/me:4": null,
  "collab/v1/p/canvas.copy.a1/e/me:7": shape(5000, { text: "Oven\nexample.com", ...page("https://example.com/oven") }),
  "collab/v1/p/canvas.copy.a1/e/me:8": shape(6000, { kind: "connector", text: "www.example.org/tap" }),
  "collab/v1/p/canvas.copy.a1/e/me:9": shape(100, page("https://example.com/oven")),
  "collab/v1/p/canvas.copy.b2/e/me:1": shape(1, { text: "nothing" }),
  "collab/v1/p/canvas.copy.c3/e/me:1": shape(1, page("https://example.com/deleted")),
  "collab/v1/p/canvas.session.abc-def/e/me:1": shape(1, page("https://example.com/chat")),
};

describe("pages boards name", () => {
  it("answers one row for a board, with every page on it, opening at the shapes that name them", async () => {
    const { ctx, calls } = host(mine);
    const out = await ask(ctx);
    expect(out).toEqual({ items: [
      { id: "canvas", title: "Personal canvas", kind: "Board", updatedAt: 9000, open: { view: "main", params: { go: "me:1" } }, pages: ["https://example.com/a"] },
      { id: "canvas.copy.a1", title: "Kitchen plan", kind: "Board", updatedAt: 6000, open: { view: "main", params: { go: "me:8,me:7,me:9", board: "canvas.copy.a1" } }, pages: ["https://www.example.org/tap", "https://example.com/oven"] },
    ] });
    // The Canvas reads these params as a link of its own.
    expect(out.items.map((i) => linkOfParams(i.open.params)?.board)).toEqual([null, "canvas.copy.a1"]);
    expect(new Set(calls)).toEqual(new Set(["get", "getPrefix"]));
  });

  it("hears the shared board of the place it is in, and not another project's or one it lost access to", async () => {
    const team = "collab/v1/t/w:acct/org/ws_1/canvas", project = "collab/v1/t/j:acct/org/ws_1/p1/canvas";
    const kv = { [`${team}/e/a:1`]: shape(5, page("https://example.com/team")), [`${project}/e/b:1`]: shape(6, page("https://example.com/project")) };
    const at = { account: "acct", org: "org", workspace: "ws_1" };
    expect((await ask(host(kv, { context: at }).ctx)).items.map((i) => [i.title, i.pages])).toEqual([["Team canvas", ["https://example.com/team"]]]);
    expect((await ask(host(kv, { context: { ...at, project: "p1" } }).ctx)).items.map((i) => [i.title, i.pages])).toEqual([["Project canvas", ["https://example.com/project"]]]);
    expect(await ask(host({ ...kv, [`${team}/access-removed`]: true }, { context: at }).ctx)).toEqual({ items: [] });
  });

  it("reads past the host's limit on a board with many deletions, and stays inside what a link and an answer hold", async () => {
    const kv: Record<string, unknown> = {};
    for (let i = 0; i < 2100; i++) kv[`collab/v1/p/canvas/e/a:${i}`] = { tomb: true, seq: 1, by: "me", at: 1 };
    for (let i = 0; i < 50; i++) kv[`collab/v1/p/canvas/e/z:${i}`] = shape(10 + i, page(`https://example.com/${i}`));
    const out = await ask(host(kv).ctx);
    expect(out.more).toBe(true);
    expect(out.items[0]?.pages).toHaveLength(40);
    expect(out.items[0]?.pages[0]).toBe("https://example.com/49");
    expect(linkOfParams(out.items[0]?.open.params)?.ids).toHaveLength(24);
  });

  it("answers nobody but the Browser acting for the person", async () => {
    for (const who of [{ task: "run_1" }, { actor: { kind: "agent", appId: "dev.mini.browser" } }, { actor: { kind: "app", appId: "dev.mini.notes" } }, { actor: { kind: "user" } }]) {
      const { ctx, calls } = host(mine, who);
      expect(await ask(ctx)).toEqual({ items: [] });
      expect(calls).toEqual([]);
    }
  });

  it("lets the error out when the storage cannot be read", async () => {
    const { ctx } = host(mine);
    (ctx as { cap: unknown }).cap = async () => { throw new Error("storage is away"); };
    await expect(worker["canvas.page.links.v1"](undefined, ctx)).rejects.toThrow("storage is away");
  });

  it("is declared as the Browser finds it: read-only and answered by the worker", () => {
    expect(manifest.actions.find((a) => a.id === "canvas.page.links.v1")).toMatchObject({ sideEffect: "none", handler: "worker" });
  });
});

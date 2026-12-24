import { beforeEach, describe, expect, it, vi } from "vitest";

const sdk = vi.hoisted(() => ({ cap: vi.fn(async () => ({ actions: [{ id: "recipes.trigger.event.v1" }] })), call: vi.fn(async () => ({})) }));
vi.mock("./mini", () => ({ mini: sdk }));
import { tellBookmarked } from "./tellRoutines";
import worker from "./worker";

const settle = () => new Promise((r) => setTimeout(r, 0));
beforeEach(() => { vi.clearAllMocks(); });

describe("a bookmark saved by the person", () => {
  it("is told once, by its address and name", async () => {
    tellBookmarked({ url: "https://a.example/x" }, "A long read");
    await settle();
    expect(sdk.call.mock.calls).toEqual([["recipes.trigger.event.v1", { event: "browser.bookmarked", payload: { url: "https://a.example/x", title: "A long read" } }]]);
  });
  it("goes with its folder, and without a name or password in the address", async () => {
    tellBookmarked({ url: "https://me:secret@a.example/x" }, "A", "Travel");
    await settle();
    expect(sdk.call.mock.calls).toEqual([["recipes.trigger.event.v1", { event: "browser.bookmarked", payload: { url: "https://a.example/x", title: "A", folder: "Travel" } }]]);
  });
  it("is never told from a private tab, or for an edit", async () => {
    tellBookmarked({ url: "https://secret.example/", private: true }, "Secret");
    tellBookmarked({ url: "https://a.example/", edit: { bookmark: {} } }, "Renamed");
    await settle();
    expect(sdk.cap).not.toHaveBeenCalled();
    expect(sdk.call).not.toHaveBeenCalled();
  });
});

describe("browser.bookmark.add.v1", () => {
  function ctx(actor: object, o: { recipes?: boolean; fail?: boolean } = {}) {
    const kv = new Map<string, unknown>();
    const sent: unknown[] = [];
    return {
      sent, actor,
      cap: async (capability: string, op: string, args: Record<string, unknown> & { key?: string; value?: unknown; replacement?: { value?: unknown } } = {}) => {
        if (capability === "actions.invoke") return { actions: o.recipes === false ? [] : [{ id: "recipes.trigger.event.v1" }] };
        if (op === "get") return { value: kv.get(args.key ?? "") ?? null };
        if (o.fail) throw Object.assign(new Error("The disk is full."), { code: "internal" });
        if (op === "compareExchange") { kv.set(args.key ?? "", args.replacement?.value); return { swapped: true }; }
        kv.set(args.key ?? "", args.value); return {};
      },
      invoke: async (action: string, input: unknown) => { sent.push([action, input]); return {}; },
    };
  }
  const add = (c: ReturnType<typeof ctx>, title = "Docs") => worker["browser.bookmark.add.v1"]({ url: "a.example/docs", title }, c);

  it("tells once for a new bookmark, not for one already here", async () => {
    const c = ctx({ kind: "user" });
    await add(c);
    await add(c, "Docs v2");
    expect(c.sent).toEqual([["recipes.trigger.event.v1", { event: "browser.bookmarked", payload: { url: "https://a.example/docs", title: "Docs" } }]]);
  });
  it("tells nothing for a recipe's step, an agent, a failed save, or with no Recipes here", async () => {
    for (const c of [ctx({ kind: "app", appId: "dev.mini.recipes" }), ctx({ kind: "agent", appId: "dev.mini.agent", runId: "r" }), ctx({ kind: "user" }, { recipes: false })]) {
      expect((await add(c)).created).toBe(true);
      expect(c.sent).toEqual([]);
    }
    const broken = ctx({ kind: "user" }, { fail: true });
    await expect(add(broken)).rejects.toThrow("The disk is full.");
    expect(broken.sent).toEqual([]);
  });
});

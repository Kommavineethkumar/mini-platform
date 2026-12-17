// "@history": Controller.recentPages (the read-only history and bookmark calls) and Controller.attachLink (a page picked by title and address).
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_ATTACHMENTS } from "../src/core/launch";
import type { PagePick } from "../src/ui/composerAdd";
import { Controller } from "../src/ui/controller";

type Invoke = (action: string, input: unknown) => Promise<unknown>;
const ACTIONS = ["browser.history.search.v1", "browser.bookmarks.list.v1"].map((id) => ({ id, sideEffect: "none" }));
const ok = (output: unknown) => ({ status: "ok", output, invocation: "i" });
const NOW = Date.now();
const visit = (o: Record<string, unknown> = {}) => ({ url: "https://recipes.example/soup", title: "Tomato soup", visitedAt: NOW - 10, by: "you", ...o });
const mark = (o: Record<string, unknown> = {}) => ({ id: "b1", url: "https://docs.example/soup-guide", title: "Soup guide", folder: null, addedAt: NOW - 20, ...o });

const controllers: Controller[] = [];
afterEach(async () => { for (const c of controllers.splice(0)) await c.dispose(); });
function start(invoke: Invoke, actions: unknown[] = ACTIONS) {
  const kv = new Map<string, unknown>();
  const inv = vi.fn(invoke);
  const mini = {
    context: { workspace: "w" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
    model: { models: async () => [] }, cap: async () => ({}), capStream: async function* () {},
    actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView: vi.fn() },
    invoke: inv,
  };
  const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
  c.set({ actions: actions as never });
  controllers.push(c);
  return { c, inv };
}
const answer: Invoke = async (id) => (id.startsWith("browser.history") ? ok({ entries: [visit(), visit({ by: "agent", url: "https://bot.example/x" })] }) : ok({ bookmarks: [mark(), mark({ id: "b2", url: "https://other.example/", title: "Other" })] }));

describe("@history: Controller.recentPages", () => {
  it("asks history with the typed words and a limit, lists bookmarks, and returns the matching pages", async () => {
    const { c, inv } = start(answer);
    const out = await c.recentPages("soup", { visited: true });
    expect(inv).toHaveBeenCalledWith("browser.history.search.v1", { q: "soup", limit: 30 });
    expect(inv).toHaveBeenCalledWith("browser.bookmarks.list.v1", {});
    expect(out.map((p) => [p.from, p.title]).sort()).toEqual([["bookmark", "Soup guide"], ["history", "Tomato soup"]]);
    expect(c.state.error).toBeUndefined();
  });
  it("does not ask the history search for a plain \"@\" list: it reads private content, so Mini would raise an approval request on every typed word", async () => {
    const { c, inv } = start(answer);
    const out = await c.recentPages("soup");
    expect(inv.mock.calls.map((a) => a[0])).toEqual(["browser.bookmarks.list.v1"]);
    expect(out.map((p) => p.from)).toEqual(["bookmark"]);
  });
  it("makes no call for a source that is not installed, or whose action is not read-only", async () => {
    const none = start(answer, []);
    expect(await none.c.recentPages("soup")).toEqual([]);
    expect(none.inv).not.toHaveBeenCalled();
    const asks = start(answer, [{ id: "browser.history.search.v1", sideEffect: "local" }, ACTIONS[1]]);
    await asks.c.recentPages("soup", { visited: true });
    expect(asks.inv).toHaveBeenCalledTimes(1);
    expect(asks.inv).toHaveBeenCalledWith("browser.bookmarks.list.v1", {});
  });
  it("keeps the other source when one throws, is denied or is waiting, and shows no error", async () => {
    for (const bad of [() => Promise.reject(new Error("boom")), async () => ({ status: "denied", error: { code: "forbidden", message: "no" }, invocation: "i" }), async () => ({ status: "pending", request: "r", expiresAt: 1, invocation: "i" })]) {
      const { c } = start(async (id, input) => (id.startsWith("browser.history") ? bad() : answer(id, input)));
      const out = await c.recentPages("soup", { visited: true });
      expect(out.map((p) => p.from)).toEqual(["bookmark"]);
      expect(c.state.error).toBeUndefined();
    }
  });
  it("gives an empty list when both fail", async () => {
    const { c } = start(async () => Promise.reject(new Error("boom")));
    expect(await c.recentPages("soup", { visited: true })).toEqual([]);
  });
  it("does not change the chips or start a read", async () => {
    const { c } = start(answer);
    await c.recentPages("soup");
    expect(c.state.attachments).toEqual([]);
    expect(c.state.attaching).toBeUndefined();
  });
});

describe("@history: Controller.attachLink", () => {
  const p = (o: Partial<PagePick> = {}): PagePick => ({ key: "recipes.example/soup", url: "https://recipes.example/soup", title: "Tomato soup", host: "recipes.example", from: "history", at: NOW, ...o });
  it("adds a page chip holding the title and address, and makes no call", () => {
    const { c, inv } = start(answer);
    c.attachLink(p());
    const chip = c.state.attachments[0];
    expect(chip).toMatchObject({ kind: "page", label: "Tomato soup", refId: "link:recipes.example/soup" });
    expect(chip.text).toContain("https://recipes.example/soup");
    expect(chip.text).toMatch(/not opened or read/);
    expect(inv).not.toHaveBeenCalled();
  });
  it("replaces the chip of the same page instead of doubling it", () => {
    const { c } = start(answer);
    c.attachLink(p());
    c.attachLink(p({ title: "Tomato soup, again" }));
    expect(c.state.attachments).toHaveLength(1);
    expect(c.state.attachments[0].label).toBe("Tomato soup, again");
  });
  it("says so, and adds nothing, when the message already carries the most pages", () => {
    const { c } = start(answer);
    for (let i = 0; i < MAX_ATTACHMENTS; i++) c.attachLink(p({ key: `s${i}.example/`, url: `https://s${i}.example/`, title: `Page ${i}` }));
    c.attachLink(p());
    expect(c.state.attachments).toHaveLength(MAX_ATTACHMENTS);
    expect(c.state.error).toBe(`A message can carry up to ${MAX_ATTACHMENTS} pages.`);
  });
});

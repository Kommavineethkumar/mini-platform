// X-ray cuts with two Browser windows, and after another workspace was chosen: each window keeps to what is saved now, and a change in
// one never undoes a change in the other.
import { beforeEach, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";

const kv = new Map<string, unknown>(), on = new Map<string, ((e: unknown) => void)[]>(), here = { workspace: "a" };
const tell = (event: string, e?: unknown) => { for (const f of on.get(event) ?? []) f(e); };
const of = (key: string) => `${here.workspace}:${key}`;
vi.mock("./state", () => ({ settings: signal({ labsXray: true }), tabs: signal({ tabs: [{ id: "t", url: "https://news.test/", private: false }] }) }));
vi.mock("./pages", () => ({ pages: signal({ t: { wvId: "w" } }), control: async () => {} }));
vi.mock("./webview", () => ({ wv: { setBlocked: async () => ({ ok: true, blocked: 0 }), onEvent: () => () => {}, origins: async () => null } }));
vi.mock("./mini", () => ({
  mini: {
    app: { id: "dev.mini.browser" }, context: here,
    on: (event: string, f: (e: unknown) => void) => { on.set(event, [...(on.get(event) ?? []), f]); return () => {}; },
    kv: { get: async (k: string) => structuredClone(kv.get(of(k))), set: async (k: string, v: unknown) => { kv.set(of(k), structuredClone(v)); tell("storage.changed", { appId: "dev.mini.browser", workspace: here.workspace, key: k }); } },
  },
}));
const X = await import("./xrayCuts");
const settle = () => new Promise((r) => setTimeout(r));
/** As another window saves it. */
const elsewhere = (key: string, v: unknown) => { kv.set(of(key), v); tell("storage.changed", { appId: "dev.mini.browser", workspace: here.workspace, key }); };

beforeEach(async () => { kv.clear(); on.clear(); here.workspace = "a"; X.resetXrayCutsForTests(); X.startXrayCuts(); await settle(); });

it("a cut made in another window holds here, and stays when one is made here", async () => {
  elsewhere("browser.xrayCuts", { "shop.test": ["ads.test"] });
  elsewhere("browser.xrayEverywhere", ["spy.test"]);
  await settle();
  expect(X.cutsForPage("w").everywhere).toEqual(["spy.test"]);
  X.setCut("w", "px.test", true);
  await settle();
  expect(kv.get("a:browser.xrayCuts")).toEqual({ "shop.test": ["ads.test"], "news.test": ["px.test"] });
});
it("presses in a row are all kept", async () => {
  for (const site of ["one.test", "two.test", "three.test"]) { X.setCut("w", site, true); await Promise.resolve(); }
  await settle();
  expect(X.cutsForPage("w").sites).toEqual(["one.test", "two.test", "three.test"]);
  expect(kv.get("a:browser.xrayCuts")).toEqual({ "news.test": ["one.test", "two.test", "three.test"] });
});
it("another workspace has its own cuts", async () => {
  X.setCut("w", "px.test", true);
  await settle();
  here.workspace = "b"; tell("context");
  await settle();
  expect(X.cutsForPage("w").sites).toEqual([]);
  X.setCut("w", "other.test", true);
  await settle();
  expect(kv.get("b:browser.xrayCuts")).toEqual({ "news.test": ["other.test"] });
});

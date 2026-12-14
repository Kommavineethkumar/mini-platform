import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const { data, listeners, kv, on } = vi.hoisted(() => {
const data = new Map<string, unknown>();
const listeners = new Map<string, Array<(e?: unknown) => void>>();
const kv = {
  get: vi.fn(async (key: string) => (data.has(key) ? JSON.parse(JSON.stringify(data.get(key))) : undefined)),
  set: vi.fn(async (key: string, value: unknown) => { data.set(key, JSON.parse(JSON.stringify(value))); }),
  delete: vi.fn(async (key: string) => { data.delete(key); }),
  compareExchange: vi.fn(async (key: string, expected: unknown, replacement: unknown) => {
    if (JSON.stringify(data.get(key)) !== JSON.stringify(expected)) return false;
    if (replacement === undefined) data.delete(key); else data.set(key, JSON.parse(JSON.stringify(replacement)));
    return true;
  }),
};
const on = vi.fn((name: string, fn: (e?: unknown) => void) => {
  listeners.set(name, [...(listeners.get(name) ?? []), fn]);
  return () => listeners.set(name, (listeners.get(name) ?? []).filter((f) => f !== fn));
});
  return { data, listeners, kv, on };
});
vi.mock("../mini", () => ({ mini: { kv, on, app: { id: "dev.mini.browser" }, context: { workspace: "ws_1" } } }));
vi.mock("../agentGuard", () => ({ assertNotStopped: vi.fn(), mustBeDriving: vi.fn(), pickTab: vi.fn() }));
const toast = vi.hoisted(() => vi.fn());
vi.mock("../live", () => ({ quietToast: (t: string) => toast(t) }));

import { AgentStorageSection } from "./AgentStorageSection";

const KEY = "browser.agentStorage.https://shop.example";
let root: HTMLElement;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const show = async (tab: { url: string; private?: boolean }) => { await act(async () => { render(<AgentStorageSection tab={tab} />, root); }); await flush(); };
const press = async (text: string) => {
  const b = [...root.querySelectorAll("button")].find((x) => x.textContent?.includes(text));
  if (!b) throw new Error(`no button ${text}`);
  await act(async () => { b.click(); });
  await flush();
};

beforeEach(() => {
  data.clear(); listeners.clear(); vi.clearAllMocks();
  root = document.createElement("div"); document.body.appendChild(root);
  data.set(KEY, { site: { cart: { value: { items: 2 }, at: Date.now() } }, pages: { "/cart": { note: { value: "hi", at: Date.now() } } } });
});
afterEach(() => { render(null, root); root.remove(); });

describe("Agent storage in Site information", () => {
  it("says how much is saved and how much room there is, and lists entries only on a press", async () => {
    await show({ url: "https://shop.example/cart" });
    expect(root.textContent).toContain("2 entries saved by agents");
    expect(root.textContent).toContain("of 512 kB used");
    expect(root.textContent).not.toContain("items");
    await press("Show");
    expect(root.textContent).toContain("cart");
    expect(root.textContent).toContain("This page only (/cart)");
    expect(root.textContent).toContain('{"items":2}');
  });

  it("shows nothing for a site with nothing saved, a private tab, or a page that is not on the web", async () => {
    await show({ url: "https://other.example/" });
    expect(root.textContent).toBe("");
    await show({ url: "https://shop.example/", private: true });
    expect(root.textContent).toBe("");
    await show({ url: "mini://newtab" });
    expect(root.textContent).toBe("");
  });

  it("removes one entry and keeps the rest", async () => {
    await show({ url: "https://shop.example/cart" });
    await press("Show");
    await press("Remove");
    expect(toast).toHaveBeenCalledWith("Removed");
    expect(root.textContent).toContain("1 entry saved by agents");
  });

  it("clears the whole site, then shows nothing", async () => {
    await show({ url: "https://shop.example/cart" });
    await press("Show");
    await press("Clear all for shop.example");
    expect(data.has(KEY)).toBe(false);
    expect(root.textContent).toBe("");
  });

  it("reads again when an agent changes what is saved", async () => {
    await show({ url: "https://shop.example/cart" });
    data.set(KEY, { site: { a: { value: 1, at: 1 } }, pages: {} });
    await act(async () => { for (const f of listeners.get("storage.changed") ?? []) f({ appId: "dev.mini.browser", workspace: "ws_1", key: KEY }); });
    await flush();
    expect(root.textContent).toContain("1 entry saved by agents");
    // A change to another site's key is not this view's business.
    kv.get.mockClear();
    await act(async () => { for (const f of listeners.get("storage.changed") ?? []) f({ appId: "dev.mini.browser", workspace: "ws_1", key: "browser.agentStorage.https://other.example" }); });
    expect(kv.get).not.toHaveBeenCalled();
  });

  it("says plainly when it cannot read", async () => {
    kv.get.mockRejectedValueOnce(new Error("down"));
    await show({ url: "https://shop.example/cart" });
    expect(root.textContent).toContain("Couldn't read what agents saved for this site.");
  });
});

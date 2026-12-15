import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const { data, listeners, kv, on, context } = vi.hoisted(() => {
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
  return { data, listeners, kv, on, context: { workspace: "ws_1" } };
});
vi.mock("../mini", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../mini")>()),
  mini: { kv, on, app: { id: "dev.mini.browser" }, context },
}));
vi.mock("../agentGuard", () => ({ assertNotStopped: vi.fn(), mustBeDriving: vi.fn(), pickTab: vi.fn() }));

import { AgentStorageSection } from "./AgentStorageSection";
import { AGENT_STORAGE_CLEARED_COMMAND } from "./useAgentStorage";

const KEY = "browser.agentStorage.https://shop.example";
let root: HTMLElement;
const open = vi.fn();
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const show = async (tab: { url: string; private?: boolean }) => { await act(async () => { render(<AgentStorageSection tab={tab} onOpen={open} />, root); }); await flush(); };
const press = async (text: string) => {
  const b = [...root.querySelectorAll("button")].find((x) => x.textContent?.includes(text));
  if (!b) throw new Error(`no button ${text}`);
  await act(async () => { b.click(); });
  await flush();
};

beforeEach(() => {
  context.workspace = "ws_1"; data.clear(); listeners.clear(); vi.clearAllMocks();
  root = document.createElement("div"); document.body.appendChild(root);
  data.set(KEY, { site: { cart: { value: { items: 2 }, at: Date.now() } }, pages: { "/cart": { note: { value: "hi", at: Date.now() } } } });
});
afterEach(() => { render(null, root); root.remove(); });

describe("Agent storage in Site information", () => {
  it("says how much is saved and how much room there is, and never shows a value", async () => {
    await show({ url: "https://shop.example/cart" });
    expect(root.textContent).toContain("2 entries saved by agents");
    expect(root.textContent).toContain("of 512 kB used");
    expect(root.textContent).not.toContain("items");
  });

  it("opens the Agent storage view on Show", async () => {
    await show({ url: "https://shop.example/cart" });
    const button = [...root.querySelectorAll("button")].find((b) => b.textContent === "Show");
    await act(async () => { button?.click(); });
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("shows nothing for a site with nothing saved, a private tab, or a page that is not on the web", async () => {
    await show({ url: "https://other.example/" });
    expect(root.textContent).toBe("");
    await show({ url: "https://shop.example/", private: true });
    expect(root.textContent).toBe("");
    await show({ url: "mini://newtab" });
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

  it("retries only the displayed saved storage read, and keeps its values collapsed", async () => {
    kv.get.mockRejectedValueOnce(new Error("down"));
    await show({ url: "https://shop.example/cart" });
    const button = () => [...root.querySelectorAll("button")].find(b => b.textContent === "Retry storage");
    expect(button()).toBeDefined();
    let finish!: (value: unknown) => void;
    kv.get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const retry = button()!;
    await act(() => { retry.click(); retry.click(); });
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Checking saved storage…");
    expect(kv.get.mock.calls).toEqual([[KEY], [KEY]]);
    await act(async () => finish(data.get(KEY)));
    await flush();
    expect(root.textContent).toContain("2 entries saved by agents");
    expect(root.textContent).not.toContain("items");
    expect(button()).toBeUndefined();
    expect(kv.set).not.toHaveBeenCalled();
    expect(kv.delete).not.toHaveBeenCalled();
    expect(kv.compareExchange).not.toHaveBeenCalled();
  });

  it("keeps the explicit read Retry available if the second read fails", async () => {
    kv.get.mockRejectedValueOnce(new Error("first failure")).mockRejectedValueOnce(new Error("second failure"));
    await show({ url: "https://shop.example/cart" });
    await press("Retry storage");
    expect(root.textContent).toContain("Couldn't read what agents saved for this site.");
    expect(root.textContent).toContain("Retry storage");
    expect(kv.get.mock.calls).toEqual([[KEY], [KEY]]);
    expect(kv.set).not.toHaveBeenCalled();
    expect(kv.delete).not.toHaveBeenCalled();
    expect(kv.compareExchange).not.toHaveBeenCalled();
  });

  it("ignores a storage Retry control from a previous workspace", async () => {
    kv.get.mockRejectedValueOnce(new Error("down"));
    await show({ url: "https://shop.example/cart" });
    const old = [...root.querySelectorAll("button")].find(b => b.textContent === "Retry storage")!;
    await act(() => { context.workspace = "ws_2"; old.click(); });
    expect(kv.get.mock.calls).toEqual([[KEY]]);
    expect(root.textContent).not.toContain("entries saved by agents");
  });

  it("does not show a storage Retry result after the workspace changes", async () => {
    kv.get.mockRejectedValueOnce(new Error("down"));
    await show({ url: "https://shop.example/cart" });
    let finish!: (value: unknown) => void;
    kv.get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await press("Retry storage");
    context.workspace = "ws_2";
    await act(async () => finish(data.get(KEY)));
    await flush();
    expect(root.textContent).not.toContain("entries saved by agents");
    expect(kv.get.mock.calls).toEqual([[KEY], [KEY]]);
  });

  it("reads again when the shell says Settings deleted agent storage", async () => {
    await show({ url: "https://shop.example/cart" });
    expect(root.textContent).toContain("2 entries saved by agents");
    data.delete(KEY);
    // Other commands (a shortcut, a menu item) are not about what is saved.
    kv.get.mockClear();
    await act(async () => { for (const f of listeners.get("command") ?? []) f({ name: "browser.reload", args: {} }); });
    expect(kv.get).not.toHaveBeenCalled();
    await act(async () => { for (const f of listeners.get("command") ?? []) f({ name: AGENT_STORAGE_CLEARED_COMMAND, args: {} }); });
    await flush();
    expect(kv.get).toHaveBeenCalled();
    expect(root.textContent).not.toContain("2 entries saved by agents");
  });

  it("says plainly when it cannot read", async () => {
    kv.get.mockRejectedValueOnce(new Error("down"));
    await show({ url: "https://shop.example/cart" });
    expect(root.textContent).toContain("Couldn't read what agents saved for this site.");
  });
});
